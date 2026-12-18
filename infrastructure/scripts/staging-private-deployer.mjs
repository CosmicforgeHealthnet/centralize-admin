import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { releaseStagingComponent } from "./staging-component-release.mjs";
import { privateStagingCompose } from "./staging-private-runtime.mjs";

const releaseRoot = "/srv/cosmicforge/staging/release/components";

function docker(args) {
  return execFileSync("/usr/bin/docker", args, { encoding: "utf8", timeout: 180_000 }).trim();
}

// Called only after the staging capability has independently verified the
// image attestation, environment and current release lock.
export async function rollOutPrivateStagingComponent(id, candidate) {
  if (!candidate || !/^[0-9a-f]{40}$/.test(candidate.revision)) throw new Error("Missing staging source revision");
  privateStagingCompose(id, candidate.digest, candidate.runtime);
  const directory = join(releaseRoot, id);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  return releaseStagingComponent(directory, candidate, {
    prepare(record) {
      const { model, compose } = resolve(record);
      docker(["pull", model.services.app.image]);
      const [image] = JSON.parse(docker(["image", "inspect", model.services.app.image]));
      if (image.Config.Labels?.["org.opencontainers.image.revision"] !== record.revision) {
        throw new Error("Private staging image revision does not match");
      }
      compose("config", "--quiet");
    },
    apply(record, previous) {
      const { model, compose } = resolve(record);
      compose("up", "--detach", "--wait", "--wait-timeout", "90", "--no-deps", "--no-build",
        "--pull", "never", ...Object.keys(model.services));
      if (previous) {
        const old = resolve(previous);
        const retired = Object.keys(old.model.services).filter((name) => !(name in model.services));
        if (retired.length) old.compose("rm", "--stop", "--force", ...retired);
      }
    },
    verify(record) {
      const { model, compose } = resolve(record);
      const [image] = JSON.parse(docker(["image", "inspect", model.services.app.image]));
      const network = model.name + "_private";
      const [isolated] = JSON.parse(docker(["network", "inspect", network]));
      if (!isolated.Internal || isolated.Labels?.["com.docker.compose.project"] !== model.name) {
        throw new Error("Private staging network is missing or not isolated");
      }
      const membership = new Set(Object.keys(isolated.Containers ?? {}));
      for (const name of Object.keys(model.services)) {
        const containerId = compose("ps", "--quiet", name);
        if (!/^[0-9a-f]{12,64}$/.test(containerId)) throw new Error("Expected one private staging container per service");
        const [container] = JSON.parse(docker(["inspect", containerId]));
        if (!membership.delete(container.Id)) throw new Error("Private staging container is missing from its network");
        if (container.Image !== image.Id || !container.State.Running || container.HostConfig.Privileged ||
            Object.keys(container.HostConfig.PortBindings ?? {}).length ||
            Object.keys(container.NetworkSettings.Networks).join() !== network ||
            docker(["exec", containerId, "id", "-u"]) !== "10001") {
          throw new Error("Private staging container violates its release model");
        }
        if (name === "app" && container.State.Health?.Status !== "healthy") throw new Error("Private staging app is unready");
      }
      if (membership.size) throw new Error("Private staging network contains unrelated containers");
    },
    remove(record) {
      const { model, compose } = resolve(record);
      compose("rm", "--stop", "--force", ...Object.keys(model.services));
    },
  });

  function resolve(record) {
    const model = privateStagingCompose(id, record.digest, record.runtime);
    const json = JSON.stringify(model) + "\n";
    const file = join(directory, "compose-" + createHash("sha256").update(json).digest("hex") + ".json");
    writeFileSync(file, json, { mode: 0o600 });
    const compose = (...args) => docker(["compose", "--project-name", model.name, "--file", file, ...args]);
    return { model, compose };
  }
}
