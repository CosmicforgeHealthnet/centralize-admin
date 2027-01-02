"use strict";

// Shared plumbing for the HQ operational scripts. Every script is a dry run
// unless --apply is given, names the database it expects, and prints only
// counts and opaque IDs.

const fs = require("node:fs");

function parseArgs(argv = process.argv.slice(2)) {
  const out = { apply: false };
  for (const arg of argv) {
    if (arg === "--apply") out.apply = true;
    else {
      const match = /^--([a-z-]+)=(.+)$/.exec(arg);
      if (!match) throw new Error(`Unknown option ${arg}`);
      out[match[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = match[2];
    }
  }
  return out;
}

const readInput = (file) => {
  if (!file) throw new Error("--input=<file.json> is required");
  return JSON.parse(fs.readFileSync(file, "utf8"));
};

// The database must be the one the operator named, in the named environment.
async function assertTarget(prisma, deps, { database, environment }) {
  if (!database || !environment) throw new Error("Name the expected database and environment");
  if (environment !== deps.environment) throw new Error(`This process serves ${deps.environment}, not ${environment}`);
  const [row] = await prisma.$queryRaw`SELECT current_database() AS name`;
  if (row.name !== database) throw new Error("Connected to a different database than the one named");
  if (!(await deps.schema.isReady())) throw new Error("The HQ schema is not complete in this database");
}

async function main(run) {
  require("dotenv").config();
  const { prisma } = require("../../src/shared/config/database");
  const logger = require("../../src/shared/utils/logger");
  const { createHqDeps } = require("../../src/modules/hq");
  const deps = createHqDeps({ prisma, logger });
  try {
    const result = await run({ prisma, deps, args: parseArgs() });
    console.log(JSON.stringify(result, null, 2));
    if (result?.ok === false) process.exitCode = 1;
  } catch (error) {
    console.error(JSON.stringify({ ok: false, error: error.message }));
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

module.exports = { parseArgs, readInput, assertTarget, main };
