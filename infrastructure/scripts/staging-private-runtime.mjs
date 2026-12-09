const componentId = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const healthPath = /^\/[a-z0-9][a-z0-9/_-]*$/;
const digestRef = /^[a-f0-9]{64}$/;
const check = [
  "const http = require('node:http');",
  "const port = Number(process.argv[1]), path = process.argv[2];",
  "const request = http.get({host:'127.0.0.1', port, path, timeout:2500}, response => {",
  "  response.resume(); process.exitCode = Number(response.statusCode !== 200);",
  "});",
  "request.on('timeout', () => request.destroy(new Error('health timeout')));",
  "request.on('error', () => { process.exitCode = 1; });",
].join("\n");

function assertEnvironment(id, digest, runtime) {
  if (!componentId.test(id) || id.length > 49 || !digestRef.test(digest)) throw new Error("Invalid immutable component identity");
  if (!runtime || runtime.kind !== "private-node" || !Number.isInteger(runtime.port) ||
      runtime.port < 1024 || runtime.port > 65535 || !healthPath.test(runtime.readiness)) {
    throw new Error("Invalid private workload runtime");
  }
  const keys = new Set(["kind", "port", "readiness", "workers"]);
  if (Object.keys(runtime).some((key) => !keys.has(key))) throw new Error("Unsupported private workload configuration");
  const workers = runtime.workers ?? {};
  if (!workers || typeof workers !== "object" || Array.isArray(workers) || Object.entries(workers).some(([name, script]) =>
    !componentId.test(name) || name.length > 30 || typeof script !== "string" ||
    !/^src\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(?:js|mjs|cjs)$/.test(script))) {
    throw new Error("Invalid private workload worker entry point");
  }
  return workers;
}

// Generate the entire Compose model. A service declaration can select its own
// image, port, health endpoint and worker entry points. Host paths, networking
// and privileges come from this staging runtime configuration.
export function privateStagingCompose(id, digest, runtime) {
  const workers = assertEnvironment(id, digest, runtime);
  const workload = {
    image: `ghcr.io/cosmicforgehealthnet/${id}@sha256:${digest}`,
    user: "10001:10001",
    init: true,
    read_only: true,
    cap_drop: ["ALL"],
    security_opt: ["no-new-privileges:true"],
    restart: "unless-stopped",
    pids_limit: 128,
    mem_limit: "384m",
    cpus: 0.5,
    tmpfs: ["/tmp:size=16m,mode=1777,noexec,nosuid,nodev"],
    networks: ["private"],
    env_file: [{ path: `/etc/cosmicforge/staging/components/${id}.env`, required: false }],
    environment: { APP_ENV: "staging", NODE_ENV: "production", PORT: String(runtime.port) },
  };
  const service = {
    ...workload,
    healthcheck: {
      test: ["CMD", "node", "-e", check, String(runtime.port), runtime.readiness],
      interval: "5s", timeout: "4s", retries: 12, start_period: "15s",
    },
  };
  const workerServices = Object.fromEntries(Object.entries(workers).map(([name, script]) =>
    ["worker-" + name, { ...workload, entrypoint: ["node"], command: [script] }]));
  return {
    name: "cf-hq-staging-" + id,
    services: { app: service, ...workerServices },
    networks: { private: { internal: true } },
  };
}
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";


if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , id, digest, manifest] = process.argv;
  const { runtime } = JSON.parse(readFileSync(manifest, "utf8"));
  process.stdout.write(JSON.stringify(privateStagingCompose(id, digest, runtime), null, 2) + "\n");
}
