"use strict";

// The Phase 1 load exercise: 40 departments, 1,000 staff, 50,000 tasks and
// 20,000 requests, 25 people at once. The API runs in this process and the
// people in another, so client work is not counted as server time.
//
//   node --require ./tests/helpers/network-guard.js tests/hq/performance.js [report.json]

const { fork } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");

const CONCURRENCY = Number(process.env.HQ_PERF_CONCURRENCY) || 25;
const SAMPLES = Number(process.env.HQ_PERF_SAMPLES) || 400;
const LIMITS = { list: 500, write: 1000 };
const at = (list, q) => list[Math.min(list.length - 1, Math.ceil(list.length * q) - 1)];
const summary = (times) => { const t = [...times].sort((a, b) => a - b); return { samples: t.length, p50: Math.round(at(t, 0.5)), p95: Math.round(at(t, 0.95)), p99: Math.round(at(t, 0.99)), max: Math.round(t[t.length - 1]) }; };

async function visitor({ origin, calls, concurrency }) {
  const out = new Map();
  const queue = [...calls];
  const started = performance.now();
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (queue.length) {
      const c = queue.shift();
      const begin = performance.now();
      const response = await fetch(`${origin}/api/v1/hq${c.path}`, { method: c.method, headers: { authorization: `Bearer ${c.token}`, "x-forwarded-for": `198.51.${crypto.randomInt(256)}.${crypto.randomInt(256)}`, ...(c.body ? { "content-type": "application/json", "idempotency-key": crypto.randomUUID() } : {}) }, body: c.body ? JSON.stringify(c.body) : undefined });
      const text = await response.text();
      const row = out.get(c.name) || { times: [], errors: {}, bytes: 0 };
      if (response.status < 300) { row.times.push(performance.now() - begin); row.bytes = Math.max(row.bytes, text.length); } else row.errors[`${response.status} ${text.slice(0, 120)}`] = (row.errors[`${response.status} ${text.slice(0, 120)}`] || 0) + 1;
      out.set(c.name, row);
    }
  }));
  return { elapsed: performance.now() - started, rows: [...out] };
}

async function main() {
  // Counts every statement and remembers the slowest, for the query plans.
  const { Client } = require("pg");
  const original = Client.prototype.query;
  let record = null;
  Client.prototype.query = function query(...args) {
    if (!record) return original.apply(this, args);
    const [text, values] = typeof args[0] === "string" ? [args[0], args[1]] : [args[0]?.text, args[0]?.values ?? args[1]];
    const begin = performance.now();
    const entry = { text, values: Array.isArray(values) ? values : [], ms: 0 };
    record.push(entry);
    const done = () => { entry.ms = performance.now() - begin; };
    const last = args.length - 1;
    if (typeof args[last] === "function") { const callback = args[last]; args[last] = (...r) => { done(); callback(...r); }; }
    const result = original.apply(this, args);
    result?.then?.(done, () => {});
    return result;
  };

  const { createWorld, later, iso } = require("./world");
  const { populate } = require("./company");
  const w = await createWorld();
  try {
    const began = Date.now();
    const { company } = await populate(w, { staff: 24, workPerDepartment: 1250, requestsPerDepartment: 500 });
    const size = { departments: company.length, staff: await w.prisma.hqEntityMember.count(), tasks: await w.prisma.hqWorkItem.count(), requests: await w.prisma.hqRequest.count() };
    console.error(`populated in ${Date.now() - began} ms`, size);
    const sign = async (p) => Object.assign(await w.signIn(p.accountId), p);
    const heads = await Promise.all(company.map((c) => sign(c.head)));
    const staff = await Promise.all(company.flatMap((c) => c.people.slice(0, 2)).map(sign));
    const people = [...heads, ...staff];
    const pick = (list, i) => list[i % list.length];
    const range = `from=${encodeURIComponent(iso(Date.now() - 30 * 864e5))}&to=${encodeURIComponent(iso(Date.now() + 30 * 864e5))}`;
    const own = new Map();
    for (const p of staff) own.set(p.personId, (await p.get("/work?mine=true&limit=5")).items[0].id);
    const cursor = new Map();
    for (const p of heads) cursor.set(p.personId, (await p.raw("GET", "/work?limit=100")).meta?.nextCursor);
    const scenarios = [
      ["Department work, head", "list", heads, () => ["GET", "/work?limit=50"]],
      ["Department work, second page", "list", heads, (p) => ["GET", `/work?limit=100&cursor=${encodeURIComponent(cursor.get(p.personId) || "")}`]],
      ["My work, employee", "list", staff, () => ["GET", "/work?mine=true&limit=50"]],
      ["Department requests, head", "list", heads, () => ["GET", "/requests?limit=50"]],
      ["Decisions waiting, head", "list", heads, () => ["GET", "/decisions/pending?limit=50"]],
      ["Department staff", "list", heads, (p) => ["GET", `/departments/${p.departmentId}/staff?limit=50`]],
      ["Department workload", "list", heads, (p) => ["GET", `/departments/${p.departmentId}/workload?${range}`]],
      ["Search, head", "list", heads, () => ["GET", "/search?q=Secret&limit=20"]],
      ["Search, employee", "list", staff, () => ["GET", "/search?q=item&limit=20"]],
      ["Search, rare words", "list", heads, (_p, i) => ["GET", `/search?q=${encodeURIComponent(`item 12${i % 50}`)}&limit=20`]],
      ["Search, no match", "list", people, (_p, i) => ["GET", `/search?q=zebra${i}&limit=20`]],
      ["Home", "list", people, () => ["GET", "/me/home"]],
      ["Company work, Founder", "list", [w.founder], () => ["GET", "/work?limit=50"]],
      ["Company requests, Founder", "list", [w.founder], () => ["GET", "/requests?limit=50"]],
      ["Assign new work", "write", heads, (p, i) => ["POST", "/work", { title: `Load item ${i}`, assigneeId: company[heads.indexOf(p)].people[i % 24].personId, reviewerId: p.personId, dueAt: later(4320), priority: "MEDIUM" }]],
      ["Comment on work", "write", staff, (p, i) => ["POST", `/work/${own.get(p.personId)}/comments`, { text: `Load note ${i}` }]],
      ["Draft a request", "write", staff, (p, i) => ["POST", "/requests", { typeVersionId: w.type("TRAVEL"), targetScope: w.scope({ departmentId: p.departmentId }), purpose: `Load visit ${i}`, fields: { travelerId: p.personId, itinerary: "Lagos to Kano", startsAt: later(7200), endsAt: later(8640), fundingNote: "Team budget" } }]],
    ];

    const visit = (calls) => new Promise((resolve, reject) => {
      const child = fork(__filename, [], { env: { ...process.env, HQ_PERF_CHILD: "1" }, execArgv: [] });
      child.once("message", (m) => { child.kill(); resolve(m); });
      child.once("error", reject);
      child.send({ origin: w.origin, calls, concurrency: CONCURRENCY });
    });
    const call = ([name, , list, make], i) => { const p = pick(list, i); const [method, path, body] = make(p, i); return { name, method, path, body, token: p.token }; };
    const report = { environment: { node: process.version, postgres: (await w.prisma.$queryRaw`SELECT current_setting('server_version') AS v`)[0].v, cpus: require("node:os").cpus().length, api: "one process" }, size, concurrency: CONCURRENCY, limits: LIMITS, scenarios: [] };

    for (const s of scenarios.filter(([name]) => !process.env.HQ_PERF_ONLY || new RegExp(process.env.HQ_PERF_ONLY).test(name))) {
      // A founder alone may make 600 requests a minute, so that list is shorter.
      const samples = s[2].length === 1 ? Math.min(SAMPLES, 250) : SAMPLES;
      await visit(Array.from({ length: CONCURRENCY }, (_, i) => call(s, i)));
      const result = await visit(Array.from({ length: samples }, (_, i) => call(s, i)));
      const row = new Map(result.rows).get(s[0]);
      record = [];
      const one = call(s, 1);
      await fetch(`${w.origin}/api/v1/hq${one.path}`, { method: one.method, headers: { authorization: `Bearer ${one.token}`, ...(one.body ? { "content-type": "application/json", "idempotency-key": crypto.randomUUID() } : {}) }, body: one.body ? JSON.stringify(one.body) : undefined }).then((r) => r.text());
      await new Promise((resolve) => setTimeout(resolve, 50));
      const statements = record;
      record = null;
      const reads = statements.filter((q) => /^\s*(SELECT|WITH)/i.test(q.text || "") && !/FOR (UPDATE|SHARE)/i.test(q.text)).sort((a, b) => b.ms - a.ms);
      let plan = null;
      if (reads[0]) {
        const text = await explain(w.url, reads[0]);
        const root = text?.[0]?.["QUERY PLAN"]?.[0];
        const nodes = [];
        const walk = (n) => { nodes.push(n); for (const c of n.Plans || []) walk(c); };
        if (root) { walk(root.Plan); plan = { executionMs: root["Execution Time"], planningMs: root["Planning Time"], returned: root.Plan["Actual Rows"], buffers: root.Plan["Shared Hit Blocks"] + root.Plan["Shared Read Blocks"], fullScans: [...new Set(nodes.filter((n) => n["Node Type"] === "Seq Scan").map((n) => `${n["Relation Name"]} (${n["Actual Rows"] * n["Actual Loops"] + (n["Rows Removed by Filter"] || 0) * n["Actual Loops"]} rows)`))], indexes: [...new Set(nodes.map((n) => n["Index Name"]).filter(Boolean))] }; }
      }
      const entry = { name: s[0], kind: s[1], ...(row.times.length ? summary(row.times) : { samples: 0, p95: Infinity }), perSecond: Math.round(samples / (result.elapsed / 1000)), kilobytes: Math.round(row.bytes / 1024), statements: statements.length, slowestStatement: plan, errors: row.errors };
      entry.passed = entry.p95 <= LIMITS[s[1]] && !Object.keys(row.errors).length;
      if (process.env.HQ_PERF_SQL) entry.all = statements.map((q) => `${q.ms.toFixed(1)} ${q.text.replace(/SELECT.*? FROM/s, 'SELECT .. FROM').replaceAll('"public".', '').slice(0, 170)}`);
      if (process.env.HQ_PERF_SQL) entry.sql = reads.slice(0, 2).map((q) => `${Math.round(q.ms)} ms ${q.text}`);
      report.scenarios.push(entry);
      console.error(`${entry.passed ? "ok  " : "SLOW"} ${s[0].padEnd(32)} p50 ${entry.p50} p95 ${entry.p95} max ${entry.max} ms, ${entry.statements} statements, ${entry.perSecond}/s ${Object.keys(row.errors)[0] || ""}`);
    }
    if (process.argv[2]) fs.writeFileSync(process.argv[2], `${JSON.stringify(report, null, 2)}\n`);
    process.exitCode = report.scenarios.every((s) => s.passed) ? 0 : 1;
  } finally { await w.close(); }
}

async function explain(url, { text, values }) {
  const { Client } = require("pg");
  const client = new Client({ connectionString: url });
  await client.connect();
  try { return (await client.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${text}`, values)).rows; } catch (error) { return [{ "QUERY PLAN": [], error: error.message }]; } finally { await client.end(); }
}

if (process.env.HQ_PERF_CHILD) process.once("message", async (job) => process.send(await visitor(job)));
else main().then(() => process.exit(), (error) => { console.error(error); process.exit(1); });
