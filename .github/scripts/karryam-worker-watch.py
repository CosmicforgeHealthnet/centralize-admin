"""Repair only the worker of an already running, certified staging release."""
import datetime
import json
import os
import tempfile
import fcntl
import hashlib
import pathlib
import re
import socket
import subprocess
import time

PROJECT = "cf-product-admin-staging"
APP = PROJECT + "-karryam-admin-1"
WORKER = PROJECT + "-karryam-admin-worker-1"
RELEASE = pathlib.Path("/srv/cosmicforge/staging/release")
CONFIG = pathlib.Path("/etc/cosmicforge/staging/karryam-admin.env")
COMPOSE = pathlib.Path("/opt/cosmicforge/product-admin-staging/bundle/infrastructure/product-admin/staging/docker-compose.yml")
PIN = "94386126c688bed1da08a7e83bfa414d719b1cfb80fe19a8f3f6e9f02c9376d0"


def require(condition):
    if not condition:
        raise RuntimeError("staging worker recovery guard failed")


def protected(path):
    stat = path.stat()
    require(path.is_file() and path.resolve() == path and stat.st_uid == 0 and not stat.st_mode & 0o022)
    return path.read_bytes()


def docker(*args):
    return subprocess.check_output(["docker", *args], timeout=45, text=True, stderr=subprocess.DEVNULL).strip()


def inspect(name, field):
    return docker("container", "inspect", "-f", "{{" + field + "}}", name)


def recovery():
    require(socket.gethostname().split(".")[0] == "vmi3171522")
    if (RELEASE / "karryam-pending").exists() or (RELEASE / "hold-worker").exists():
        return "held"
    running = docker("ps", "--format", "{{.Names}}").splitlines()
    if WORKER in running or APP not in running or PROJECT + "-product-integration-core-1" not in running:
        return "unchanged"
    flags = protected(CONFIG).decode().splitlines()
    for key in ["KARRYAM_ADMIN_ENABLED", "KARRYAM_BRIDGE_FEED_ENABLED"]:
        if [v for v in flags if v.startswith(key + "=")] != [key + "=true"]:
            return "disabled"
    images = RELEASE / "images.env"
    lines = protected(images).decode().splitlines()
    require("PA_HOST_ROOT=/srv/cosmicforge/staging" in lines and "PA_CONFIG_ROOT=/etc/cosmicforge/staging" in lines)
    ref = inspect(APP, ".Config.Image")
    require(re.fullmatch(r"ghcr.io/cosmicforgehealthnet/karryam-admin@sha256:[a-f0-9]{64}", ref))
    require([v for v in lines if v.startswith("KARRYAM_ADMIN_IMAGE=")] == ["KARRYAM_ADMIN_IMAGE=" + ref])
    require(inspect(APP, 'index .Config.Labels "com.docker.compose.project"') == PROJECT)
    require(inspect(APP, ".Image") == docker("image", "inspect", "-f", "{{.Id}}", ref))
    contract = docker("image", "inspect", "-f", '{{index .Config.Labels "com.cosmicforge.bridge-contract"}}', ref)
    require(re.fullmatch("[a-f0-9]{40}", contract))
    bridge = "karrygo-admin-backoffice-service"
    require(bridge in running and docker("image", "inspect", "-f", '{{index .Config.Labels "org.opencontainers.image.revision"}}', inspect(bridge, ".Image")) == contract)
    require(hashlib.sha256(protected(COMPOSE)).hexdigest() == PIN)
    if WORKER in docker("ps", "-a", "--format", "{{.Names}}").splitlines():
        require(inspect(WORKER, ".State.Status") == "exited" and inspect(WORKER, ".Config.Image") == ref)
        require(inspect(WORKER, 'index .Config.Labels "com.docker.compose.project"') == PROJECT)
    for name in ["cf-staging-karryam-bridge", "cf-staging-karryam-admin-db"]:
        require(docker("network", "inspect", "-f", "{{.Internal}}", name) == "true")
    docker("compose", "--project-name", PROJECT, "--env-file", str(images), "-f", str(COMPOSE),
           "up", "-d", "--no-build", "--pull", "never", "--no-deps", "karryam-admin-worker")
    time.sleep(8)
    require(inspect(WORKER, ".State.Running") == "true" and inspect(WORKER, ".Image") == inspect(APP, ".Image"))
    return "recovered"


def renewal_status():
    cfg = pathlib.Path("/etc/karryam-admin-lifecycle/renewal.json")
    def unit(command, name):
        return subprocess.run(["systemctl", command, "--quiet", name], timeout=10).returncode == 0
    if not cfg.is_file():
        return "UNCONFIGURED", None
    status = "PENDING"
    if unit("is-failed", "karryam-admin-lifecycle.service"):
        status = "FAILED"
    elif unit("is-active", "karryam-admin-lifecycle.timer"):
        status = "SCHEDULED"
    try:
        # Only public certificate end dates leave the protected host.
        files = json.loads(protected(cfg))["workload_certificates"]
        require(isinstance(files,list) and 0 < len(files) <= 8)
        dates = []
        for file in files:
            require(pathlib.Path(file).is_absolute())
            raw = subprocess.check_output(["openssl","x509","-noout","-enddate","-in",file],
                                          stderr=subprocess.DEVNULL,timeout=4,text=True)
            dates.append(datetime.datetime.strptime(raw.strip(),"notAfter=%b %d %H:%M:%S %Y GMT")
                         .replace(tzinfo=datetime.timezone.utc))
        return status, min(dates).isoformat()
    except (ValueError,TypeError,KeyError,OSError,RuntimeError,subprocess.SubprocessError):
        return status, None


def publish(result):
    # Existing runtime mount. Use an atomic replacement, no secret mounts
    # or container sockets. The dashboard treats a missing report as unknown.
    directory = pathlib.Path("/srv/cosmicforge/staging/run/pic")
    require(directory.resolve() == directory and directory.is_dir())
    status, expires = renewal_status()
    record = dict(environment="staging",product="karryam",observed=int(time.time()),
                  renewal=status,worker=result,certificate_expires_at=expires)
    with tempfile.NamedTemporaryFile(dir=directory,delete=False) as out:
        os.fchown(out.fileno(),0,10002)
        os.fchmod(out.fileno(),0o640)
        out.write(json.dumps(record).encode())
    os.replace(out.name,directory/"maintenance-karryam.json")


if __name__ == "__main__":
    with open("/run/lock/cf-product-admin-staging.lock", "a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit(0)
        result = "failed"
        try:
            result = recovery()
            print("staging_worker", result)
        finally:
            publish(result)
