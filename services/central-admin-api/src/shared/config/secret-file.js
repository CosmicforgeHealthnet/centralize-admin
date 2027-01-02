"use strict";

// A secret given directly in the environment, or in a root-only file named by
// <NAME>_FILE. The variable wins. A file others can read is refused.
const fs = require("node:fs");

function secretFrom(env, name) {
  if (env[name]) return env[name];
  const file = env[`${name}_FILE`];
  if (!file) return "";
  const stat = fs.statSync(file);
  if (!stat.isFile() || (stat.mode & 0o077) !== 0) throw new Error(`${name}_FILE must be a regular file only its owner can read`);
  return fs.readFileSync(file, "utf8").trim();
}

module.exports = { secretFrom };
