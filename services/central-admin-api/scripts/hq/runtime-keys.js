#!/usr/bin/env node
"use strict";

// Creates the HQ secrets of one environment where they are used, once. Values
// never leave the directory: only one-way fingerprints are printed.
//
//   node scripts/hq/runtime-keys.js --directory=/run/secrets/cosmicforge-hq

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const FILES = { evidence: "h1", mfa: "k1" };

function ensureKeys(directory) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  fs.chmodSync(directory, 0o700);
  return Object.entries(FILES).map(([name, id]) => {
    const file = path.join(directory, name);
    let created = true;
    // "wx": an existing key is never replaced; files encrypted with it would be lost.
    try { fs.writeFileSync(file, `${id}:${crypto.randomBytes(32).toString("base64")}\n`, { flag: "wx", mode: 0o400, flush: true }); } catch (error) { if (error.code !== "EEXIST") throw error; created = false; }
    fs.chmodSync(file, 0o400);
    const entries = fs.readFileSync(file, "utf8").trim().split(",").map((entry) => entry.split(":"));
    if (!entries.length || entries.some(([key, value]) => !/^[\w-]{1,32}$/.test(key) || Buffer.from(value || "", "base64").length !== 32)) throw new Error(`The ${name} key file is damaged; it was not replaced`);
    return { name, created, keys: entries.map(([key, value]) => `${key}:${crypto.createHash("sha256").update(`cosmicforge-hq-key:${value}`).digest("hex").slice(0, 16)}`) };
  });
}

if (require.main === module) {
  const directory = process.argv.find((a) => a.startsWith("--directory="))?.slice(12);
  if (!directory || !path.isAbsolute(directory)) { console.error("Use --directory=/absolute/path"); process.exit(1); }
  try { console.log(`HQ_RUNTIME_KEYS ${JSON.stringify(ensureKeys(directory))}`); } catch (error) { console.error(error.message); process.exit(1); }
}

module.exports = { ensureKeys };
