import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { privateStagingCompose } from "./staging-private-runtime.mjs";

const releaseManifest = /^services\/([a-z][a-z0-9]*(?:-[a-z0-9]+)*)\/staging-release\.json$/;
const componentId = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const commit = /^[0-9a-f]{40}$/;
const sharedInput = /^(?:(?:packages|infrastructure)\/[a-zA-Z0-9][a-zA-Z0-9._/-]*|Dockerfile|\.dockerignore)$/;
const nonRuntime = /(?:^|\/)(?:docs|tests?|__tests__|fixtures|__fixtures__|__snapshots__)\/|\.(?:md|mdx|rst|adoc)$|\.(?:test|spec|fixture)\.[^/]+$/i;

function trackedFiles(repository, revision) {
  return git(repository, ["ls-tree", "-r", "-z", "--name-only", revision]).split("\0").filter(Boolean);
}

function git(repository, args) {
  return execFileSync("git", ["-C", repository, ...args], { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
}

function readCatalog(repository, revision) {
  const files = trackedFiles(repository, revision);
  const tracked = new Set(files);
  return files.flatMap((file) => {
    const match = releaseManifest.exec(file);
    if (!match) return [];
    const id = match[1];
    const manifest = JSON.parse(git(repository, ["show", revision + ":" + file]));
    const input = (value) => typeof value === "string" && sharedInput.test(value)
      && !value.split("/").some((part) => part === "." || part === ".." || part === "");
    if (manifest.schema !== 1 || !Array.isArray(manifest.sharedInputs) || !manifest.sharedInputs.every(input)) {
      throw new Error("Invalid staging runtime manifest for " + id);
    }
    if (manifest.runtime !== undefined) privateStagingCompose(id, "0".repeat(64), manifest.runtime);
    if (!tracked.has("services/" + id + "/Dockerfile")) throw new Error("Missing Dockerfile for " + id);
    return [{ id, directory: "services/" + id + "/", sharedInputs: manifest.sharedInputs }];
  });
}

const matchesPath = (file, input) => file === input || file.startsWith(input + "/");

export function selectStagingComponents(catalog, changedPaths) {
  const files = changedPaths.filter((file) => !nonRuntime.test(file));
  return catalog.filter(({ directory, sharedInputs }) => files.some((file) => file.startsWith(directory)
    || sharedInputs.some((input) => matchesPath(file, input))));
}

export function readStagingImpact({ repository, base, head, lastApplied }) {
  if (!commit.test(base) || !commit.test(head)) throw new Error("Expected full staging commit IDs");
  if (lastApplied !== undefined && (!lastApplied || typeof lastApplied !== "object" || Array.isArray(lastApplied))) {
    throw new Error("Expected component release baselines");
  }
  for (const [id, revision] of Object.entries(lastApplied ?? {})) {
    if (!componentId.test(id) || typeof revision !== "string" || !commit.test(revision)) {
      throw new Error("Invalid component release baseline for " + id);
    }
  }
  const catalog = readCatalog(repository, head);
  const before = new Set(readCatalog(repository, base).map(({ id }) => id));
  const changedByBase = new Map();
  function changedSince(start) {
    if (!commit.test(start)) throw new Error("Invalid release baseline");
    if (!changedByBase.has(start)) {
      git(repository, ["merge-base", "--is-ancestor", start, head]);
      changedByBase.set(start, git(repository, ["diff", "--no-renames", "--name-only", "-z", start, head, "--"]).split("\0").filter(Boolean));
    }
    return changedByBase.get(start);
  }
  changedSince(base);
  const provision = [];
  const affected = catalog.filter((component) => {
    const deployed = lastApplied && Object.hasOwn(lastApplied, component.id) ? lastApplied[component.id] : undefined;
    if (deployed === undefined && (lastApplied !== undefined || !before.has(component.id))) {
      provision.push(component.id);
      return true;
    }
    return selectStagingComponents([component], changedSince(deployed === undefined ? base : deployed)).length > 0;
  });
  const present = new Set(catalog.map(({ id }) => id));
  return {
    affected: affected.map(({ id }) => id),
    provision,
    removed: [...new Set([...before, ...Object.keys(lastApplied ?? {})])].filter((id) => !present.has(id)).sort(),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , base, head, deployedState] = process.argv;
  const lastApplied = deployedState ? JSON.parse(readFileSync(deployedState, "utf8")) : undefined;
  const result = readStagingImpact({ repository: process.cwd(), base, head, lastApplied });
  process.stdout.write(JSON.stringify(result) + "\n");
}
