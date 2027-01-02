#!/usr/bin/env node
"use strict";

// Prints NAME=url for each suite that needs its own migrated PostgreSQL
// database, built by replaying every reviewed migration on DATABASE_URL's
// server. For CI and local runs; the databases carry the disposable prefix.
//
//   node scripts/testing/disposable-databases.js >> "$GITHUB_ENV"

const NAMES = ["KARRYAM_REFERRAL_TEST_DATABASE_URL", "PRODUCT_ACTION_REQUESTS_TEST_DATABASE_URL", "VERIFICATION_INBOX_TEST_DATABASE_URL"];

(async () => {
  const log = console.log;
  console.log = console.error;
  const { replayVerify } = require("../social-operations/db-replay-verify");
  const lines = [];
  for (const name of NAMES) lines.push(`${name}=${(await replayVerify({ keep: true })).replayUrl}`);
  log(lines.join("\n"));
  process.exit(0);
})().catch((error) => { console.error(`Disposable databases failed: ${error.message}`); process.exit(1); });
