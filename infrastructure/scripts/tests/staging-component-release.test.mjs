import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { releaseStagingComponent } from "../staging-component-release.mjs";

test("recovery restores one component, resumes delivery and keeps successful retries idempotent", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "component-release-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, "affected");
  mkdirSync(directory);
  const neighbor = { name: "unrelated", image: "untouched" };
  const neighborPath = join(root, "unrelated", "active.json");
  mkdirSync(join(root, "unrelated"));
  writeFileSync(neighborPath, JSON.stringify(neighbor));
  const previous = { image: "previous" };
  const candidate = { image: "candidate" };
  const operations = [];
  let running = previous;
  const runtime = {
    prepare(record) { operations.push(["prepare", record]); },
    apply(record) { running = record; operations.push(["apply", record]); },
    verify(record) { assert.deepEqual(running, record); },
    remove() { running = null; operations.push(["remove"]); },
  };
  const state = (file, value) => writeFileSync(join(directory, file + ".json"), JSON.stringify(value));
  state("active", previous);
  state("pending", { previous, candidate });
  running = candidate;
  assert.deepEqual(await releaseStagingComponent(directory, candidate, runtime), { alreadyApplied: false });
  assert.deepEqual(operations, [["apply", previous], ["prepare", candidate], ["apply", candidate]]);
  assert.equal(existsSync(join(directory, "pending.json")), false);
  assert.deepEqual(await releaseStagingComponent(directory, candidate, runtime), { alreadyApplied: true });
  assert.equal(operations.length, 3);
  state("pending", { previous, candidate });
  assert.deepEqual(await releaseStagingComponent(directory, candidate, runtime), { alreadyApplied: true });
  assert.equal(operations.length, 3, "committed and healthy interrupted releases require no restart");
  assert.deepEqual(JSON.parse(readFileSync(neighborPath, "utf8")), neighbor);
});

test("first rollout failure removes only the candidate and clears its journal", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "component-release-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const candidate = { image: "candidate" };
  const removed = [];
  const runtime = {
    prepare() {},
    apply() {},
    verify() { throw new Error("candidate readiness failed"); },
    remove(record) { removed.push(record); },
  };
  await assert.rejects(releaseStagingComponent(directory, candidate, runtime), /candidate readiness failed/);
  assert.deepEqual(removed, [candidate]);
  assert.equal(existsSync(join(directory, "pending.json")), false);
});
