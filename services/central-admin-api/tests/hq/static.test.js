"use strict";

// Checks on the source itself: no unknown error code, no stub, no direct
// product database or bridge access.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "../../src");
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith(".js") ? [path.join(dir, e.name)] : []));
const files = [...walk(path.join(root, "modules/hq")), ...walk(path.join(root, "shared/hq")), path.join(root, "hq-worker.js")];

test("every HQ error code is in the catalogue", () => {
  const { CODES } = require("../../src/shared/hq/request-errors");
  for (const file of files) for (const [, code] of fs.readFileSync(file, "utf8").matchAll(/hqError\("([A-Z_]+)"/g)) assert.ok(CODES[code], `${code} in ${path.relative(root, file)}`);
});

test("no HQ source is a stub", () => {
  for (const file of files) assert.doesNotMatch(fs.readFileSync(file, "utf8"), /\b(TODO|FIXME|NOT_IMPLEMENTED|not implemented|status\(501\))\b/, path.relative(root, file));
});

test("HQ never opens a product database or bridge itself", () => {
  for (const file of files) assert.doesNotMatch(fs.readFileSync(file, "utf8"), /BRIDGE_(URL|TOKEN)|_DATABASE_URL|new PrismaClient|require\("pg"\)/, path.relative(root, file));
});
test("every requirement names code and a test that exist", () => {
  require("../../src/modules/hq");
  assert.deepEqual(require("../../scripts/hq/traceability").build().problems, []);
});
