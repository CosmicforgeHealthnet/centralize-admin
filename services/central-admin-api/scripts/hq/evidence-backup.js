#!/usr/bin/env node
"use strict";

// One verified copy of the evidence volume per day. The files are already
// encrypted; the keys are not part of the copy.
//
//   node scripts/hq/evidence-backup.js --from=DIR --to=DIR [--keep=7]

const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const NAME = /^evidence-\d{8}\.tar$/;

function backup({ from, to, keep = 7, now = new Date() }) {
  const name = `evidence-${now.toISOString().slice(0, 10).replaceAll("-", "")}.tar`;
  const file = path.join(to, name);
  const made = !fs.existsSync(file);
  if (made) {
    const partial = `${file}.partial`;
    execFileSync("tar", ["-cf", partial, "-C", from, "."]);
    fs.chmodSync(partial, 0o600);
    execFileSync("tar", ["-tf", partial], { stdio: "ignore", maxBuffer: Infinity });
    fs.renameSync(partial, file);
  }
  const old = fs.readdirSync(to).filter((n) => NAME.test(n)).sort().reverse().slice(Math.max(1, keep));
  for (const n of old) fs.unlinkSync(path.join(to, n));
  return { file: name, made, bytes: fs.statSync(file).size, dropped: old };
}

if (require.main === module) {
  const option = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  try {
    console.log(`HQ_EVIDENCE_BACKUP ${JSON.stringify(backup({ from: option("from"), to: option("to"), keep: Number(option("keep")) || 7 }))}`);
  } catch (error) { console.error(`Evidence backup failed: ${error.message}`); process.exit(1); }
}

module.exports = { backup };
