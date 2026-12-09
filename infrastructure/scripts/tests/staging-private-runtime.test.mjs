import assert from "node:assert/strict";
import test from "node:test";
import { privateStagingCompose } from "../staging-private-runtime.mjs";

const digest = "f".repeat(64);
const runtime = { kind: "private-node", port: 4100, readiness: "/health/ready", workers: { events: "src/worker.js" } };

test("a declared private service gets an isolated app, worker and executable health check", () => {
  const compose = privateStagingCompose("sample-product", digest, runtime);
  assert.equal(compose.name, "cf-hq-staging-sample-product");
  assert.deepEqual(compose.networks, { private: { internal: true } });
  assert.deepEqual(Object.keys(compose.services), ["app", "worker-events"]);
  for (const service of Object.values(compose.services)) {
    assert.equal(service.image, "ghcr.io/cosmicforgehealthnet/sample-product@sha256:" + digest);
    assert.deepEqual(service.networks, ["private"]);
    assert.equal(service.env_file[0].path, "/etc/cosmicforge/staging/components/sample-product.env");
    for (const field of ["ports", "volumes", "privileged", "network_mode", "build", "depends_on"]) {
      assert.equal(Object.hasOwn(service, field), false);
    }
  }
  assert.deepEqual(compose.services.app.healthcheck.test.slice(0, 3), ["CMD", "node", "-e"]);
  assert.deepEqual(compose.services["worker-events"].command, ["src/worker.js"]);
});

test("declarations cannot introduce mounts, host networking, mutable images or shell workers", () => {
  for (const bad of [
    { ...runtime, volumes: ["/:/host"] },
    { ...runtime, network_mode: "host" },
    { ...runtime, readiness: "/x;id" },
    { ...runtime, port: 80 },
    { ...runtime, workers: { escape: "/bin/sh" } },
    { ...runtime, workers: { escape: "src/../other.js" } },
  ]) {
    assert.throws(() => privateStagingCompose("sample-product", digest, bad));
  }
  assert.throws(() => privateStagingCompose("../sample-product", digest, runtime));
  assert.throws(() => privateStagingCompose("sample-product", "latest", runtime));
});
