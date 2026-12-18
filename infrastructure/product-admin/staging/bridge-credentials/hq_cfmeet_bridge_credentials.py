#!/usr/bin/env python3
"""HQ agent for automated HQ <-> CF Meet Admin Bridge credential rotation.

Implements the HQ side of the shared contract
docs/product-admin/cfmeet-bridge-credential-rotation-protocol.md (v1):

  run         scheduled pass (systemd timer): process CF Meet messages, time out
              stale flows, initiate client-cert / hmac / staff-key rotations
              when due, write status/hq.json, daily encrypted backup
  status      print the current HQ credential status (read-only)
  rotate-now  --kind client-cert|hmac|staff-key: initiate a rotation now
  probe       readiness + signed Bridge probe against the running service
  backup      encrypted backup of HQ-side rotation state
  restore     <file> [--recreate]: restore a backup (tamper-checked)

Python 3 standard library + the openssl CLI only. Runs as root. Never prints,
logs or audits a secret value: only key ids, certificate fingerprints, dates,
states and outcome codes. Every external effect (openssl, compose recreate,
readiness, probe, ownership, clock) goes through Hooks so the full lifecycle
runs in tests with throwaway material.
"""

import argparse
import base64
import datetime as dt
import hashlib
import hmac
import http.client
import io
import json
import os
import re
import secrets
import shutil
import socket
import subprocess
import sys
import tarfile
import tempfile
import time
import uuid

try:  # POSIX only; tests on Windows run without locking
    import fcntl
except ImportError:  # pragma: no cover - Windows
    fcntl = None

PROTOCOL_VERSION = 1
AGENT = "hq-cfmeet-bridge-credentials"
KINDS = ("client-cert", "hmac", "staff-key")
PERIOD_DAYS = {"hmac": 90, "staff-key": 180}
CLIENT_CERT_LEAD_DAYS = 90
DUE_DAYS_LEFT = 90          # rotation is due at days_left <= 90 for every kind
BANDS = (7, 30, 60, 90)
RESPONSE_TIMEOUT_DAYS = 7
FAILURE_BACKOFF_DAYS = 3
PROCESSED_RETENTION_DAYS = 400
BACKUP_RETENTION_DAYS = 30
BACKUP_INTERVAL_HOURS = 20
MAX_MESSAGE_BYTES = 256 * 1024
SECRET_GID = 10003
SUBJECT_CN = "cosmicforge-hq-cfmeet-admin"
CONTAINER_SECRETS = "/run/secrets/cfmeet-admin"
COMPOSE_PROJECT = "cf-product-admin-staging"
CM_CONTAINER = COMPOSE_PROJECT + "-cfmeet-admin-1"
CM_SERVICES = ("cfmeet-admin", "cfmeet-admin-worker")

ENV_SERVICE_KID = "CFMEET_BRIDGE_SERVICE_KID"
ENV_STAFF_KID = "CFMEET_BRIDGE_STAFF_KID"
ENV_PINS = "CFMEET_BRIDGE_SERVER_FINGERPRINTS"
ENV_REVOKED = "CFMEET_BRIDGE_REVOKED_FINGERPRINTS"
ENV_CLIENT_URI = "CFMEET_BRIDGE_CLIENT_URI"
BRIDGE_ENV_KEYS = (ENV_SERVICE_KID, ENV_STAFF_KID, ENV_PINS)
FILE_ENV = {
    "ca": "CFMEET_BRIDGE_CA_FILE",
    "cert": "CFMEET_BRIDGE_CLIENT_CERT_FILE",
    "key": "CFMEET_BRIDGE_CLIENT_KEY_FILE",
    "hmac": "CFMEET_BRIDGE_HMAC_KEY_FILE",
    "staff": "CFMEET_BRIDGE_STAFF_PRIVATE_KEY_FILE",
}
PRIVATE_FILES = ("key", "hmac", "staff")
KIND_PRIVATE_FILE = {"client-cert": "key", "hmac": "hmac", "staff-key": "staff"}

UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
KID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$")
FP_RE = re.compile(r"^[0-9a-f]{64}$")
TYPE_RE = re.compile(r"^[a-z][a-z0-9-]{0,40}\.[a-z][a-z0-9-]{0,40}$")
CERT_RE = re.compile(rb"-----BEGIN CERTIFICATE-----\s+([A-Za-z0-9+/=\s]+?)-----END CERTIFICATE-----")
REASON_RE = re.compile(r"[^A-Z0-9_:.-]")

SAFE_AUDIT_KEYS = ("event", "id", "type", "kind", "key_id", "old_key_id", "outcome", "reason", "file", "count", "detail", "dry_run")


class AgentError(Exception):
    """A sanitized, operator-facing failure code."""

    def __init__(self, code):
        super().__init__(code)
        self.code = code


def reason_code(value, default="ERROR"):
    text = REASON_RE.sub("_", str(value or default).upper())[:120]
    return text or default


def utcnow():
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0)


def iso(t):
    if t is None:
        return None
    return t.astimezone(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def parse_iso(value):
    if not isinstance(value, str) or not value:
        return None
    try:
        t = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    if t.tzinfo is None:
        t = t.replace(tzinfo=dt.timezone.utc)
    return t


def days_until(t, now):
    return int((t - now).total_seconds() // 86400)


def band_for(days_left):
    for b in BANDS:
        if days_left <= b:
            return b
    return None


# --------------------------------------------------------------------------
# Paths and hooks
# --------------------------------------------------------------------------

# The shared spool layout, identical to the CF Meet agent's SPOOL_DIRS (status/ apart, 0755).
SPOOL_SUBDIRS = ("hq-to-cfmeet", "hq-to-cfmeet/processed", "hq-to-cfmeet/rejected",
                 "cfmeet-to-hq", "cfmeet-to-hq/processed", "cfmeet-to-hq/rejected", "secrets")


def SPOOL_LAYOUT_DIRS(paths):
    return [os.path.join(paths.rotation_root, *d.split("/")) for d in SPOOL_SUBDIRS]


class Paths:
    def __init__(self, env=None):
        env = os.environ if env is None else env
        g = lambda k, d: env.get(k) or d  # noqa: E731
        self.rotation_root = g("ROTATION_ROOT", "/var/lib/cfmeet-bridge-rotation")
        self.state_dir = g("HQ_BCR_STATE_DIR", "/var/lib/hq-cfmeet-bridge-credentials")
        self.log_dir = g("HQ_BCR_LOG_DIR", "/var/log/hq-cfmeet-bridge-credentials")
        self.config_root = g("PA_CONFIG_ROOT", "/etc/cosmicforge/staging")
        self.host_root = g("PA_HOST_ROOT", "/srv/cosmicforge/staging")
        self.bundle = g("PA_BUNDLE", "/opt/cosmicforge/product-admin-staging/bundle")
        self.backup_key = g("HQ_BCR_BACKUP_KEY_FILE", "/etc/hq-cfmeet-bridge-credentials/backup.key")
        self.backup_dir = g("HQ_BCR_BACKUP_DIR", os.path.join(self.state_dir, "backups"))
        j = os.path.join
        self.env_file = j(self.config_root, "cfmeet-admin.env")
        self.secrets_dir = j(self.config_root, "secrets", "cfmeet-admin")
        self.images_env = j(self.host_root, "release", "images.env")
        self.compose_file = j(self.bundle, "infrastructure", "product-admin", "staging", "docker-compose.yml")
        self.socket = j(self.host_root, "run", "cfmeet-admin", "cfmeet-admin.sock")
        self.outbox = j(self.rotation_root, "hq-to-cfmeet")
        self.inbox = j(self.rotation_root, "cfmeet-to-hq")
        self.spool_secrets = j(self.rotation_root, "secrets")
        self.status_dir = j(self.rotation_root, "status")
        self.audit = j(self.log_dir, "audit.jsonl")
        self.lock = j(self.state_dir, "lock")
        self.state_file = j(self.state_dir, "state.json")
        self.pending_dir = j(self.state_dir, "pending")
        self.tmp_dir = j(self.state_dir, "tmp")


class Hooks:
    """Every external effect. Tests replace methods with fakes."""

    def __init__(self, paths):
        self.paths = paths

    def now(self):
        return utcnow()

    def new_id(self):
        return str(uuid.uuid4())

    def openssl(self, args, data=None):
        try:
            res = subprocess.run(["openssl"] + list(args), input=data, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                 stdin=None if data is not None else subprocess.DEVNULL, timeout=120, check=False)
        except FileNotFoundError:
            raise AgentError("OPENSSL_NOT_FOUND")
        except subprocess.TimeoutExpired:
            raise AgentError("OPENSSL_TIMEOUT")
        if res.returncode != 0:
            # stderr is never echoed: it could quote input material.
            raise AgentError("OPENSSL_" + reason_code(args[0]) + "_FAILED")
        return res.stdout

    def set_owner_mode(self, path, uid, gid, mode):
        if hasattr(os, "chown"):
            os.chown(path, uid, gid)
        os.chmod(path, mode)

    def compose_env(self):
        env = dict(os.environ)
        env["PA_CONFIG_ROOT"] = self.paths.config_root
        env["PA_HOST_ROOT"] = self.paths.host_root
        return env

    def recreate(self):
        p = self.paths
        if not os.path.isfile(p.images_env) or not images_has_cfmeet(p.images_env):
            return False, "CFMEET_NOT_IN_RELEASE"
        cmd = ["docker", "compose", "--project-name", COMPOSE_PROJECT, "--env-file", p.images_env, "-f", p.compose_file,
               "--profile", "cfmeet", "up", "-d", "--force-recreate"] + list(CM_SERVICES)
        try:
            res = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=600, env=self.compose_env(), check=False)
        except (OSError, subprocess.TimeoutExpired):
            return False, "RECREATE_FAILED"
        return (res.returncode == 0), ("OK" if res.returncode == 0 else "RECREATE_FAILED")

    def ready(self, timeout_s=120):
        deadline = time.monotonic() + timeout_s
        status = 0
        while time.monotonic() < deadline:
            status = unix_http_status(self.paths.socket, "/health/ready")
            if status == 200:
                return True, "OK"
            time.sleep(3)
        return False, "NOT_READY_" + str(status)

    def probe(self):
        cmd = ["docker", "exec", CM_CONTAINER, "node", "scripts/bridge-probe.js"]
        try:
            res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=90, check=False)
        except (OSError, subprocess.TimeoutExpired):
            return False, "PROBE_NOT_RUN"
        code = "PROBE_FAILED"
        for line in reversed(res.stdout.decode("utf-8", "replace").splitlines()):
            try:
                out = json.loads(line)
            except ValueError:
                continue
            if isinstance(out, dict):
                code = ("PROBE_" + reason_code(out.get("result", "FAIL")) + ":" + reason_code(out.get("health", "-")) + ":"
                        + reason_code(out.get("capabilities", "-")) + ":" + reason_code(out.get("feed", "-")))
                break
        return res.returncode == 0, ("OK" if res.returncode == 0 else code)


def unix_http_status(sock_path, path):
    if not hasattr(socket, "AF_UNIX"):
        return 0

    class Conn(http.client.HTTPConnection):
        def connect(self):
            s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
            s.settimeout(5)
            s.connect(sock_path)
            self.sock = s

    try:
        c = Conn("local", timeout=5)
        c.request("GET", path)
        status = c.getresponse().status
        c.close()
        return status
    except OSError:
        return 0


def images_has_cfmeet(path):
    try:
        with open(path, "r", encoding="utf-8") as f:
            return any(re.match(r"^CFMEET_ADMIN_IMAGE=.+", line) for line in f)
    except OSError:
        return False


# --------------------------------------------------------------------------
# Env file editing (only the bridge keys change; everything else byte-for-byte)
# --------------------------------------------------------------------------

def env_parse(text):
    values = {}
    for line in text.splitlines():
        m = re.match(r"^([A-Za-z_][A-Za-z0-9_]*)=(.*)$", line)
        if m:
            values[m.group(1)] = m.group(2)
    return values


def env_set(text, updates):
    for key in updates:
        if key not in BRIDGE_ENV_KEYS:
            raise AgentError("ENV_KEY_NOT_MANAGED")
    lines = text.splitlines(keepends=True)
    for key, value in updates.items():
        if "\n" in value or "\r" in value:
            raise AgentError("ENV_VALUE_INVALID")
        found = False
        for i, line in enumerate(lines):
            if line.startswith(key + "="):
                body = line.rstrip("\r\n")
                ending = line[len(body):]
                lines[i] = key + "=" + value + ending
                found = True
        if not found:
            if lines and not lines[-1].endswith("\n"):
                lines[-1] = lines[-1] + "\n"
            lines.append(key + "=" + value + "\n")
    return "".join(lines)


def pin_list(value):
    if not value or not value.strip():
        return []
    out = []
    for v in value.split(","):
        v = v.strip().replace(":", "").lower()
        if v and v not in out:
            out.append(v)
    return out


# --------------------------------------------------------------------------
# PEM helpers
# --------------------------------------------------------------------------

def split_certs(pem):
    if isinstance(pem, str):
        pem = pem.encode("ascii", "strict")
    out = []
    for m in CERT_RE.finditer(pem):
        body = b"".join(m.group(1).split())
        try:
            base64.b64decode(body, validate=True)
        except ValueError:
            raise AgentError("PEM_INVALID")
        lines = [body[i:i + 64] for i in range(0, len(body), 64)]
        out.append(b"-----BEGIN CERTIFICATE-----\n" + b"\n".join(lines) + b"\n-----END CERTIFICATE-----\n")
    return out


def cert_fingerprint(cert_pem):
    body = b"".join(cert_pem.split(b"-----")[2].split())
    return hashlib.sha256(base64.b64decode(body)).hexdigest()


def b64url_key():
    return base64.urlsafe_b64encode(secrets.token_bytes(32)).rstrip(b"=")


# --------------------------------------------------------------------------
# The agent
# --------------------------------------------------------------------------

class Agent:
    def __init__(self, paths=None, hooks=None, out=None):
        self.paths = paths or Paths()
        self.hooks = hooks or Hooks(self.paths)
        self.out = out or sys.stdout
        self.run_id = None
        self.state = None
        self.dry_run = False
        self._lock_fd = None

    # ---------------- output / audit ----------------

    def emit(self, obj):
        self.out.write(json.dumps(obj, sort_keys=True) + "\n")

    def audit(self, event, **fields):
        if self.dry_run:
            return
        rec = {"ts": iso(self.hooks.now()), "agent": AGENT, "run": self.run_id, "event": event}
        for k, v in fields.items():
            if k not in SAFE_AUDIT_KEYS or v is None:
                continue
            rec[k] = v if isinstance(v, (int, bool)) else str(v)[:160]
        line = (json.dumps(rec, sort_keys=True) + "\n").encode("utf-8")
        os.makedirs(self.paths.log_dir, mode=0o700, exist_ok=True)
        fd = os.open(self.paths.audit, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o600)
        try:
            if fcntl:
                fcntl.flock(fd, fcntl.LOCK_EX)
            os.write(fd, line)
            os.fsync(fd)
        finally:
            if fcntl:
                fcntl.flock(fd, fcntl.LOCK_UN)
            os.close(fd)

    # ---------------- locking / state ----------------

    def lock(self):
        os.makedirs(self.paths.state_dir, mode=0o700, exist_ok=True)
        fd = os.open(self.paths.lock, os.O_RDWR | os.O_CREAT, 0o600)
        if fcntl:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except OSError:
                os.close(fd)
                raise AgentError("ANOTHER_RUN_IN_PROGRESS")
        self._lock_fd = fd

    def unlock(self):
        if self._lock_fd is not None:
            if fcntl:
                fcntl.flock(self._lock_fd, fcntl.LOCK_UN)
            os.close(self._lock_fd)
            self._lock_fd = None

    def load_state(self):
        try:
            with open(self.paths.state_file, "r", encoding="utf-8") as f:
                state = json.load(f)
        except FileNotFoundError:
            state = {}
        state.setdefault("v", 1)
        for k in ("pending", "handled", "rotated_at", "last_rotation", "failures", "sticky_alerts", "cf_flows"):
            state.setdefault(k, {})
        state.setdefault("used_kids", {})
        for k in ("hmac", "staff-key"):
            state["used_kids"].setdefault(k, [])
        state.setdefault("last_backup_at", None)
        self.state = state
        return state

    def save_state(self):
        if self.dry_run:
            return
        os.makedirs(self.paths.state_dir, mode=0o700, exist_ok=True)
        self.atomic_write(self.paths.state_file, json.dumps(self.state, indent=1, sort_keys=True).encode("utf-8"), (0, 0, 0o600))

    # ---------------- files ----------------

    def file_meta(self, path, default):
        try:
            st = os.stat(path)
        except FileNotFoundError:
            return default
        if os.name == "nt":  # no POSIX ownership on Windows (tests only)
            return default
        return (st.st_uid, st.st_gid, st.st_mode & 0o7777)

    def atomic_write(self, path, data, meta):
        d = os.path.dirname(path) or "."
        os.makedirs(d, exist_ok=True)
        fd, tmp = tempfile.mkstemp(prefix="." + os.path.basename(path) + ".", suffix=".tmp", dir=d)
        try:
            with os.fdopen(fd, "wb") as f:
                f.write(data)
                f.flush()
                os.fsync(f.fileno())
            self.hooks.set_owner_mode(tmp, meta[0], meta[1], meta[2])
            os.replace(tmp, path)
        except BaseException:
            try:
                os.unlink(tmp)
            except OSError:
                pass
            raise
        if os.name != "nt":
            dfd = os.open(d, os.O_RDONLY)
            try:
                os.fsync(dfd)
            finally:
                os.close(dfd)

    def ensure_dir(self, path, mode, tighten=True):
        if not os.path.isdir(path):
            os.makedirs(path, exist_ok=True)
            self.hooks.set_owner_mode(path, 0, 0, mode)
        elif tighten and os.name != "nt":
            st = os.stat(path)
            if st.st_uid == 0 and (st.st_mode & 0o7777) != mode:
                os.chmod(path, mode)

    def ensure_spool(self):
        p = self.paths
        self.ensure_dir(p.rotation_root, 0o700)
        for d in SPOOL_LAYOUT_DIRS(p):
            self.ensure_dir(d, 0o700)
        # status/ is readable (0755, files 0644): it is bind-mounted read-only
        # into cfmeet-admin (uid 10003) and holds no secrets.
        self.ensure_dir(p.status_dir, 0o755)

    # ---------------- inspection ----------------

    def read_env(self):
        try:
            with open(self.paths.env_file, "rb") as f:
                raw = f.read()
        except FileNotFoundError:
            raise AgentError("ENV_FILE_MISSING")
        return raw.decode("utf-8")

    def host_path(self, env, which):
        value = env.get(FILE_ENV[which], "").strip()
        if not value:
            raise AgentError(FILE_ENV[which] + "_NOT_SET")
        if not value.startswith(CONTAINER_SECRETS + "/") or "/" in value[len(CONTAINER_SECRETS) + 1:] or ".." in value:
            raise AgentError(FILE_ENV[which] + "_NOT_IN_SECRETS_MOUNT")
        return os.path.join(self.paths.secrets_dir, value[len(CONTAINER_SECRETS) + 1:])

    def inspect(self):
        """Current HQ bridge configuration: env, files, activity."""
        ctx = {"active": False, "inactive_reason": None, "env_text": None, "env": {}, "files": {}}
        try:
            text = self.read_env()
        except AgentError as e:
            ctx["inactive_reason"] = e.code
            return ctx
        env = env_parse(text)
        ctx["env_text"] = text
        ctx["env"] = env
        try:
            ctx["files"] = {k: self.host_path(env, k) for k in FILE_ENV}
        except AgentError as e:
            ctx["files"] = {}
            ctx["inactive_reason"] = e.code
        if ctx["inactive_reason"]:
            return ctx
        if env.get("CFMEET_ADMIN_ENABLED") != "true" or env.get("CFMEET_BRIDGE_ENABLED") != "true":
            ctx["inactive_reason"] = "HQ_BRIDGE_DISABLED"
        elif not images_has_cfmeet(self.paths.images_env):
            ctx["inactive_reason"] = "CFMEET_NOT_IN_RELEASE"
        else:
            ctx["active"] = True
        return ctx

    def read_file(self, path):
        with open(path, "rb") as f:
            return f.read()

    def cert_info(self, cert_pem):
        o = self.hooks.openssl(["x509", "-noout", "-subject", "-issuer", "-startdate", "-enddate", "-nameopt", "RFC2253"], cert_pem).decode("utf-8", "replace")
        text = self.hooks.openssl(["x509", "-noout", "-text"], cert_pem).decode("utf-8", "replace")
        fields = {}
        for line in o.splitlines():
            if "=" in line:
                k, v = line.split("=", 1)
                fields[k.strip()] = v.strip()

        def date(v):
            v = " ".join(v.split())
            return dt.datetime.strptime(v, "%b %d %H:%M:%S %Y GMT").replace(tzinfo=dt.timezone.utc)

        uris = []
        lines = text.splitlines()
        for i, line in enumerate(lines):
            if "X509v3 Subject Alternative Name" in line and i + 1 < len(lines):
                uris = re.findall(r"URI:([^,\s]+)", lines[i + 1])
        return {
            "subject": fields.get("subject", ""),
            "issuer": fields.get("issuer", ""),
            "not_before": date(fields["notBefore"]),
            "not_after": date(fields["notAfter"]),
            "is_ca": bool(re.search(r"CA:TRUE", text)),
            "client_auth": "TLS Web Client Authentication" in text,
            "uris": uris,
            "fingerprint": cert_fingerprint(split_certs(cert_pem)[0]),
        }

    def pubkey_of_cert(self, cert_pem):
        return self.hooks.openssl(["x509", "-noout", "-pubkey"], cert_pem).strip()

    def pubkey_of_key(self, key_pem):
        return self.hooks.openssl(["pkey", "-pubout"], key_pem).strip()

    def check_ca_bundle(self, pem):
        certs = split_certs(pem)
        if not certs:
            raise AgentError("CA_BUNDLE_EMPTY")
        now = self.hooks.now()
        current = 0
        for c in certs:
            info = self.cert_info(c)
            if not info["is_ca"]:
                raise AgentError("CA_BUNDLE_NOT_A_CA")
            if info["not_before"] <= now < info["not_after"]:
                current += 1
        if current == 0:
            raise AgentError("CA_BUNDLE_NOT_CURRENTLY_VALID")
        return certs

    def merge_bundle(self, current_pem, extra_pem):
        merged = list(split_certs(current_pem))
        seen = {cert_fingerprint(c) for c in merged}
        for c in split_certs(extra_pem):
            fp = cert_fingerprint(c)
            if fp not in seen:
                merged.append(c)
                seen.add(fp)
        return b"".join(merged)

    # ---------------- schedule / status ----------------

    def rotated_at(self, kind, kid, file_path):
        recorded = parse_iso(self.state["rotated_at"].get(kind))
        if recorded:
            return recorded
        m = re.search(r"(\d{4})(\d{2})(\d{2})(?:-\d+)?$", kid or "")
        try:
            if m:
                return dt.datetime(int(m.group(1)), int(m.group(2)), int(m.group(3)), tzinfo=dt.timezone.utc)
            m = re.search(r"(\d{4})-(\d{2})$", kid or "")
            if m:
                return dt.datetime(int(m.group(1)), int(m.group(2)), 1, tzinfo=dt.timezone.utc)
        except ValueError:
            pass
        try:
            return dt.datetime.fromtimestamp(os.stat(file_path).st_mtime, dt.timezone.utc).replace(microsecond=0)
        except (OSError, TypeError):
            return self.hooks.now()

    def pending_of(self, kind):
        for pid, p in self.state["pending"].items():
            if p.get("kind") == kind and p.get("phase") == "REQUESTED":
                return pid, p
        return None, None

    def credentials(self, ctx):
        """Per-credential view (status/hq.json `credentials`)."""
        now = self.hooks.now()
        creds = []
        env, files = ctx["env"], ctx["files"]

        def entry(name, key_id, not_after, next_due, extra_state=None):
            days_left = days_until(not_after, now) if not_after else None
            state = "OK"
            if name in KINDS:
                pid, _ = self.pending_of(name)
                if pid:
                    state = "ROTATING"
                elif self.state["failures"].get(name):
                    state = "FAILED"
                elif days_left is not None and days_left <= DUE_DAYS_LEFT:
                    state = "DUE"
            elif days_left is not None and days_left <= DUE_DAYS_LEFT:
                state = "DUE"
            last = self.state["last_rotation"].get(name)
            c = {"name": name, "key_id": key_id, "not_after": iso(not_after), "days_left": days_left,
                 "next_rotation_due": iso(next_due), "state": extra_state or state,
                 "last_rotation": {"at": last.get("at"), "result": last.get("result"), "key_id": last.get("key_id")} if last else None}
            creds.append(c)
            return c

        if files.get("cert"):
            try:
                info = self.cert_info(self.read_file(files["cert"]))
                entry("client-cert", info["fingerprint"], info["not_after"], info["not_after"] - dt.timedelta(days=CLIENT_CERT_LEAD_DAYS))
            except (OSError, AgentError, KeyError, ValueError):
                entry("client-cert", None, None, None, "FAILED")
        for kind, env_key, fkey in (("hmac", ENV_SERVICE_KID, "hmac"), ("staff-key", ENV_STAFF_KID, "staff")):
            kid = env.get(env_key)
            if not kid:
                continue
            last = self.rotated_at(kind, kid, files.get(fkey))
            due = last + dt.timedelta(days=PERIOD_DAYS[kind])
            # No intrinsic expiry: not_after is the policy expiry (period + 90
            # days), so "due" is days_left <= 90 for every credential.
            entry(kind, kid, due + dt.timedelta(days=DUE_DAYS_LEFT), due)
        if files.get("ca"):
            try:
                for c in split_certs(self.read_file(files["ca"])):
                    info = self.cert_info(c)
                    name = "root-ca" if info["subject"] == info["issuer"] else "intermediate-ca"
                    entry(name, info["fingerprint"], info["not_after"], None)
            except (OSError, AgentError, KeyError, ValueError):
                pass
        return creds

    def alerts(self, ctx, creds):
        out = []
        for c in creds:
            if c["state"] == "FAILED":
                fail = self.state["failures"].get(c["name"]) or {}
                out.append({"code": "CFMEET_BRIDGE_CREDENTIAL_ROTATION_FAILED", "credential": c["name"], "key_id": c["key_id"], "reason": fail.get("reason")})
            if c["days_left"] is not None and band_for(c["days_left"]) is not None:
                out.append({"code": "CFMEET_BRIDGE_CREDENTIAL_EXPIRING", "credential": c["name"], "key_id": c["key_id"],
                            "band": band_for(c["days_left"]), "days_left": c["days_left"]})
        for kind in ("server-pin", "ca-bundle"):
            last = self.state["last_rotation"].get(kind)
            if last and last.get("result") == "FAILED":
                out.append({"code": "CFMEET_BRIDGE_CREDENTIAL_ROTATION_FAILED", "credential": kind, "reason": last.get("reason")})
        for code, at in sorted(self.state["sticky_alerts"].items()):
            out.append({"code": code, "since": at})
        if not ctx["active"]:
            out.append({"code": "CFMEET_BRIDGE_AGENT_INACTIVE", "reason": ctx["inactive_reason"]})
        if not os.path.isfile(self.paths.backup_key):
            out.append({"code": "CFMEET_BRIDGE_BACKUP_KEY_MISSING"})
        return out

    def status_doc(self, ctx):
        creds = self.credentials(ctx)
        last = None
        for kind, r in self.state["last_rotation"].items():
            if not last or (r.get("at") or "") > (last.get("at") or ""):
                last = dict(r, kind=kind)
        return {"v": PROTOCOL_VERSION, "side": "hq", "agent": AGENT, "checked_at": iso(self.hooks.now()),
                "active": ctx["active"], "credentials": creds, "last_rotation": last or {},
                "alerts": self.alerts(ctx, creds)}

    def write_status(self, doc):
        if self.dry_run:
            return
        self.ensure_dir(self.paths.status_dir, 0o755)
        self.atomic_write(os.path.join(self.paths.status_dir, "hq.json"), json.dumps(doc, indent=1, sort_keys=True).encode("utf-8"), (0, 0, 0o644))

    def due_kinds(self, ctx):
        due = []
        now = self.hooks.now()
        for c in self.credentials(ctx):
            if c["name"] not in KINDS or c["state"] == "ROTATING":
                continue
            if c["days_left"] is None or c["days_left"] > DUE_DAYS_LEFT:
                continue
            fail = parse_iso((self.state["failures"].get(c["name"]) or {}).get("at"))
            if fail and now - fail < dt.timedelta(days=FAILURE_BACKOFF_DAYS):
                continue
            due.append(c["name"])
        return due

    # ---------------- messages ----------------

    def send(self, mtype, mid, **fields):
        msg = {"v": PROTOCOL_VERSION, "id": mid, "type": mtype, "created_at": iso(self.hooks.now()), "from": "hq"}
        msg.update(fields)
        if self.dry_run:
            return msg
        base = os.path.join(self.paths.outbox, mid + "." + mtype)
        path, n = base + ".json", 2
        while os.path.exists(path):
            path, n = base + "-" + str(n) + ".json", n + 1
        self.atomic_write(path, json.dumps(msg, sort_keys=True).encode("utf-8"), (0, 0, 0o600))
        self.audit("message.sent", id=mid, type=mtype)
        return msg

    def inbox_messages(self):
        try:
            names = sorted(n for n in os.listdir(self.paths.inbox) if n.endswith(".json") and not n.startswith("."))
        except FileNotFoundError:
            return []
        msgs = []
        for name in names:
            path = os.path.join(self.paths.inbox, name)
            if not os.path.isfile(path):
                continue
            msg, problem = None, None
            try:
                if os.path.getsize(path) > MAX_MESSAGE_BYTES:
                    problem = "MESSAGE_TOO_LARGE"
                else:
                    with open(path, "rb") as f:
                        msg = json.loads(f.read().decode("utf-8"))
            except FileNotFoundError:
                continue  # the sender may withdraw an expired message
            except (OSError, ValueError):
                problem = "MESSAGE_NOT_JSON"
            if not problem:
                if not isinstance(msg, dict) or msg.get("v") != PROTOCOL_VERSION:
                    problem = "MESSAGE_VERSION_UNSUPPORTED"
                elif msg.get("from") != "cfmeet":
                    problem = "MESSAGE_SENDER_INVALID"
                elif not isinstance(msg.get("id"), str) or not UUID_RE.match(msg["id"]):
                    problem = "MESSAGE_ID_INVALID"
                elif not isinstance(msg.get("type"), str) or not TYPE_RE.match(msg["type"]):
                    problem = "MESSAGE_TYPE_INVALID"
            msgs.append((name, path, msg if not problem else None, problem))
        msgs.sort(key=lambda m: ((m[2] or {}).get("type") != "verify.request",
                                 (m[2] or {}).get("created_at") or "", m[0]))
        return msgs

    def move_message(self, name, path, where):
        if self.dry_run:
            return
        d = os.path.join(self.paths.inbox, where)
        self.ensure_dir(d, 0o700)
        target, n = os.path.join(d, name), 2
        while os.path.exists(target):
            target, n = os.path.join(d, name[:-5] + "-" + str(n) + ".json"), n + 1
        try:
            os.replace(path, target)
        except FileNotFoundError:
            if os.path.exists(path):
                raise

    # ---------------- runtime verification ----------------

    def verify_runtime(self, recreate):
        if recreate:
            ok, code = self.hooks.recreate()
            self.audit("runtime.recreate", outcome="OK" if ok else "FAILED", reason=None if ok else code)
            if not ok:
                return False, code
        ok, code = self.hooks.ready()
        if not ok:
            self.audit("runtime.ready", outcome="FAILED", reason=code)
            return False, code
        ok, code = self.hooks.probe()
        self.audit("runtime.probe", outcome="OK" if ok else "FAILED", reason=None if ok else code)
        if ok:
            self.state["sticky_alerts"].pop("CFMEET_BRIDGE_ROLLBACK_VERIFY_FAILED", None)
        return ok, code

    def swap_and_verify(self, flow_id, writes, env_updates):
        """writes: [(path, bytes, default_meta)]. Returns (ok, reason)."""
        swap = Swap(self)
        try:
            for path, data, meta in writes:
                swap.write(path, data, meta)
            if env_updates:
                text = self.read_env()
                new_text = env_set(text, env_updates)
                if new_text != text:
                    swap.write(self.paths.env_file, new_text.encode("utf-8"), (0, 0, 0o600))
        except (OSError, AgentError) as e:
            swap.rollback()
            reason = e.code if isinstance(e, AgentError) else "SWAP_IO_FAILED"
            self.audit("swap.failed", id=flow_id, reason=reason)
            if swap.changes:
                self.finish_swap_rollback(flow_id)
            return False, reason
        self.audit("swap.applied", id=flow_id, count=len(swap.changes))
        ok, code = self.verify_runtime(recreate=True)
        if ok:
            swap.finish()
            return True, None
        swap.rollback()
        self.audit("swap.rolled_back", id=flow_id, reason=code)
        self.finish_swap_rollback(flow_id)
        return False, code

    def finish_swap_rollback(self, flow_id=None):
        ok, code = self.verify_runtime(recreate=True)
        if ok:
            Swap(self).finish()
        else:
            self.state["sticky_alerts"]["CFMEET_BRIDGE_ROLLBACK_VERIFY_FAILED"] = iso(self.hooks.now())
            self.save_state()
            self.audit("rollback.verify_failed", id=flow_id, reason=code)
        return ok

    # ---------------- HQ-initiated flows ----------------

    def pending_path(self, pid, name):
        return os.path.join(self.paths.pending_dir, pid, name)

    def next_kid(self, kind, current):
        prefix = "hq-cfmeet-hmac-" if kind == "hmac" else "hq-cfmeet-staff-"
        base = prefix + self.hooks.now().strftime("%Y%m%d")
        used = set(self.state["used_kids"][kind]) | {current}
        for p in self.state["pending"].values():
            if p.get("new_key_id"):
                used.add(p["new_key_id"])
        kid, n = base, 2
        while kid in used:
            kid, n = base + "-" + str(n), n + 1
        return kid

    def initiate(self, kind, ctx, trigger):
        if not ctx["active"]:
            raise AgentError(ctx["inactive_reason"] or "INACTIVE")
        pid, _ = self.pending_of(kind)
        if pid:
            raise AgentError("ROTATION_ALREADY_IN_PROGRESS")
        fid = self.hooks.new_id()
        env, files = ctx["env"], ctx["files"]
        now = self.hooks.now()
        if self.dry_run:
            self.emit({"plan": "initiate", "kind": kind, "trigger": trigger})
            return fid
        pdir = os.path.join(self.paths.pending_dir, fid)
        os.makedirs(pdir, mode=0o700, exist_ok=True)
        rec = {"kind": kind, "phase": "REQUESTED", "created_at": iso(now), "trigger": trigger}
        if kind == "client-cert":
            old = self.cert_info(self.read_file(files["cert"]))
            uri = env.get(ENV_CLIENT_URI, "")
            if not re.match(r"^(?:spiffe|cf)://[a-z0-9.-]{1,63}(?:/[A-Za-z0-9._-]{1,63}){1,6}$", uri):
                raise AgentError("CFMEET_BRIDGE_CLIENT_URI_INVALID")
            key_pem = self.hooks.openssl(["genpkey", "-algorithm", "EC", "-pkeyopt", "ec_paramgen_curve:P-256", "-pkeyopt", "ec_param_enc:named_curve"])
            key_path = os.path.join(pdir, "bridge-client.key")
            self.atomic_write(key_path, key_pem, (0, 0, 0o600))
            csr = self.hooks.openssl(["req", "-new", "-sha256", "-key", key_path, "-subj", "/CN=" + SUBJECT_CN,
                                      "-addext", "subjectAltName=URI:" + uri, "-addext", "extendedKeyUsage=clientAuth"])
            rec["old"] = {"kind": kind, "key_id": old["fingerprint"]}
            self.state["pending"][fid] = rec
            self.save_state()
            self.send("client-cert.request", fid, csr_pem=csr.decode("ascii"))
        elif kind == "hmac":
            kid = self.next_kid("hmac", env.get(ENV_SERVICE_KID))
            key = b64url_key()
            self.atomic_write(os.path.join(pdir, "hmac"), key, (0, 0, 0o600))
            rec.update(new_key_id=kid, old={"kind": kind, "key_id": env.get(ENV_SERVICE_KID)})
            self.state["pending"][fid] = rec
            self.save_state()
            self.ensure_dir(self.paths.spool_secrets, 0o700)
            self.atomic_write(os.path.join(self.paths.spool_secrets, fid + ".hmac"), key, (0, 0, 0o400))
            self.send("hmac.request", fid, kid=kid)
        elif kind == "staff-key":
            kid = self.next_kid("staff-key", env.get(ENV_STAFF_KID))
            key_pem = self.hooks.openssl(["genpkey", "-algorithm", "ED25519"])
            self.atomic_write(os.path.join(pdir, "staff.pem"), key_pem, (0, 0, 0o600))
            der = self.hooks.openssl(["pkey", "-pubout", "-outform", "DER"], key_pem)
            rec.update(new_key_id=kid, old={"kind": kind, "key_id": env.get(ENV_STAFF_KID)})
            self.state["pending"][fid] = rec
            self.save_state()
            self.send("staff-key.request", fid, kid=kid, public_key_hex=der[-32:].hex())
        else:
            raise AgentError("KIND_INVALID")
        self.audit("rotation.initiated", id=fid, kind=kind, key_id=rec.get("new_key_id"), old_key_id=rec["old"]["key_id"], detail=trigger)
        return fid

    def prepare_client_cert(self, fid, msg, ctx):
        env, files = ctx["env"], ctx["files"]
        key_pem = self.read_file(self.pending_path(fid, "bridge-client.key"))
        certs = split_certs(msg.get("cert_pem") or "")
        if len(certs) != 1:
            raise AgentError("CLIENT_CERT_INVALID")
        cert = certs[0]
        chain = split_certs(msg.get("chain_pem") or "")
        bundle_pem = msg.get("ca_bundle_pem") or ""
        bundle = self.check_ca_bundle(bundle_pem)
        info = self.cert_info(cert)
        now = self.hooks.now()
        if not (info["not_before"] <= now < info["not_after"]):
            raise AgentError("CLIENT_CERT_NOT_CURRENTLY_VALID")
        if info["uris"] != [env.get(ENV_CLIENT_URI)]:
            raise AgentError("CLIENT_CERT_URI_MISMATCH")
        if not info["client_auth"]:
            raise AgentError("CLIENT_CERT_NOT_CLIENT_AUTH")
        if info["fingerprint"] != str(msg.get("fingerprint_sha256", "")).replace(":", "").lower():
            raise AgentError("CLIENT_CERT_FINGERPRINT_MISMATCH")
        if info["fingerprint"] in pin_list(env.get(ENV_REVOKED)):
            raise AgentError("CLIENT_CERT_REVOKED")
        if self.pubkey_of_cert(cert) != self.pubkey_of_key(key_pem):
            raise AgentError("CLIENT_KEY_CERT_MISMATCH")
        self.verify_chain(cert, chain, bundle)
        current_ca = self.read_file(files["ca"]) if os.path.exists(files["ca"]) else b""
        merged = self.merge_bundle(current_ca, b"".join(bundle))
        sec = (0, SECRET_GID, 0o440)
        writes = [
            (files["key"], key_pem, sec),
            (files["cert"], cert + b"".join(chain), sec),
            (files["ca"], merged, sec),
        ]
        return writes, {}, info["fingerprint"]

    def verify_chain(self, cert, chain, bundle):
        os.makedirs(self.paths.tmp_dir, mode=0o700, exist_ok=True)
        d = tempfile.mkdtemp(dir=self.paths.tmp_dir)
        try:
            j = os.path.join
            for name, data in (("cert.pem", cert), ("ca.pem", b"".join(bundle)), ("chain.pem", b"".join(chain))):
                with open(j(d, name), "wb") as f:
                    f.write(data)
            args = ["verify", "-CAfile", j(d, "ca.pem"), "-purpose", "sslclient"]
            if chain:
                args += ["-untrusted", j(d, "chain.pem")]
            try:
                self.hooks.openssl(args + [j(d, "cert.pem")])
            except AgentError:
                raise AgentError("CLIENT_CERT_CHAIN_UNTRUSTED")
        finally:
            shutil.rmtree(d, ignore_errors=True)

    def prepare_hmac(self, fid, msg, ctx, rec):
        key = self.read_file(self.pending_path(fid, "hmac"))
        if msg.get("kid") != rec.get("new_key_id"):
            raise AgentError("HMAC_KID_MISMATCH")
        digest = str(msg.get("sha256", "")).lower()
        raw = base64.urlsafe_b64decode(key + b"=" * (-len(key) % 4))
        if digest not in (hashlib.sha256(key).hexdigest(), hashlib.sha256(raw).hexdigest()):
            raise AgentError("HMAC_DIGEST_MISMATCH")
        return [(ctx["files"]["hmac"], key, (0, SECRET_GID, 0o440))], {ENV_SERVICE_KID: rec["new_key_id"]}, rec["new_key_id"]

    def prepare_staff(self, fid, msg, ctx, rec):
        key_pem = self.read_file(self.pending_path(fid, "staff.pem"))
        if msg.get("kid") != rec.get("new_key_id"):
            raise AgentError("STAFF_KID_MISMATCH")
        return [(ctx["files"]["staff"], key_pem, (0, SECRET_GID, 0o440))], {ENV_STAFF_KID: rec["new_key_id"]}, rec["new_key_id"]

    def complete_hq_flow(self, msg, ctx):
        fid, mtype = msg["id"], msg["type"]
        kind = mtype.split(".")[0]
        rec = self.state["pending"].get(fid)
        if not rec or rec.get("kind") != kind or rec.get("phase") != "REQUESTED":
            return "rejected", "UNEXPECTED_RESPONSE"
        if mtype.endswith(".failed"):
            self.finish_failed(fid, rec, "CFMEET_" + reason_code(msg.get("reason"), "REFUSED"), send_abort=False)
            return "processed", "CFMEET_REFUSED"
        if not ctx["active"]:
            return None, ctx["inactive_reason"]  # leave in the inbox until active
        try:
            if kind == "client-cert":
                writes, env_updates, new_id = self.prepare_client_cert(fid, msg, ctx)
            elif kind == "hmac":
                writes, env_updates, new_id = self.prepare_hmac(fid, msg, ctx, rec)
            else:
                writes, env_updates, new_id = self.prepare_staff(fid, msg, ctx, rec)
        except (AgentError, OSError, KeyError, ValueError) as e:
            reason = e.code if isinstance(e, AgentError) else "RESPONSE_INVALID"
            self.finish_failed(fid, rec, reason, send_abort=True)
            return "processed", reason
        rec["new_key_id"] = new_id
        ok, reason = self.swap_and_verify(fid, writes, env_updates)
        if not ok:
            self.finish_failed(fid, rec, reason, send_abort=True)
            return "processed", reason
        now = iso(self.hooks.now())
        rec.update(phase="COMMITTED", committed_at=now)
        self.state["rotated_at"][kind] = now
        if kind in self.state["used_kids"]:
            for k in (rec["old"]["key_id"], new_id):
                if k and k not in self.state["used_kids"][kind]:
                    self.state["used_kids"][kind].append(k)
        self.state["failures"].pop(kind, None)
        self.state["last_rotation"][kind] = {"id": fid, "at": now, "result": "COMMITTED", "key_id": new_id}
        self.save_state()
        self.send("rotation.commit", fid, ref_type=kind, old=rec["old"], new={"kind": kind, "key_id": new_id})
        self.audit("rotation.committed", id=fid, kind=kind, key_id=new_id, old_key_id=rec["old"]["key_id"])
        return "processed", "COMMITTED"

    def finish_failed(self, fid, rec, reason, send_abort):
        kind = rec["kind"]
        now = iso(self.hooks.now())
        rec.update(phase="ABORTED", aborted_at=now, reason=reason)
        self.state["failures"][kind] = {"at": now, "reason": reason, "id": fid}
        self.state["last_rotation"][kind] = {"id": fid, "at": now, "result": "ABORTED", "key_id": rec.get("new_key_id"), "reason": reason}
        if rec.get("new_key_id") and kind in self.state["used_kids"] and rec["new_key_id"] not in self.state["used_kids"][kind]:
            self.state["used_kids"][kind].append(rec["new_key_id"])
        self.discard_pending_material(fid)
        self.save_state()
        if send_abort:
            self.send("rotation.abort", fid, ref_type=kind, reason=reason, new={"kind": kind, "key_id": rec.get("new_key_id")})
        self.audit("rotation.aborted", id=fid, kind=kind, reason=reason)

    def discard_pending_material(self, fid):
        if self.dry_run:
            return
        shutil.rmtree(os.path.join(self.paths.pending_dir, fid), ignore_errors=True)
        try:
            os.unlink(os.path.join(self.paths.spool_secrets, fid + ".hmac"))
        except OSError:
            pass

    def flow_closed(self, msg, ctx):
        fid, mtype = msg["id"], msg["type"]
        rec = self.state["pending"].get(fid)
        if not rec:
            return "processed", "UNKNOWN_FLOW"
        if mtype == "rotation.retired":
            if rec.get("phase") != "COMMITTED":
                return "rejected", "RETIRED_WITHOUT_COMMIT"
            # The old principal is revoked: its private .prev copy is useless.
            fkey = KIND_PRIVATE_FILE[rec["kind"]]
            if ctx["files"].get(fkey) and not self.dry_run:
                try:
                    os.unlink(ctx["files"][fkey] + ".prev")
                except OSError:
                    pass
            self.state["last_rotation"].setdefault(rec["kind"], {})["retired_at"] = iso(self.hooks.now())
        self.discard_pending_material(fid)
        del self.state["pending"][fid]
        self.save_state()
        self.audit("rotation.closed", id=fid, kind=rec["kind"], outcome=mtype)
        return "processed", mtype.upper()

    def check_timeouts(self):
        now = self.hooks.now()
        for fid, rec in list(self.state["pending"].items()):
            if rec.get("phase") == "REQUESTED":
                created = parse_iso(rec.get("created_at")) or now
                if now - created > dt.timedelta(days=RESPONSE_TIMEOUT_DAYS):
                    self.finish_failed(fid, rec, "RESPONSE_TIMEOUT", send_abort=True)
            else:
                at = parse_iso(rec.get("committed_at") or rec.get("aborted_at")) or now
                if now - at > dt.timedelta(days=RESPONSE_TIMEOUT_DAYS):
                    self.discard_pending_material(fid)
                    del self.state["pending"][fid]
                    self.audit("rotation.ack_timeout", id=fid, kind=rec.get("kind"))
                    self.save_state()

    # ---------------- CF Meet-initiated flows ----------------

    def record_cf(self, kind, fid, result, reason=None, key_id=None):
        now = iso(self.hooks.now())
        self.state["cf_flows"][fid] = {"kind": kind, "at": now, "result": result, "reason": reason}
        self.state["last_rotation"][kind] = {"id": fid, "at": now, "result": result, "reason": reason, "key_id": key_id}
        self.save_state()

    def server_pin_add(self, msg, ctx):
        fid = msg["id"]
        env, files = ctx["env"], ctx["files"]
        fp = str(msg.get("fingerprint_sha256", "")).replace(":", "").lower()
        try:
            if not FP_RE.match(fp):
                raise AgentError("FINGERPRINT_INVALID")
            if fp in pin_list(env.get(ENV_REVOKED)):
                raise AgentError("FINGERPRINT_REVOKED")
            writes = []
            if msg.get("ca_bundle_pem"):
                new_bundle = self.check_ca_bundle(msg["ca_bundle_pem"])
                current = self.read_file(files["ca"])
                merged = self.merge_bundle(current, b"".join(new_bundle))
                if merged != current:
                    writes.append((files["ca"], merged, (0, SECRET_GID, 0o440)))
            pins = pin_list(env.get(ENV_PINS))
            updates = {}
            # Without pins HQ relies on the CA chain alone and does not start
            # pinning mid-rotation (a single new pin would break the current server).
            if pins and fp not in pins:
                updates[ENV_PINS] = ",".join(pins + [fp])
        except (AgentError, OSError) as e:
            reason = e.code if isinstance(e, AgentError) else "FILE_UNREADABLE"
            self.record_cf("server-pin", fid, "FAILED", reason, fp)
            self.send("server-pin.failed", fid, reason=reason)
            return "processed", reason
        if writes or updates:
            ok, reason = self.swap_and_verify(fid, writes, updates)
        else:
            ok, reason = True, None
        if ok:
            self.record_cf("server-pin", fid, "PIN_ADDED", key_id=fp)
            self.send("server-pin.added", fid)
            return "processed", "PIN_ADDED"
        self.record_cf("server-pin", fid, "FAILED", reason, fp)
        self.send("server-pin.failed", fid, reason=reason)
        return "processed", reason

    def server_pin_remove(self, msg, ctx):
        fid = msg["id"]
        env = ctx["env"]
        fp = str(msg.get("fingerprint_sha256", "")).replace(":", "").lower()
        pins = pin_list(env.get(ENV_PINS))
        if not FP_RE.match(fp):
            reason = "FINGERPRINT_INVALID"
        elif fp not in pins:
            self.record_cf("server-pin", fid, "PIN_REMOVED", key_id=fp)
            self.send("server-pin.removed", fid)
            return "processed", "PIN_NOT_PRESENT"
        elif len(pins) == 1:
            reason = "LAST_PIN_REFUSED"
        else:
            ok, reason = self.swap_and_verify(fid, [], {ENV_PINS: ",".join(p for p in pins if p != fp)})
            if ok:
                self.record_cf("server-pin", fid, "PIN_REMOVED", key_id=fp)
                self.send("server-pin.removed", fid)
                return "processed", "PIN_REMOVED"
        self.record_cf("server-pin", fid, "FAILED", reason, fp)
        self.send("server-pin.failed", fid, reason=reason)
        return "processed", reason

    def ca_bundle_add(self, msg, ctx):
        fid = msg["id"]
        files = ctx["files"]
        try:
            new_bundle = self.check_ca_bundle(msg.get("ca_bundle_pem") or "")
            current = self.read_file(files["ca"])
            merged = self.merge_bundle(current, b"".join(new_bundle))
        except (AgentError, OSError) as e:
            reason = e.code if isinstance(e, AgentError) else "FILE_UNREADABLE"
            self.record_cf("ca-bundle", fid, "FAILED", reason)
            self.send("ca-bundle.failed", fid, reason=reason)
            return "processed", reason
        ok, reason = (True, None) if merged == current else self.swap_and_verify(fid, [(files["ca"], merged, (0, SECRET_GID, 0o440))], {})
        if ok:
            self.record_cf("ca-bundle", fid, "CA_ADDED")
            self.send("ca-bundle.added", fid)
            return "processed", "CA_ADDED"
        self.record_cf("ca-bundle", fid, "FAILED", reason)
        self.send("ca-bundle.failed", fid, reason=reason)
        return "processed", reason

    def ca_bundle_remove(self, msg, ctx):
        fid = msg["id"]
        files = ctx["files"]
        try:
            current = self.read_file(files["ca"])
            certs = split_certs(current)
            if msg.get("fingerprint_sha256"):
                drop = {str(msg["fingerprint_sha256"]).replace(":", "").lower()}
                keep = [c for c in certs if cert_fingerprint(c) not in drop]
            elif msg.get("ca_bundle_pem"):
                wanted = {cert_fingerprint(c) for c in split_certs(msg["ca_bundle_pem"])}
                keep = [c for c in certs if cert_fingerprint(c) in wanted]
            else:
                raise AgentError("CA_REMOVE_TARGET_MISSING")
            if len(keep) == len(certs):
                self.record_cf("ca-bundle", fid, "CA_REMOVED")
                self.send("ca-bundle.removed", fid)
                return "processed", "CA_NOT_PRESENT"
            if not keep:
                raise AgentError("LAST_CA_REFUSED")
            self.check_ca_bundle(b"".join(keep))
        except (AgentError, OSError) as e:
            reason = e.code if isinstance(e, AgentError) else "FILE_UNREADABLE"
            self.record_cf("ca-bundle", fid, "FAILED", reason)
            self.send("ca-bundle.failed", fid, reason=reason)
            return "processed", reason
        ok, reason = self.swap_and_verify(fid, [(files["ca"], b"".join(keep), (0, SECRET_GID, 0o440))], {})
        if ok:
            self.record_cf("ca-bundle", fid, "CA_REMOVED")
            self.send("ca-bundle.removed", fid)
            return "processed", "CA_REMOVED"
        self.record_cf("ca-bundle", fid, "FAILED", reason)
        self.send("ca-bundle.failed", fid, reason=reason)
        return "processed", reason

    def verify_request(self, msg, ctx):
        ok, code = self.verify_runtime(recreate=False)
        if ok:
            self.send("verify.ok", msg["id"])
            return "processed", "VERIFY_OK"
        self.send("verify.failed", msg["id"], reason=code)
        return "processed", code

    def informational(self, msg, ctx):
        kind = "ca-bundle" if msg["id"] in self.state["cf_flows"] and self.state["cf_flows"][msg["id"]]["kind"] == "ca-bundle" else "server-pin"
        self.record_cf(kind, msg["id"], reason_code(msg["type"]))
        return "processed", reason_code(msg["type"])

    def handle(self, msg, ctx):
        mtype = msg["type"]
        if mtype in ("client-cert.issued", "hmac.enrolled", "staff-key.enrolled", "client-cert.failed", "hmac.failed", "staff-key.failed"):
            return self.complete_hq_flow(msg, ctx)
        if mtype in ("rotation.retired", "rotation.aborted"):
            return self.flow_closed(msg, ctx)
        if mtype == "server-cert.rolled-back":
            return self.informational(msg, ctx)
        cf = {"server-pin.add": self.server_pin_add, "server-pin.remove": self.server_pin_remove,
              "ca-bundle.add": self.ca_bundle_add, "ca-bundle.remove": self.ca_bundle_remove, "verify.request": self.verify_request}
        if mtype in cf:
            if not ctx["active"]:
                return None, ctx["inactive_reason"]
            return cf[mtype](msg, ctx)
        return "rejected", "UNKNOWN_MESSAGE_TYPE"

    def replay_reply(self, msg, outcome):
        # Repeat the saved receipt without probing again or repeating trust changes.
        kind, fid = msg["type"], msg["id"]
        replies = {"server-pin.add": ("server-pin.added", "server-pin.failed", ("PIN_ADDED",)),
                   "server-pin.remove": ("server-pin.removed", "server-pin.failed", ("PIN_REMOVED", "PIN_NOT_PRESENT")),
                   "verify.request": ("verify.ok", "verify.failed", ("VERIFY_OK",))}
        if kind in replies:
            success, failure, accepted = replies[kind]
            if outcome in accepted:
                self.send(success, fid)
            else:
                self.send(failure, fid, reason=outcome)

    def process_inbox(self):
        results = []
        for name, path, msg, problem in self.inbox_messages():
            if problem:
                self.audit("message.rejected", reason=problem, file=name)
                self.move_message(name, path, "rejected")
                results.append({"file": name, "outcome": "rejected", "reason": problem})
                continue
            key = msg["id"] + ":" + msg["type"]
            if key in self.state["handled"]:
                self.audit("message.duplicate", id=msg["id"], type=msg["type"])
                self.replay_reply(msg, self.state["handled"][key]["outcome"])
                self.move_message(name, path, "processed")
                results.append({"id": msg["id"], "type": msg["type"], "outcome": "duplicate"})
                continue
            if self.dry_run:
                self.emit({"plan": "handle", "id": msg["id"], "type": msg["type"]})
                continue
            ctx = self.inspect()  # fresh: an earlier message may have changed env/files
            self.audit("message.received", id=msg["id"], type=msg["type"])
            where, outcome = self.handle(msg, ctx)
            if where is None:
                results.append({"id": msg["id"], "type": msg["type"], "outcome": "deferred", "reason": outcome})
                continue
            if where == "processed":
                self.state["handled"][key] = {"at": iso(self.hooks.now()), "outcome": outcome}
            self.save_state()
            self.audit("message.handled", id=msg["id"], type=msg["type"], outcome=where, reason=outcome)
            self.move_message(name, path, where)
            results.append({"id": msg["id"], "type": msg["type"], "outcome": where, "reason": outcome})
        return results

    def prune(self):
        if self.dry_run:
            return
        now = self.hooks.now()
        cutoff = now - dt.timedelta(days=PROCESSED_RETENTION_DAYS)
        for sub in ("processed", "rejected"):
            d = os.path.join(self.paths.inbox, sub)
            try:
                for n in os.listdir(d):
                    p = os.path.join(d, n)
                    if os.path.isfile(p) and dt.datetime.fromtimestamp(os.stat(p).st_mtime, dt.timezone.utc) < cutoff:
                        os.unlink(p)
            except FileNotFoundError:
                pass
        for k, v in list(self.state["handled"].items()):
            at = parse_iso(v.get("at"))
            if at and at < cutoff:
                del self.state["handled"][k]

    # ---------------- backup / restore ----------------

    def backup_keys(self):
        try:
            with open(self.paths.backup_key, "rb") as f:
                key = f.read().strip()
        except FileNotFoundError:
            raise AgentError("BACKUP_KEY_MISSING")
        if len(key) < 32:
            raise AgentError("BACKUP_KEY_TOO_SHORT")
        mac_key = hashlib.pbkdf2_hmac("sha256", key, b"hq-cfmeet-bcr-backup-mac-v1", 200000)
        return mac_key

    def backup(self):
        mac_key = self.backup_keys()
        ctx = self.inspect()
        buf = io.BytesIO()
        with tarfile.open(fileobj=buf, mode="w:gz") as tar:
            def add(arcname, data):
                info = tarfile.TarInfo(arcname)
                info.size = len(data)
                info.mtime = int(time.time())
                info.mode = 0o600
                tar.addfile(info, io.BytesIO(data))

            def add_tree(root, prefix, skip=()):
                for dirpath, dirnames, filenames in os.walk(root):
                    dirnames[:] = [d for d in dirnames if os.path.join(dirpath, d) not in skip]
                    for fn in sorted(filenames):
                        if fn.startswith(".") and fn.endswith(".tmp"):
                            continue
                        full = os.path.join(dirpath, fn)
                        rel = os.path.relpath(full, root).replace(os.sep, "/")
                        add(prefix + rel, self.read_file(full))

            if os.path.isfile(self.paths.state_file):
                add("state/state.json", self.read_file(self.paths.state_file))
            if os.path.isdir(self.paths.pending_dir):
                add_tree(self.paths.pending_dir, "state/pending/")
            if os.path.isdir(self.paths.rotation_root):
                add_tree(self.paths.rotation_root, "spool/")
            for which, path in ctx["files"].items():
                for p in (path, path + ".prev"):
                    if os.path.isfile(p):
                        add("secrets/" + os.path.basename(p), self.read_file(p))
            if ctx["env"]:
                add("env/bridge-values.json", json.dumps({k: ctx["env"][k] for k in BRIDGE_ENV_KEYS if k in ctx["env"]}).encode("utf-8"))
        plain = buf.getvalue()
        cipher = self.hooks.openssl(["enc", "-aes-256-cbc", "-pbkdf2", "-iter", "600000", "-md", "sha256", "-salt", "-pass", "file:" + self.paths.backup_key], plain)
        header = b"HQBCR1\n"
        tag = hmac.new(mac_key, header + cipher, hashlib.sha256).digest()
        os.makedirs(self.paths.backup_dir, mode=0o700, exist_ok=True)
        name = "hq-cfmeet-bridge-credentials-" + self.hooks.now().strftime("%Y%m%dT%H%M%SZ") + ".bak"
        path = os.path.join(self.paths.backup_dir, name)
        self.atomic_write(path, header + tag + cipher, (0, 0, 0o600))
        self.state["last_backup_at"] = iso(self.hooks.now())
        cutoff = self.hooks.now() - dt.timedelta(days=BACKUP_RETENTION_DAYS)
        for n in os.listdir(self.paths.backup_dir):
            p = os.path.join(self.paths.backup_dir, n)
            if n.endswith(".bak") and p != path and dt.datetime.fromtimestamp(os.stat(p).st_mtime, dt.timezone.utc) < cutoff:
                os.unlink(p)
        self.audit("backup.written", file=name)
        return path

    RESTORE_NAME = re.compile(r"^(state/state\.json|state/pending/[0-9a-f-]{36}/[A-Za-z0-9._-]{1,64}|spool/[A-Za-z0-9._/-]{1,200}|secrets/[A-Za-z0-9._-]{1,64}|env/bridge-values\.json)$")

    def restore(self, path):
        mac_key = self.backup_keys()
        data = self.read_file(path)
        header = b"HQBCR1\n"
        if not data.startswith(header) or len(data) < len(header) + 32:
            raise AgentError("BACKUP_FORMAT_INVALID")
        tag, cipher = data[len(header):len(header) + 32], data[len(header) + 32:]
        if not hmac.compare_digest(tag, hmac.new(mac_key, header + cipher, hashlib.sha256).digest()):
            raise AgentError("BACKUP_TAMPERED_OR_WRONG_KEY")
        plain = self.hooks.openssl(["enc", "-d", "-aes-256-cbc", "-pbkdf2", "-iter", "600000", "-md", "sha256", "-pass", "file:" + self.paths.backup_key], cipher)
        restored = 0
        with tarfile.open(fileobj=io.BytesIO(plain), mode="r:gz") as tar:
            members = tar.getmembers()
            for m in members:
                if not m.isfile() or ".." in m.name.split("/") or not self.RESTORE_NAME.match(m.name):
                    raise AgentError("BACKUP_MEMBER_REFUSED")
            for m in members:
                content = tar.extractfile(m).read()
                name = m.name
                if name == "state/state.json":
                    self.atomic_write(self.paths.state_file, content, (0, 0, 0o600))
                elif name.startswith("state/pending/"):
                    target = os.path.join(self.paths.pending_dir, *name[len("state/pending/"):].split("/"))
                    os.makedirs(os.path.dirname(target), mode=0o700, exist_ok=True)
                    self.atomic_write(target, content, (0, 0, 0o600))
                elif name.startswith("spool/"):
                    rel = name[len("spool/"):].split("/")
                    target = os.path.join(self.paths.rotation_root, *rel)
                    os.makedirs(os.path.dirname(target), mode=0o700, exist_ok=True)
                    mode = 0o644 if rel[0] == "status" else 0o400 if rel[0] == "secrets" else 0o600
                    self.atomic_write(target, content, (0, 0, mode))
                elif name.startswith("secrets/"):
                    target = os.path.join(self.paths.secrets_dir, name[len("secrets/"):])
                    self.atomic_write(target, content, self.file_meta(target, (0, SECRET_GID, 0o440)))
                elif name == "env/bridge-values.json":
                    values = json.loads(content.decode("utf-8"))
                    values = {k: v for k, v in values.items() if k in BRIDGE_ENV_KEYS and isinstance(v, str)}
                    text = self.read_env()
                    new_text = env_set(text, values)
                    if new_text != text:
                        self.atomic_write(self.paths.env_file, new_text.encode("utf-8"), self.file_meta(self.paths.env_file, (0, 0, 0o600)))
                restored += 1
        self.audit("backup.restored", file=os.path.basename(path), count=restored)
        self.load_state()
        return restored

    # ---------------- commands ----------------

    def cmd_run(self, dry_run=False):
        self.dry_run = dry_run
        self.run_id = self.hooks.new_id()
        if not dry_run:
            self.lock()
        try:
            self.load_state()
            if not dry_run:
                self.ensure_spool()
                if self.state.get("runtime_swap"):
                    Swap(self).rollback()
                    if not self.finish_swap_rollback():
                        self.write_status(self.status_doc(self.inspect()))
                        raise AgentError("CFMEET_BRIDGE_ROLLBACK_VERIFY_FAILED")
                    self.audit("swap.recovered")
            ctx = self.inspect()
            self.audit("run.start", detail=ctx["inactive_reason"] or "ACTIVE")
            handled = self.process_inbox()
            if not dry_run:
                self.check_timeouts()
            initiated = []
            ctx = self.inspect()
            if ctx["active"]:
                for kind in self.due_kinds(ctx):
                    try:
                        fid = self.initiate(kind, ctx, "SCHEDULE")
                        initiated.append({"kind": kind, "id": fid})
                    except (AgentError, OSError) as e:
                        reason = e.code if isinstance(e, AgentError) else "IO_FAILED"
                        if not dry_run:
                            self.state["failures"][kind] = {"at": iso(self.hooks.now()), "reason": reason}
                        self.audit("rotation.initiate_failed", kind=kind, reason=reason)
            self.prune()
            doc = self.status_doc(self.inspect())
            self.write_status(doc)
            if not dry_run:
                self.save_state()
                last = parse_iso(self.state.get("last_backup_at"))
                if os.path.isfile(self.paths.backup_key) and (not last or self.hooks.now() - last > dt.timedelta(hours=BACKUP_INTERVAL_HOURS)):
                    try:
                        self.backup()
                        self.save_state()
                    except (AgentError, OSError) as e:
                        self.audit("backup.failed", reason=e.code if isinstance(e, AgentError) else "IO_FAILED")
            self.audit("run.end", count=len(handled))
            self.emit({"result": "OK", "dry_run": dry_run, "active": ctx["active"], "inactive_reason": ctx["inactive_reason"],
                       "messages": handled, "initiated": initiated,
                       "credentials": [{"name": c["name"], "key_id": c["key_id"], "days_left": c["days_left"], "state": c["state"]} for c in doc["credentials"]],
                       "alerts": [a["code"] for a in doc["alerts"]]})
            return 0
        finally:
            self.unlock()

    def cmd_status(self):
        self.dry_run = True
        self.load_state()
        self.emit(self.status_doc(self.inspect()))
        return 0

    def cmd_rotate_now(self, kind):
        self.run_id = self.hooks.new_id()
        self.lock()
        try:
            self.load_state()
            self.ensure_spool()
            ctx = self.inspect()
            fid = self.initiate(kind, ctx, "OPERATOR")
            self.write_status(self.status_doc(self.inspect()))
            self.save_state()
            self.emit({"result": "OK", "initiated": {"kind": kind, "id": fid}})
            return 0
        finally:
            self.unlock()

    def cmd_probe(self):
        self.run_id = self.hooks.new_id()
        self.lock()
        try:
            self.load_state()
            ok, code = self.verify_runtime(recreate=False)
            self.save_state()
            self.emit({"result": "PASS" if ok else "FAIL", "reason": None if ok else code})
            return 0 if ok else 1
        finally:
            self.unlock()

    def cmd_backup(self):
        self.run_id = self.hooks.new_id()
        self.lock()
        try:
            self.load_state()
            path = self.backup()
            self.save_state()
            self.emit({"result": "OK", "backup": path})
            return 0
        finally:
            self.unlock()

    def cmd_restore(self, path, recreate):
        self.run_id = self.hooks.new_id()
        self.lock()
        try:
            self.load_state()
            n = self.restore(path)
            out = {"result": "OK", "restored_files": n}
            if recreate:
                ok, code = self.verify_runtime(recreate=True)
                out.update(result="OK" if ok else "VERIFY_FAILED", reason=None if ok else code)
                self.save_state()
                self.emit(out)
                return 0 if ok else 1
            self.emit(out)
            return 0
        finally:
            self.unlock()


class Swap:
    """Atomic file swaps with .prev copies (same owner and mode) and rollback."""

    def __init__(self, agent):
        self.agent = agent
        self.changes = agent.state.get("runtime_swap", [])

    def finish(self):
        if self.agent.state.pop("runtime_swap", None):
            self.agent.save_state()

    def write(self, path, data, default_meta):
        a = self.agent
        if any(p == path for p, _ in self.changes):
            meta = a.file_meta(path, default_meta)
            a.atomic_write(path, data, meta)
            return
        existed = os.path.exists(path)
        meta = a.file_meta(path, default_meta)
        if existed:
            a.atomic_write(path + ".prev", a.read_file(path), meta)
        self.changes.append((path, existed))
        a.state["runtime_swap"] = self.changes
        a.save_state()
        a.atomic_write(path, data, meta)

    def rollback(self):
        a = self.agent
        for path, existed in reversed(self.changes):
            direct_secret = os.path.dirname(os.path.normpath(path)) == a.paths.secrets_dir and not path.endswith(".prev")
            if path != a.paths.env_file and not direct_secret:
                raise AgentError("ROLLBACK_PATH_INVALID")
            if existed:
                prev = path + ".prev"
                a.atomic_write(path, a.read_file(prev), a.file_meta(prev, a.file_meta(path, (0, 0, 0o600))))
            else:
                try:
                    os.unlink(path)
                except FileNotFoundError:
                    pass


def main(argv=None, agent=None):
    parser = argparse.ArgumentParser(prog="hq_cfmeet_bridge_credentials.py", description="HQ side of the CF Meet Admin Bridge credential rotation protocol v1")
    sub = parser.add_subparsers(dest="command", required=True)
    p_run = sub.add_parser("run", help="scheduled pass")
    p_run.add_argument("--dry-run", action="store_true")
    sub.add_parser("status", help="print the current status (read-only)")
    p_rot = sub.add_parser("rotate-now", help="initiate a rotation now")
    p_rot.add_argument("--kind", required=True, choices=KINDS)
    sub.add_parser("probe", help="readiness + signed Bridge probe")
    sub.add_parser("backup", help="write an encrypted backup")
    p_res = sub.add_parser("restore", help="restore an encrypted backup")
    p_res.add_argument("file")
    p_res.add_argument("--recreate", action="store_true", help="recreate cfmeet-admin + worker and verify afterwards")
    args = parser.parse_args(argv)
    if agent is None:
        if hasattr(os, "geteuid") and os.geteuid() != 0 and os.environ.get("HQ_BCR_ALLOW_NON_ROOT") != "1":
            print(json.dumps({"result": "ERROR", "reason": "ROOT_REQUIRED"}))
            return 2
        agent = Agent()
    try:
        if args.command == "run":
            return agent.cmd_run(dry_run=args.dry_run)
        if args.command == "status":
            return agent.cmd_status()
        if args.command == "rotate-now":
            return agent.cmd_rotate_now(args.kind)
        if args.command == "probe":
            return agent.cmd_probe()
        if args.command == "backup":
            return agent.cmd_backup()
        return agent.cmd_restore(args.file, args.recreate)
    except AgentError as e:
        agent.emit({"result": "ERROR", "reason": e.code})
        try:
            agent.audit("command.failed", reason=e.code, detail=args.command)
        except OSError:
            pass
        return 75 if e.code == "ANOTHER_RUN_IN_PROGRESS" else 1


if __name__ == "__main__":
    sys.exit(main())
