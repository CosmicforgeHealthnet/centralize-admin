"use strict";

// Plants one stored row of any HQ record type in a disposable database, to
// prove who can and who cannot reach it. Related rows that exist are used;
// check constraints are dropped because only reachability is under test.

const crypto = require("node:crypto");

// The one place where protection is removed: a database made for this test.
async function unlock(prisma) {
  const [{ name }] = await prisma.$queryRaw`SELECT current_database() AS name`;
  if (!/^cosmicforge_social_replay_\d+$/.test(name)) throw new Error("Only a disposable replay database may be unlocked");
  await prisma.$executeRawUnsafe(`DO $$ DECLARE c record; BEGIN
    FOR c IN SELECT conrelid::regclass AS t, conname FROM pg_constraint WHERE contype IN ('c','x') AND conrelid::regclass::text LIKE 'hq\\_%' AND conrelid::regclass::text NOT LIKE 'hq\\_verification%' LOOP
      EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', c.t, c.conname);
    END LOOP; END $$`);
}

// Required columns and single-target foreign keys, read from the database.
const shapes = new Map();
async function shapeOf(prisma, table) {
  if (shapes.has(table)) return shapes.get(table);
  const columns = await prisma.$queryRaw`SELECT column_name AS name, udt_name AS type, is_nullable = 'NO' AND column_default IS NULL AS needed FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ${table}`;
  const keys = await prisma.$queryRaw`SELECT a.attname::text AS name, c.confrelid::regclass::text AS target FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey) WHERE c.contype = 'f' AND c.conrelid = ${table}::regclass AND a.attname <> 'entity_id'`;
  const shape = { columns, keys: new Map(keys.map((k) => [k.name, k.target.replaceAll('"', "")])) };
  shapes.set(table, shape);
  return shape;
}

const filler = (type) => ({
  uuid: () => crypto.randomUUID(), text: () => `synthetic-${crypto.randomUUID().slice(0, 12)}`, varchar: () => `synthetic-${crypto.randomUUID().slice(0, 12)}`, bpchar: () => "NG",
  int4: () => "1", int8: () => "1", numeric: () => "1", bool: () => "false", timestamptz: () => new Date(Date.now() - 60_000).toISOString(), timestamp: () => new Date(Date.now() - 60_000).toISOString(), date: () => "2026-01-01", jsonb: () => "{}", json: () => "{}",
}[type] || (() => (type.startsWith("_") ? "{}" : null)))();

// `set` wins over everything. `near` names the company a related row must
// belong to. A missing relation is left dangling, never invented.
async function plant(prisma, resource, set = {}, near = {}) {
  const { columns, keys } = await shapeOf(prisma, resource.table);
  const column = (field) => resource.columns.get(field)?.dbName || field;
  const data = { id: crypto.randomUUID(), ...Object.fromEntries(Object.entries(set).map(([k, v]) => [column(k), v])) };
  for (const { name, type, needed } of columns) {
    if (!needed || name in data) continue;
    const target = keys.get(name);
    if (target) {
      const scoped = near.entityId && (await shapeOf(prisma, target)).columns.some((c) => c.name === "entity_id");
      const [row] = await prisma.$queryRawUnsafe(`SELECT "id"::text AS id FROM "${target}" ${scoped ? 'WHERE "entity_id" = $1::uuid' : ""} LIMIT 1`, ...(scoped ? [near.entityId] : []));
      if (row) { data[name] = row.id; continue; }
    }
    data[name] = filler(type);
  }
  const names = Object.keys(data);
  const types = new Map(columns.map((c) => [c.name, c.type]));
  const values = names.map((n) => (data[n] instanceof Date ? data[n].toISOString() : data[n] === null ? null : String(data[n])));
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET LOCAL session_replication_role = replica");
    await tx.$executeRawUnsafe(`INSERT INTO "${resource.table}" (${names.map((n) => `"${n}"`).join(", ")}) VALUES (${names.map((n, i) => `$${i + 1}::text::"${types.get(n)}"`).join(", ")})`, ...values);
  });
  return { ...set, id: data.id };
}

module.exports = { unlock, plant };
