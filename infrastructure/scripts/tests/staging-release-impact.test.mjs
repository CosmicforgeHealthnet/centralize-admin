import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { readStagingImpact } from "../staging-release-impact.mjs";

test("staging impact selects changed components from their last successful revision", (t) => {
  const repository = mkdtempSync(join(tmpdir(), "staging-impact-"));
  t.after(() => rmSync(repository, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-C", repository, ...args], { encoding: "utf8" }).trim();
  const file = (name, data) => {
    const path = join(repository, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data);
  };
  const service = (id, sharedInputs = []) => {
    file("services/" + id + "/staging-release.json", JSON.stringify({ schema: 1, sharedInputs }));
    file("services/" + id + "/Dockerfile", "FROM scratch\n");
  };
  const commit = (message) => {
    git("add", "--all");
    git("-c", "user.name=CI", "-c", "user.email=ci@example.invalid", "commit", "-qm", message);
    return git("rev-parse", "HEAD");
  };
  git("init", "--quiet");
  git("config", "core.autocrlf", "false");
  service("core", ["packages/contracts"]);
  service("karryam", ["packages/contracts"]);
  service("unrelated");
  const deployed = commit("deployed baseline");
  file("services/karryam/migrations/002.sql", "SELECT 1;");
  file("docs/service.md", "doc edit");
  file("services/unrelated/tests/contract.test.js", "test edit");
  const first = commit("migration and inert changes");
  const plan = (base, head, lastApplied) => readStagingImpact({ repository, base, head, lastApplied });
  assert.deepEqual(plan(deployed, first), { affected: ["karryam"], provision: [], removed: [] });
  file("packages/contracts/index.js", "module.exports = {};");
  service("new-product");
  const second = commit("shared input and new product");
  assert.deepEqual(plan(first, second), { affected: ["core", "karryam", "new-product"], provision: ["new-product"], removed: [] });
  file("docs/other.md", "new docs");
  const third = commit("docs only");
  assert.deepEqual(plan(second, third, { karryam: deployed, core: second, unrelated: deployed }),
    { affected: ["karryam", "new-product"], provision: ["new-product"], removed: [] });
  assert.deepEqual(plan(third, third), { affected: [], provision: [], removed: [] });
  git("rm", "-rq", "services/unrelated");
  const removed = commit("remove a service");
  assert.deepEqual(plan(third, removed), { affected: [], provision: [], removed: ["unrelated"] });
  file("docs/after-removal.md", "unrelated change");
  const later = commit("advance past the removal");
  assert.deepEqual(plan(removed, later, { core: removed, karryam: removed, "new-product": removed, unrelated: third }),
    { affected: [], provision: [], removed: ["unrelated"] });
  assert.throws(() => plan(removed, later, { unrelated: ["untrusted"] }), /Invalid component release baseline/);
});
