#!/usr/bin/env node
"use strict";

// Container health check of the HQ worker: its own heartbeat is fresh. A
// switched-off worker has no heartbeat and is healthy by configuration.

const os = require("node:os");

async function main() {
  require("dotenv").config({ quiet: true });
  if (String(process.env.HQ_WORKER).trim().toLowerCase() !== "true") return 0;
  const { prisma } = require("../../src/shared/config/database");
  try {
    return await prisma.hqWorkerHeartbeat.count({ where: { workerId: { startsWith: `${os.hostname()}:` }, state: "RUNNING", beatAt: { gte: new Date(Date.now() - 120_000) } } }) ? 0 : 1;
  } finally { await prisma.$disconnect().catch(() => {}); }
}

main().then((code) => process.exit(code), () => process.exit(1));
