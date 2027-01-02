"use strict";

// Generates the pinned, reviewed Karryam Backoffice Bridge capability
// registry from a KarryGo checkout. Nothing is guessed: every method, path,
// query parameter, path parameter, request body schema and result schema is
// copied from the source OpenAPI and capability matrix.
//
//   KARRYGO_CHECKOUT=/path/to/KarryGo node scripts/pin-bridge-contract.js [--write]
//
// Without --write it only reports whether the committed files match the
// checkout (exit 1 on drift). Re-pinning is a reviewed change: the output is
// committed and the contract test compares it against the source again.

const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

const OPENAPI_DIR = "services/admin-backoffice-service/docs/openapi";
const BRIDGE_BASE = "/internal/karryam-admin/v1";
const OUT_DIR = path.join(__dirname, "..", "src", "bridge", "contracts");
const REGISTRY_FILE = path.join(OUT_DIR, "karrygo-capabilities.v1.json");
const SCHEMAS_FILE = path.join(OUT_DIR, "karrygo-bridge-schemas.v1.json");
const OWNER_COMMANDS_FILE = path.join(OUT_DIR, "karrygo-owner-commands.v1.json");
// The owner-command dictionaries (shared/go/admincommand). The Bridge
// OpenAPI only constrains `action` by pattern; which action needs an
// independent approval (ActionSpec.RequiresApproval) lives only here.
const OWNER_COMMAND_DIR = "shared/go/admincommand";
const OWNER_COMMAND_FILES = Object.freeze(["specs.go", "vendor.go", "wallet.go", "referral.go", "support.go", "verification.go", "notification.go", "partner.go"]);
const ACTION = /^[A-Z][A-Z0-9_]{0,63}$/;

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

// Capability ID prefix -> inventory module. Every capability belongs to
// exactly one inventory module so coverage is never double counted.
const MODULE_BY_PREFIX = Object.freeze({
  customer: "customer", taxi: "taxi", dispatch: "dispatch", hauling: "hauling", fleet: "fleet",
  vendor: "vendor", wallet: "wallet", pricing: "pricing", referral: "referral", notification: "notification", partner: "partner",
  verification: "verification", support: "support", media: "media", analytics: "analytics",
  hq: "governance", campaigns: "marketing", finance: "finance",
  bridge: "platform", overview: "platform", search: "platform", entities: "platform",
  operations: "platform", events: "platform", exports: "platform",
});

// Reviewed classification of every non-GET capability. GET is always READ.
//  READ       read-oriented contract that the source exposes as POST
//  RETRIEVAL  sensitive single-use content/evidence retrieval (governed)
//  SYNC       Stage A event pipeline only (never staff-facing)
//  COMMAND    anything that changes source or Bridge state
//  RETIRED    still in the source matrix, but the Bridge refuses it
//             (410 approval_moved_to_hq): bridge-local approvals moved to
//             HQ (KarryGo docs/admin-bridge/hq-approvals-and-authorization.md).
//             Never carried, never granted, never enabled.
const NON_GET_KIND = Object.freeze({
  "hq.finance.report": "READ",
  "hq.media.legacy-mapping": "READ",
  "media.case.content.read": "RETRIEVAL",
  "hq.exports.download": "RETRIEVAL",
  // HQ support chats: case-bound lookups, transcripts and single-use file
  // links of private conversations. Governed like other sensitive retrievals.
  "hq.chats.find": "RETRIEVAL",
  "hq.chats.read": "RETRIEVAL",
  "hq.chats.file": "RETRIEVAL",
  "hq.events.ack": "SYNC",
});
const SYNC_READS = new Set(["hq.events.feed"]);
// Bridge-local approval routes answered 410 approval_moved_to_hq.
const RETIRED_APPROVAL = /^(?:[a-z]+\.command\.approval|hq\.approvals)\.(?:propose|decide)$/;

function kindOf(cap) {
  if (cap.method === "GET") return SYNC_READS.has(cap.id) ? "SYNC" : "READ";
  if (RETIRED_APPROVAL.test(cap.id)) return "RETIRED";
  return NON_GET_KIND[cap.id] || "COMMAND";
}

function queryShape(names) {
  const key = names.join(",");
  const shapes = {
    "market,organization,purpose": "BASE",
    "market,organization,purpose,zone,tenant": "SCOPED",
    "market,organization,purpose,zone,tenant,start,end,limit,cursor": "SCOPED_WINDOW",
    "market,organization,purpose,zone,tenant,start,end,authority,product_code": "ANALYTICS",
  };
  if (!shapes[key]) throw new Error("UNKNOWN_QUERY_SHAPE:" + key);
  return shapes[key];
}

function pathParam(p) {
  const s = p.schema || {};
  const out = { name: p.name };
  if (s.format === "uuid") out.format = "uuid";
  if (s.pattern) out.pattern = s.pattern;
  if (s.maxLength) out.max_length = s.maxLength;
  if (!out.format && !out.pattern) throw new Error("PATH_PARAM_UNCONSTRAINED:" + p.name);
  return out;
}

function successSchema(op) {
  const code = Object.keys(op.responses).filter((c) => /^2/.test(c)).sort()[0];
  const response = op.responses[code];
  const media = response && response.content ? Object.keys(response.content)[0] : null;
  if (!media) return { status: Number(code), media: null, result: null };
  const schema = response.content[media].schema;
  if (media !== "application/json") return { status: Number(code), media, result: schema };
  if (!schema.properties || !schema.properties.result) throw new Error("ENVELOPE_WITHOUT_RESULT:" + op.operationId);
  return { status: Number(code), media, result: schema.properties.result };
}

function buildPinnedRegistry(checkout) {
  const dir = path.join(checkout, OPENAPI_DIR);
  const openapiRaw = fs.readFileSync(path.join(dir, "openapi.json"));
  const matrixRaw = fs.readFileSync(path.join(dir, "KARRYGO_ADMIN_CAPABILITY_MATRIX.json"));
  const openapi = JSON.parse(openapiRaw.toString("utf8"));
  const matrix = JSON.parse(matrixRaw.toString("utf8"));
  const byOperation = new Map();
  for (const [p, item] of Object.entries(openapi.paths)) {
    for (const [method, op] of Object.entries(item)) byOperation.set(op.operationId, { path: p, method: method.toUpperCase(), op });
  }
  const capabilities = matrix.map((cap) => {
    const found = byOperation.get(cap.id);
    if (!found) throw new Error("CAPABILITY_WITHOUT_OPERATION:" + cap.id);
    if (found.method !== cap.method || found.path !== BRIDGE_BASE + cap.bridge_endpoint) throw new Error("MATRIX_OPENAPI_MISMATCH:" + cap.id);
    const params = found.op.parameters || [];
    const query = params.filter((p) => p.in === "query");
    const success = successSchema(found.op);
    const module = MODULE_BY_PREFIX[cap.id.split(".")[0]];
    if (!module) throw new Error("UNMAPPED_MODULE:" + cap.id);
    const body = found.op.requestBody ? found.op.requestBody.content["application/json"].schema : null;
    return {
      id: cap.id,
      version: cap.version,
      module,
      kind: kindOf(cap),
      owner: cap.owner,
      method: cap.method,
      path: cap.bridge_endpoint,
      source_endpoint: cap.source_endpoint || null,
      path_params: params.filter((p) => p.in === "path").map(pathParam),
      query_shape: queryShape(query.map((p) => p.name)),
      query_required: query.filter((p) => p.required).map((p) => p.name),
      request_body: body,
      success_status: success.status,
      success_media: success.media,
      result_schema: success.result,
      matrix_state: cap.state,
      permission: cap.permission,
      risk: cap.risk,
      privacy: cap.privacy,
      scope: cap.scope,
      source_version_required: cap.source_version_required,
      idempotency_required: cap.idempotency_required,
      approval: cap.approval,
      feature_flag: cap.feature_flag,
      blocker: cap.blocker || null,
      source_tests: cap.tests,
    };
  });
  const byState = {};
  for (const c of capabilities) byState[c.matrix_state] = (byState[c.matrix_state] || 0) + 1;
  const registry = {
    contract: "karryam-backoffice-bridge",
    contract_version: openapi.info.version,
    bridge_base_path: BRIDGE_BASE,
    source_artifacts: {
      openapi_sha256: sha256(openapiRaw),
      capability_matrix_sha256: sha256(matrixRaw),
    },
    totals: { capabilities: capabilities.length, by_state: byState },
    capabilities,
  };
  const schemas = { components: { schemas: openapi.components.schemas } };
  return { registry, schemas };
}

// ---- owner-command dictionaries ------------------------------------------
// A deliberately narrow reader of the Go composite literals in
// shared/go/admincommand: for every Spec literal it takes Domain, Contract
// and the Actions map, and for every action whether RequiresApproval is the
// literal true. Anything it does not recognise fails the pin (never guessed).

// Removes // and /* */ comments outside string literals.
function stripGoComments(src) {
  let out = "";
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];
    if (c === '"' || c === "`") {
      const end = c === '"' ? /"/g : /`/g;
      let j = i + 1;
      for (; j < src.length; j += 1) {
        if (c === '"' && src[j] === "\\") { j += 1; continue; }
        if (src[j] === c) break;
      }
      out += src.slice(i, j + 1);
      i = j;
      void end;
    } else if (c === "/" && src[i + 1] === "/") {
      while (i < src.length && src[i] !== "\n") i += 1;
      out += "\n";
    } else if (c === "/" && src[i + 1] === "*") {
      const j = src.indexOf("*/", i + 2);
      if (j < 0) throw new Error("OWNER_COMMANDS_UNTERMINATED_COMMENT");
      i = j + 1;
    } else out += c;
  }
  return out;
}

// Index of the brace closing the one opened at `open` (strings skipped).
function closingBrace(src, open) {
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    const c = src[i];
    if (c === '"') { i += 1; while (i < src.length && src[i] !== '"') { if (src[i] === "\\") i += 1; i += 1; } continue; }
    if (c === "{") depth += 1;
    else if (c === "}") { depth -= 1; if (depth === 0) return i; }
  }
  throw new Error("OWNER_COMMANDS_UNBALANCED_BRACES");
}

// ActionSpec-returning helpers of one file: `name := func(...) ActionSpec {`
// and `func name(...) ActionSpec {`. Their body is read like an inline
// literal (a parameter-driven RequiresApproval is refused).
function actionHelpers(src) {
  const helpers = {};
  for (const re of [/\b([A-Za-z_][A-Za-z0-9_]*)\s*:=\s*func\s*\([^)]*\)\s*ActionSpec\s*\{/g, /\bfunc\s+([A-Za-z_][A-Za-z0-9_]*)\s*\([^)]*\)\s*ActionSpec\s*\{/g]) {
    for (const m of src.matchAll(re)) {
      const open = m.index + m[0].length - 1;
      if (helpers[m[1]]) throw new Error("OWNER_COMMANDS_HELPER_DUPLICATE:" + m[1]);
      helpers[m[1]] = src.slice(open + 1, closingBrace(src, open));
    }
  }
  return helpers;
}

function approvalFlag(name, body) {
  const flags = [...body.matchAll(/\bRequiresApproval\s*:\s*([A-Za-z0-9_.]+)/g)].map((x) => x[1]);
  if (flags.length > 1 || (flags.length === 1 && !["true", "false"].includes(flags[0]))) throw new Error("OWNER_COMMANDS_APPROVAL_NOT_LITERAL:" + name);
  return flags[0] === "true";
}

// Index of the parenthesis closing the one opened at `open` (strings skipped).
function closingParen(src, open) {
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    const c = src[i];
    if (c === '"') { i += 1; while (i < src.length && src[i] !== '"') { if (src[i] === "\\") i += 1; i += 1; } continue; }
    if (c === "(") depth += 1;
    else if (c === ")") { depth -= 1; if (depth === 0) return i; }
  }
  throw new Error("OWNER_COMMANDS_UNBALANCED_CALL");
}

function parseActions(block, helpers = {}) {
  // block: the text between the braces of map[string]ActionSpec{ ... }
  // Entries are `"NAME": { ...literal... }` or `"NAME": helper(args)` where
  // helper returns ActionSpec and is defined in the same file.
  const actions = {};
  const entry = /\s*"([^"]+)"\s*:\s*\{/y;
  const call = /\s*"([^"]+)"\s*:\s*([A-Za-z_][A-Za-z0-9_]*)\s*\(/y;
  let i = 0;
  while (i < block.length) {
    if (/^[\s,]*$/.test(block.slice(i))) break;
    entry.lastIndex = i;
    call.lastIndex = i;
    let m = entry.exec(block);
    let name;
    let close;
    let body;
    if (m) {
      name = m[1];
      const open = entry.lastIndex - 1;
      close = closingBrace(block, open);
      body = block.slice(open + 1, close);
    } else if ((m = call.exec(block))) {
      name = m[1];
      if (!Object.prototype.hasOwnProperty.call(helpers, m[2])) throw new Error("OWNER_COMMANDS_UNKNOWN_HELPER:" + m[2]);
      close = closingParen(block, call.lastIndex - 1);
      body = helpers[m[2]];
    } else throw new Error("OWNER_COMMANDS_UNRECOGNISED_ENTRY:" + block.slice(i, i + 60).trim());
    if (!ACTION.test(name)) throw new Error("OWNER_COMMANDS_ACTION_INVALID:" + name);
    if (actions[name]) throw new Error("OWNER_COMMANDS_ACTION_DUPLICATE:" + name);
    actions[name] = { requires_approval: approvalFlag(name, body) };
    i = close + 1;
    while (i < block.length && /[\s,]/.test(block[i])) i += 1;
  }
  return actions;
}

function buildOwnerCommands(checkout, capabilities) {
  const sourceFiles = {};
  const domains = {};
  for (const name of OWNER_COMMAND_FILES) {
    const rel = OWNER_COMMAND_DIR + "/" + name;
    const file = path.join(checkout, rel);
    if (!fs.existsSync(file)) throw new Error("OWNER_COMMANDS_SOURCE_MISSING:" + rel);
    const raw = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
    sourceFiles[rel] = sha256(Buffer.from(raw));
    const src = stripGoComments(raw);
    const starts = [...src.matchAll(/\bDomain\s*:\s*"([a-z][a-z0-9-]*)"/g)];
    starts.forEach((m, k) => {
      const end = k + 1 < starts.length ? starts[k + 1].index : src.length;
      const region = src.slice(m.index, end);
      const contract = /\bContract\s*:\s*"([^"]+)"/.exec(src.slice(Math.max(0, m.index - 400), end));
      const head = /\bActions\s*:\s*map\[string\]ActionSpec\s*\{/.exec(region);
      if (!head) throw new Error("OWNER_COMMANDS_ACTIONS_MISSING:" + m[1]);
      const open = m.index + head.index + head[0].length - 1;
      const close = closingBrace(src, open);
      if (domains[m[1]]) throw new Error("OWNER_COMMANDS_DOMAIN_DUPLICATE:" + m[1]);
      domains[m[1]] = { contract: contract ? contract[1] : null, actions: parseActions(src.slice(open + 1, close), actionHelpers(src)) };
    });
  }
  if (!Object.keys(domains).length) throw new Error("OWNER_COMMANDS_NOT_FOUND");
  // Bind every dictionary to its exact pinned submit capability and contract.
  const byId = new Map(capabilities.map((c) => [c.id, c]));
  const out = {};
  for (const domain of Object.keys(domains).sort()) {
    const d = domains[domain];
    const cap = byId.get(domain + ".command.submit");
    if (!cap) throw new Error("OWNER_COMMANDS_WITHOUT_SUBMIT_CAPABILITY:" + domain);
    const actions = Object.keys(d.actions).sort();
    if (!actions.length) throw new Error("OWNER_COMMANDS_EMPTY:" + domain);
    out[domain] = {
      submit_capability: cap.id,
      contract: d.contract,
      actions: Object.fromEntries(actions.map((a) => [a, d.actions[a]])),
    };
  }
  // Every owner submit capability in the matrix has a dictionary.
  for (const c of capabilities) if (/^[a-z]+\.command\.submit$/.test(c.id) && !out[c.id.split(".")[0]]) throw new Error("OWNER_COMMANDS_SUBMIT_WITHOUT_DICTIONARY:" + c.id);
  return {
    contract: "karryam.owner-command-dictionaries.v1",
    source: "KarryGo shared/go/admincommand (ActionSpec.RequiresApproval)",
    source_files_hash: "sha256 of the file with line endings normalized to LF",
    source_files: Object.fromEntries(Object.keys(sourceFiles).sort().map((k) => [k, sourceFiles[k]])),
    approval_field: "params.body.action",
    domains: out,
  };
}

const serialize = (value) => JSON.stringify(value, null, 1) + "\n";

if (require.main === module) {
  const checkout = process.env.KARRYGO_CHECKOUT;
  if (!checkout) { console.error("KARRYGO_CHECKOUT is required"); process.exit(2); }
  const { registry, schemas } = buildPinnedRegistry(checkout);
  const ownerCommands = buildOwnerCommands(checkout, registry.capabilities);
  const files = [[REGISTRY_FILE, serialize(registry)], [SCHEMAS_FILE, serialize(schemas)], [OWNER_COMMANDS_FILE, serialize(ownerCommands)]];
  if (process.argv.includes("--write")) {
    for (const [file, text] of files) fs.writeFileSync(file, text);
    console.log(JSON.stringify({ written: files.map(([f]) => path.basename(f)), totals: registry.totals }));
  } else {
    const drift = files.filter(([file, text]) => !fs.existsSync(file) || fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n") !== text).map(([f]) => path.basename(f));
    console.log(JSON.stringify({ drift, totals: registry.totals }));
    if (drift.length) process.exit(1);
  }
}

module.exports = { buildPinnedRegistry, buildOwnerCommands, stripGoComments, parseActions, actionHelpers, serialize, MODULE_BY_PREFIX, REGISTRY_FILE, SCHEMAS_FILE, OWNER_COMMANDS_FILE, kindOf, RETIRED_APPROVAL };
