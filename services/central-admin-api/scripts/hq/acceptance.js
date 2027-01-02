#!/usr/bin/env node
"use strict";

// The API acceptance matrix. The suites write down what they really proved
// for each operation (HQ_COVERAGE_DIR); this compares it with what applies to
// every registered operation and fails on any gap, so an endpoint added later
// cannot be released untested.
//
//   HQ_COVERAGE_DIR=dir npm test && npm run hq:acceptance -- --from=dir [--write]

const fs = require("node:fs");
const path = require("node:path");
const { operations } = require("../../src/modules/hq");
const resources = require("../../src/shared/hq/resources");
const { BASELINE } = require("../../src/shared/auth/hq-policy");

const DOCS = path.resolve(__dirname, "../../../../docs/hq");
const shapes = require("../../src/modules/hq/openapi/responses.json");
const employee = new Set(Object.values(BASELINE).flat());
const companyWide = new Set(BASELINE.ENTITY_WIDE);
const record = (o) => o.path.includes("{id}") && o.resource && o.subject !== false;
const resource = (o) => (o.resource ? resources.get(o.resource) : null);
const required = (o) => o.hasBody && !o.body.safeParse({}).success;

// rule: [applies, why it does not apply, what was checked]
const RULES = {
  success: [() => true, "", "at least one valid request succeeded in a business journey, and its answer matched the OpenAPI document"],
  receipt: [(o) => o.write, "changes nothing", "one committed receipt"],
  audit: [(o) => o.write, "changes nothing", "one audit entry in the same transaction"],
  parallel: [(o) => o.write, "changes nothing", "two identical commands at once had one effect"],
  replay: [(o) => o.write, "changes nothing", "a repeat returned the first result"],
  "key-reuse": [(o) => o.write, "changes nothing", "a reused key with another request: 409 DUPLICATE_KEY_BODY"],
  outcome: [(o) => shapes[o.id].status.includes(202), "finishes in the request", "the accepted work reached its final state"],
  session: [() => true, "", "no session: 401 SESSION_REQUIRED"],
  role: [(o) => !employee.has(o.action), "a right every employee has over their own records", "an employee without the duty: 403 SCOPE_DENIED, nothing changed"],
  "two-factor": [(o) => o.mfa, "not a sensitive operation", "no recent confirmation: 403 MFA_STEP_UP_REQUIRED, nothing changed"],
  "unknown-filter": [() => true, "", "400 INVALID_INPUT"],
  "unknown-field": [(o) => o.hasBody, "takes no body", "400 INVALID_INPUT"],
  "missing-field": [required, "no required field", "every required field, one at a time: 400 INVALID_INPUT"],
  "wrong-type": [required, "no required field", "400 INVALID_INPUT"],
  "idempotency-key": [(o) => o.write, "changes nothing", "a malformed key: 400 INVALID_INPUT"],
  "version-required": [(o) => o.match, "no version to protect", "no If-Match: 428 PRECONDITION_REQUIRED"],
  "version-stale": [(o) => o.match, "no version to protect", "an old version: 412 STALE_VERSION"],
  absent: [(o) => o.path.includes("{id}"), "names no record", "404 RESOURCE_NOT_FOUND"],
  reachable: [(o) => record(o) && !o.match, "covered by version-stale, or names no protected record", "the record answers in its own company"],
  company: [(o) => record(o) && (resource(o).tenant || resource(o).scopeWhere), "names no company record", "another company's record: 404"],
  department: [(o) => record(o) && !companyWide.has(o.action), "names no record, or every employee may read it", "another department's record: 404, or 403 where everyone may read it"],
  product: [(o) => record(o) && !companyWide.has(o.action), "names no record, or every employee may read it", "product-limited access does not reach it"],
  "page-size": [(o) => o.list, "not a list", "0 and 101 refused"],
  "page-link": [(o) => o.list, "not a list", "a forged link: 400 CURSOR_INVALID"],
  "page-limit": [(o) => o.list, "not a list", "the limit holds and the next page differs"],
};

function collect(directory) {
  const proven = {};
  const suites = {};
  for (const file of fs.readdirSync(directory)) {
    const run = JSON.parse(fs.readFileSync(path.join(directory, file), "utf8"));
    for (const [id, counts] of run.seen) if (counts.ok && run.suite !== "catalogue.test.js") { (proven[id] ||= new Set()).add("success"); (suites[id] ||= new Set()).add(run.suite.replace(".test.js", "")); }
    for (const [id, rules] of Object.entries(run.proven || {})) for (const rule of rules) (proven[id] ||= new Set()).add(/^(approved-execution$|later:(?!.*:(QUEUED|PENDING|DEAD|FAILED)$))/.test(rule) ? "outcome" : rule);
  }
  return { proven, suites };
}

function matrix(directory) {
  const { proven, suites } = collect(directory);
  const missing = [];
  const rows = operations.map((o) => {
    const checks = {};
    for (const [rule, [applies, why]] of Object.entries(RULES)) {
      if (!applies(o)) checks[rule] = `n/a: ${why}`;
      else if (proven[o.id]?.has(rule)) checks[rule] = "proven";
      else { checks[rule] = "MISSING"; missing.push(`${o.id}: ${rule}`); }
    }
    return { id: o.id, action: o.action, summary: o.summary, suites: [...(suites[o.id] || [])].sort(), checks };
  });
  const totals = Object.fromEntries(Object.keys(RULES).map((rule) => { const of = rows.map((r) => r.checks[rule]); return [rule, { applicable: of.filter((v) => !v.startsWith("n/a")).length, proven: of.filter((v) => v === "proven").length }]; }));
  return { operations: rows.length, totals, missing, rows };
}

function markdown(m) {
  const mark = (v) => (v === "proven" ? "✓" : v === "MISSING" ? "✗" : "–");
  const rules = Object.keys(RULES);
  const short = { success: "ok", receipt: "rec", audit: "aud", parallel: "par", replay: "rep", "key-reuse": "key", outcome: "out", session: "ses", role: "rol", "two-factor": "2fa", "unknown-filter": "uf", "unknown-field": "ub", "missing-field": "mf", "wrong-type": "wt", "idempotency-key": "ik", "version-required": "vr", "version-stale": "vs", absent: "abs", reachable: "rch", company: "com", department: "dep", product: "prd", "page-size": "ps", "page-link": "pl", "page-limit": "pm" };
  return [
    "# Operation acceptance", "", "Generated by `npm run hq:acceptance -- --from=DIR --write` from what the suites really did. Do not edit. CI rebuilds it from its own run and fails on any gap. [operation-acceptance.json](operation-acceptance.json) holds the reason for every check that does not apply.", "",
    "| Check | Code | Applicable | Proven | What was checked |", "| --- | --- | --- | --- | --- |",
    ...rules.map((r) => `| ${r} | ${short[r]} | ${m.totals[r].applicable} | ${m.totals[r].proven} | ${RULES[r][2]} |`), "",
    `| Operation | ${rules.map((r) => short[r]).join(" | ")} | Journeys |`, `| --- |${rules.map(() => " --- |").join("")} --- |`,
    ...m.rows.map((r) => `| \`${r.id}\` | ${rules.map((k) => mark(r.checks[k])).join(" | ")} | ${r.suites.join(", ")} |`), "",
  ].join("\n");
}

if (require.main === module) {
  const from = process.argv.find((a) => a.startsWith("--from="))?.slice(7) || process.env.HQ_COVERAGE_DIR;
  if (!from) throw new Error("Use --from=DIR, the HQ_COVERAGE_DIR of a test run");
  const result = matrix(from);
  if (process.argv.includes("--write")) {
    fs.writeFileSync(path.join(DOCS, "operation-acceptance.json"), `${JSON.stringify(result, null, 1)}\n`);
    fs.writeFileSync(path.join(DOCS, "operation-acceptance.md"), markdown(result));
  }
  console.log(JSON.stringify({ operations: result.operations, totals: result.totals, missing: result.missing }, null, 1));
  if (result.missing.length) process.exitCode = 1;
}

module.exports = { matrix, RULES };
