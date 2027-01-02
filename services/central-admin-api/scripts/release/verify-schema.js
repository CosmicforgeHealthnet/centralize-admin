#!/usr/bin/env node
"use strict";

// Run inside the started release: every reviewed migration of this image must
// be recorded with the same checksum, and the tables it creates must exist.
// Prints counts only. Reads catalogues and the migration ledger, nothing else.

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const DIRECTORY = path.resolve(__dirname, "../../prisma/manual-migrations");
const FIRST_ORDER = 27; // earlier files predate the recorded ledger
const BASELINES = ["20261205_product_action_requests.sql", "20261206_hq_verification_inbox.sql"];

async function verifySchema(query, directory = DIRECTORY) {
  const { migrations } = JSON.parse(fs.readFileSync(path.join(directory, "manifest.json"), "utf8"));
  const wanted = migrations.filter((m) => m.order >= FIRST_ORDER);
  const recorded = new Map((await query('SELECT "file", "sha256" FROM "social_manual_migrations"')).map((r) => [r.file, r.sha256]));
  const [{ present }] = await query("SELECT to_regclass('ca_verified_baselines') IS NOT NULL AS present");
  if (present) for (const r of await query('SELECT "file", "sha256" FROM "ca_verified_baselines"')) if (BASELINES.includes(r.file)) recorded.set(r.file, r.sha256);
  const problems = [];
  const tables = new Set();
  for (const m of wanted) {
    const sql = fs.readFileSync(path.join(directory, m.file), "utf8").replaceAll("\r", "");
    if (crypto.createHash("sha256").update(sql).digest("hex") !== m.sha256) problems.push(`${m.file}: file differs from its manifest`);
    if (recorded.get(m.file) !== m.sha256) problems.push(`${m.file}: ${recorded.has(m.file) ? "recorded with another checksum" : "not recorded"}`);
    for (const [, name] of sql.matchAll(/^CREATE TABLE (?:IF NOT EXISTS )?"?(\w+)"?/gm)) tables.add(name);
  }
  const found = new Set((await query("SELECT tablename FROM pg_tables WHERE schemaname = current_schema()")).map((r) => r.tablename));
  for (const name of tables) if (!found.has(name)) problems.push(`table ${name} is missing`);
  return { migrations: wanted.length, tables: tables.size, problems };
}

async function main() {
  const { prisma } = require("../../src/shared/config/database");
  try {
    const result = await verifySchema((sql) => prisma.$queryRawUnsafe(sql));
    console.log(JSON.stringify(result));
    if (result.problems.length) process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) main().catch((error) => { console.error("Schema check failed:", error.code || error.name); process.exitCode = 1; });

module.exports = { verifySchema };
