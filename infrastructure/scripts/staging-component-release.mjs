import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

function flushDirectory(directory) {
  // Windows can run the selection and transaction fixtures. The staging
  // capability runs on Linux, where this fsync persists directory changes.
  if (process.platform === "win32") return;
  const fd = openSync(directory, "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

function read(directory, state) {
  const path = join(directory, state + ".json");
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
}

function write(directory, state, value) {
  const path = join(directory, state + ".json");
  const temporary = path + ".tmp";
  const fd = openSync(temporary, "w", 0o600);
  try {
    writeFileSync(fd, JSON.stringify(value) + "\n");
    fsyncSync(fd);
  } finally { closeSync(fd); }
  renameSync(temporary, path);
  flushDirectory(directory);
}

function finish(directory) {
  unlinkSync(join(directory, "pending.json"));
  flushDirectory(directory);
}

async function restore(directory, runtime, pending) {
  if (pending.previous) {
    await runtime.apply(pending.previous, pending.candidate);
    await runtime.verify(pending.previous);
  } else {
    await runtime.remove(pending.candidate);
  }
  write(directory, "active", pending.previous);
  finish(directory);
}

// Archive committed state independently per component. The host caller holds
// the staging release lock and verifies the candidate's provenance first.
export async function releaseStagingComponent(directory, candidate, runtime) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  let active = read(directory, "active");
  const pending = read(directory, "pending");
  if (pending) {
    if (isDeepStrictEqual(active, pending.candidate)) {
      try {
        await runtime.verify(active);
      } catch {
        await restore(directory, runtime, pending);
        active = pending.previous;
      }
      if (isDeepStrictEqual(active, pending.candidate)) finish(directory);
    } else if (isDeepStrictEqual(active, pending.previous)) {
      await restore(directory, runtime, pending);
    } else {
      throw new Error("Component release changed outside the pending transaction");
    }
  }
  if (isDeepStrictEqual(active, candidate)) {
    await runtime.verify(candidate);
    return { alreadyApplied: true };
  }

  await runtime.prepare(candidate);
  const change = { previous: active, candidate };
  write(directory, "pending", change);
  try {
    await runtime.apply(candidate, active);
    await runtime.verify(candidate);
  } catch (error) {
    await restore(directory, runtime, change);
    throw error;
  }
  write(directory, "active", candidate);
  finish(directory);
  return { alreadyApplied: false };
}
