"use strict";

// The real worker process: it stops on a signal and when its log reader dies.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawn } = require("node:child_process");

const ENTRY = path.resolve(__dirname, "../../src/hq-worker.js");
const launch = (env = {}) => spawn(process.execPath, [ENTRY], { cwd: path.resolve(__dirname, "../.."), env: { ...process.env, HQ_WORKER: "false", ...env }, stdio: ["ignore", "pipe", "pipe"] });
const ended = (child, ms = 15000) => new Promise((resolve) => {
  const timer = setTimeout(() => { child.kill("SIGKILL"); resolve("STUCK"); }, ms);
  child.on("exit", (code, signal) => { clearTimeout(timer); resolve(code ?? signal); });
});
const idle = (child) => new Promise((resolve) => { let text = ""; child.stdout.on("data", (b) => { text += b; if (text.includes("idle:")) resolve(text); }); });

test("a switched-off worker idles and stops cleanly on a signal", async () => {
  const child = launch();
  await idle(child);
  child.kill("SIGTERM");
  assert.equal(await ended(child), 0);
});

test("a worker whose log reader has gone still stops", async () => {
  const child = launch();
  await idle(child);
  child.stdout.destroy();
  child.stderr.destroy();
  await new Promise((resolve) => setTimeout(resolve, 200));
  child.kill("SIGTERM");
  assert.notEqual(await ended(child), "STUCK");
});
