#!/usr/bin/env bash
# One-command, idempotent bootstrap of HQ's CF Meet Admin service on the
# staging VPS (README section 7, "One-command bootstrap"). Run ONCE as root by
# an authorized operator from a checkout of this repository:
#
#   sudo bash <checkout>/infrastructure/product-admin/staging/bootstrap-cfmeet-admin.sh
#
# Options:
#   --checkout DIR        repository checkout (default: the one containing this script)
#   --image REF           ghcr.io/cosmicforgehealthnet/cfmeet-admin@sha256:<digest>;
#                         run the Node checks in that image when the host has no Node 22+
#   --key-days N          expiry of the new HQ<->CF Meet Admin keys and manifest signer (30-1095, default 365)
#   --production-denylist LIST   PRODUCT_ADMIN_PRODUCTION_DENYLIST for a NEW env file (default admin-server-db-1)
#   --dry-run             validate and print the plan; write nothing, do not run prepare-host
#
# What it does (nothing else):
#   * checks the existing CF Meet Bridge enrolment files (never overwrites,
#     regenerates or moves them; only their owner/mode is normalized to
#     root:10003 0440, which preflight requires) with bridge-enrollment.js verify;
#   * derives the pinned Bridge leaf fingerprint from CF Meet's
#     /opt/cfmeet-core/admin-bridge/tls/server.crt (read only);
#   * creates ONLY missing files: cfmeet-admin.env, cfmeet-admin.migrate.env,
#     secrets/cfmeet-admin/{hq-service-keys.json,delegation-keys.json,
#     manifest-signer.pem,cursor-key}, secrets/cfmeet-admin-db/postgres-password,
#     and registers the cfmeet-staging endpoint and the manifest signer in PIC
#     (endpoints.json, trusted-signers.json + public key file), editing those
#     two JSON files atomically after a root-only backup and never removing an
#     entry;
#   * validates the resulting configuration with cfmeet-admin's own config
#     loader BEFORE anything is written (staged in a temp dir, then each file
#     is linked into place without overwriting);
#   * runs `pa-staging-ops.sh prepare-host` (same-host transport) for the CF
#     Meet networks, socket directory and DOCKER-USER rules, preferring the
#     installed root capability bundle;
#   * verifies owners, modes and network parameters and prints the next step.
#
# Prints CREATED / KEPT / MODE-FIXED per path. Never prints a secret value:
# only paths, modes, fingerprints and public keys. Refuses (exit 1, nothing
# written) on any inconsistency. Exit 3: files written but prepare-host or
# the final verification reported a problem (re-run after fixing; it is
# idempotent).
#
# Tests: BOOTSTRAP_ROOT=<dir> prefixes every host path and allows a non-root
# run with the caller's uid/gid in place of root/10003/70/10002
# (infrastructure/scripts/tests/product-admin-cfmeet-bootstrap.test.mjs).
set -euo pipefail
umask 077
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
command -v python3 >/dev/null 2>&1 || { echo "REFUSED: python3 is required; nothing was changed" >&2; exit 1; }
exec python3 -I - "$HERE" "$@" <<'PY'
import argparse, base64, datetime, fcntl, hashlib, json, os, re, secrets, shutil, stat, subprocess, sys, tempfile
from urllib.parse import urlsplit, unquote

HERE = sys.argv[1]

class Refuse(Exception):
    pass

def say(tag, path, detail=""):
    print(f"{tag:<11}{path}" + (f"  ({detail})" if detail else ""), flush=True)

def info(msg):
    print(msg, flush=True)

# --------------------------------------------------------------------------
# Agreed, non-secret values (docs/product-admin/cfmeet-admin-go-live.md)
ROLES = ["cfmeet.viewer", "cfmeet.support", "cfmeet.trust_safety", "cfmeet.verification.reviewer",
         "cfmeet.partner_ops", "cfmeet.finance", "cfmeet.pricing.editor", "cfmeet.pricing.approver",
         "cfmeet.platform_ops", "cfmeet.security_admin", "cfmeet.release_manager"]
MARKET, ORGANIZATION, ZONE = "GLOBAL", "cfmeet", "production"
TENANT = "d92576b3-b0cb-4f53-921b-9cebc10b63c9"
SIGNER_KID = "cfmeet-staging-manifest-2026-11"
ENDPOINT_REF = "cfmeet-staging"
SERVICE_KID, DELEGATION_KID = "pic-cfmeet-staging-k1", "pic-cfmeet-staging-d1"
SOCKET = "/run/cosmicforge/cfmeet/cfmeet-admin.sock"
BRIDGE_NAME = "admin-bridge.cfmeet.internal"
BRIDGE_ADDRESS, BRIDGE_PORT = "10.231.14.2", "8460"
SECRETS_IN = "/run/secrets/cfmeet-admin/"
PIC_IN = "/run/secrets/product-integration-core/"
SIGNER_PUB = "cfmeet-staging-manifest-signer.pub.pem"
BRIDGE_REQUIRED = ["bridge-client.key", "bridge-client.pem", "bridge-ca.pem", "bridge-hmac-key", "bridge-staff-ed25519.pem"]
BRIDGE_OPTIONAL = ["bridge-client.csr"]
NETWORKS = {"cf-staging-cfmeet-bridge": ("10.231.14.0/28", "10.231.14.1"),
            "cf-staging-cfmeet-admin-db": ("10.231.15.0/28", "10.231.15.1")}
DB_VOLUME, DB_CONTAINER = "cf-staging-cfmeet-admin-db-data", "cf-product-admin-staging-cfmeet-admin-db-1"
IMAGE_RE = re.compile(r"ghcr\.io/cosmicforgehealthnet/cfmeet-admin@sha256:[0-9a-f]{64}")

ap = argparse.ArgumentParser(prog="bootstrap-cfmeet-admin.sh", add_help=True)
ap.add_argument("--checkout", default=os.path.realpath(os.path.join(HERE, "..", "..", "..")))
ap.add_argument("--image", default="")
ap.add_argument("--key-days", type=int, default=365)
ap.add_argument("--production-denylist", default="admin-server-db-1")
ap.add_argument("--dry-run", action="store_true")
args = ap.parse_args(sys.argv[2:])

# --------------------------------------------------------------------------
R = os.environ.get("BOOTSTRAP_ROOT", "")
TEST = bool(R)
if TEST and (not os.path.isabs(R) or os.path.realpath(R) == "/" or not os.path.isdir(R)):
    print("REFUSED: BOOTSTRAP_ROOT must be an existing absolute directory other than /", file=sys.stderr); sys.exit(1)
if os.geteuid() != 0 and not TEST:
    print("REFUSED: run as root (sudo bash .../bootstrap-cfmeet-admin.sh); nothing was changed", file=sys.stderr); sys.exit(1)
UID = os.getuid() if TEST else 0
G = {k: os.getgid() for k in ("root", "cm", "pg", "pic")} if TEST else {"root": 0, "cm": 10003, "pg": 70, "pic": 10002}
CM_UID = os.getuid() if TEST else 10003

CONFIG = R + "/etc/cosmicforge/staging"
HOSTROOT = R + "/srv/cosmicforge/staging"
CM_SEC = CONFIG + "/secrets/cfmeet-admin"
CM_DB_SEC = CONFIG + "/secrets/cfmeet-admin-db"
PIC_SEC = CONFIG + "/secrets/product-integration-core"
ENV_FILE = CONFIG + "/cfmeet-admin.env"
MIGRATE_FILE = CONFIG + "/cfmeet-admin.migrate.env"
PIC_ENV = CONFIG + "/product-integration-core.env"
PG_PASSWORD = CM_DB_SEC + "/postgres-password"
SERVER_CRT = R + "/opt/cfmeet-core/admin-bridge/tls/server.crt"
# The existing Karryam Backoffice Bridge (same values as the root capability's
# KARRYAM_BRIDGE_CONTAINER/ADDRESS): prepare-host's network audit needs them.
KARRYAM_BRIDGE_CONTAINER = "karrygo-admin-backoffice-service"  # legacy container name, owned by Karryam Backoffice
KARRYAM_BRIDGE_ADDRESS = "10.231.12.10"
BUNDLE_OPS = R + "/opt/cosmicforge/product-admin-staging/bundle/infrastructure/product-admin/release/pa-staging-ops.sh"
CHECKOUT = os.path.realpath(args.checkout)
REPO_OPS = CHECKOUT + "/infrastructure/product-admin/release/pa-staging-ops.sh"
TEMPLATE = CHECKOUT + "/infrastructure/product-admin/staging/cfmeet-admin.env.template"
SERVICE_DIR = CHECKOUT + "/services/cfmeet-admin"
NOW = datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0)
TS = NOW.strftime("%Y%m%dT%H%M%SZ")
NOT_AFTER = (NOW + datetime.timedelta(days=args.key_days)).strftime("%Y-%m-%dT%H:%M:%SZ")

def run(cmd, *, check=True, env=None, capture=True):
    r = subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=capture, env=env)
    if check and r.returncode != 0:
        raise Refuse(f"{os.path.basename(cmd[0])} {cmd[1] if len(cmd) > 1 else ''} failed (exit {r.returncode})")
    return r

def lstat_regular(path, what):
    try:
        st = os.lstat(path)
    except FileNotFoundError:
        return None
    if stat.S_ISLNK(st.st_mode) or not stat.S_ISREG(st.st_mode):
        raise Refuse(f"{path} is not a regular file ({what}); remove it after review")
    if st.st_size == 0:
        raise Refuse(f"{path} is empty ({what}); remove it after review")
    return st

def lstat_dir(path):
    try:
        st = os.lstat(path)
    except FileNotFoundError:
        return None
    if stat.S_ISLNK(st.st_mode) or not stat.S_ISDIR(st.st_mode):
        raise Refuse(f"{path} is not a directory")
    return st

def b64u(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()

def unb64u(text, what):
    t = str(text).strip()
    if not re.fullmatch(r"[A-Za-z0-9_-]+", t):
        raise Refuse(f"{what}: not base64url")
    return base64.urlsafe_b64decode(t + "=" * (-len(t) % 4))

def read_env(path):
    vals = {}
    for line in open(path, encoding="utf-8").read().splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        k, sep, v = line.partition("=")
        if not sep or not re.fullmatch(r"[A-Z][A-Z0-9_]*", k):
            raise Refuse(f"{path}: malformed line (key or '=' missing)")
        if k in vals:
            raise Refuse(f"{path}: duplicate key {k}")
        vals[k] = v
    return vals

def db_password(vals, path, key, role, strict):
    # Same rules as release/pa-staging-db-bootstrap.py (validate-cfmeet).
    if key not in vals:
        raise Refuse(f"{path}: {key} missing")
    u = urlsplit(vals[key])
    if (u.scheme not in ("postgres", "postgresql") or u.username != role or u.hostname != "cfmeet-admin-db"
            or u.port not in (None, 5432) or u.path != "/cfmeet_admin" or u.fragment
            or u.query not in ("", "sslmode=disable", "sslmode=require") or not u.password):
        raise Refuse(f"{path}: {key} does not name {role}@cfmeet-admin-db:5432/cfmeet_admin")
    pw = unquote(u.password)
    if strict and not re.fullmatch(r"[A-Za-z0-9_-]{16,256}", pw):
        raise Refuse(f"{path}: {key} password format is not accepted for initial role creation")
    return pw

def docker_ok(*a):
    return run(["docker", *a], check=False).returncode == 0

# --------------------------------------------------------------------------
NODE_JS = r'''
"use strict";
const fs = require("node:fs");
const { X509Certificate } = require("node:crypto");
const [mode, specJson] = process.argv.slice(1);
const spec = JSON.parse(specJson);
const problems = [];
const out = { ok: false };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function codeOf(err) { return err && /^[A-Z][A-Z0-9_]{2,80}$/.test(String(err.reason)) ? err.reason : "VALIDATION_ERROR"; }
function certs(file) { return (fs.readFileSync(file, "utf8").match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) || []).map((b) => new X509Certificate(b)); }
function parseEnv(file) {
  const env = {};
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const i = line.indexOf("=");
    const k = line.slice(0, i);
    if (i < 1 || !/^[A-Z][A-Z0-9_]*$/.test(k)) throw Object.assign(new Error(), { reason: "ENV_LINE_INVALID" });
    env[k] = line.slice(i + 1);
  }
  return env;
}
try {
  if (mode === "fingerprint") {
    const [leaf] = certs(spec.serverCrt);
    if (!leaf) throw Object.assign(new Error(), { reason: "SERVER_CERT_INVALID" });
    const now = Date.now();
    if (leaf.ca) problems.push("SERVER_CERT_IS_A_CA");
    if (!leaf.checkHost(spec.bridgeName)) problems.push("SERVER_CERT_SAN_NOT_" + spec.bridgeName.toUpperCase().replace(/[^A-Z0-9]/g, "_"));
    if (Date.parse(leaf.validFrom) > now || Date.parse(leaf.validTo) <= now) problems.push("SERVER_CERT_NOT_CURRENTLY_VALID");
    if (!certs(spec.ca).some((ca) => ca.ca && leaf.checkIssued(ca) && leaf.verify(ca.publicKey))) problems.push("SERVER_CERT_NOT_ISSUED_BY_BRIDGE_CA");
    out.fingerprint = leaf.fingerprint256.replace(/:/g, "").toLowerCase();
    out.expires = new Date(Date.parse(leaf.validTo)).toISOString();
  } else if (mode === "validate") {
    const { loadConfig, describeConfig } = require(spec.config);
    const raw = parseEnv(spec.env);
    const mig = parseEnv(spec.migrateEnv);
    const env = {};
    for (const [k, v] of Object.entries(raw)) env[k] = v.startsWith(spec.secretsIn) ? spec.view + "/" + v.slice(spec.secretsIn.length) : v;
    const base = { ...env, CFMEET_ADMIN_ENABLED: "true", CFMEET_BRIDGE_ENABLED: "false", CFMEET_BRIDGE_FEED_ENABLED: "false",
      CFMEET_ADMIN_ENVIRONMENT: "staging", CFMEET_ADMIN_LISTEN: "unix:" + spec.socket, CFMEET_ADMIN_ENABLED_COMMANDS: "",
      CFMEET_ADMIN_MIGRATION_DATABASE_URL: mig.CFMEET_ADMIN_MIGRATION_DATABASE_URL || "" };
    let c1 = null;
    try { c1 = loadConfig(base); out.staging = describeConfig(c1); } catch (e) { problems.push("STAGING_" + codeOf(e)); }
    if (c1 && (!c1.manifestSigner || c1.manifestSigner.kid !== spec.signerKid)) problems.push("MANIFEST_SIGNING_KID_NOT_" + spec.signerKid.toUpperCase().replace(/[^A-Z0-9]/g, "_"));
    // Bridge and feed exactly as they will be enabled at S3/S4 (environment
    // "development" only skips the contract-pin gate; the tenant rule is checked below).
    try { const c2 = loadConfig({ ...base, CFMEET_BRIDGE_ENABLED: "true", CFMEET_BRIDGE_FEED_ENABLED: "true", CFMEET_ADMIN_ENVIRONMENT: "development" });
      out.bridge = { scopes: c2.feed.scopes.length, roles: Object.keys(c2.bridge.roleMap).length, client_cert_sha256: c2.bridge.clientIdentity.fingerprint, client_cert_expires: c2.bridge.clientIdentity.notAfter };
      if (c2.bridge.tenants.some((t) => !UUID.test(t))) problems.push("CFMEET_ADMIN_TENANTS_NOT_PLATFORM_ACCESS_UUID");
      if (!c2.bridge.serverFingerprints.includes(spec.fingerprint)) problems.push("CFMEET_BRIDGE_SERVER_FINGERPRINTS_DO_NOT_PIN_THE_CURRENT_LEAF");
      if (c2.bridge.address !== spec.address || String(c2.bridge.port) !== spec.port) problems.push("CFMEET_BRIDGE_ADDRESS_OR_PORT_NOT_SAME_HOST_RELAY");
    } catch (e) { problems.push("BRIDGE_" + codeOf(e)); }
  } else {
    problems.push("UNKNOWN_MODE");
  }
} catch (e) { problems.push(codeOf(e)); }
out.problems = problems;
out.ok = problems.length === 0;
process.stdout.write(JSON.stringify(out) + "\n");
'''

def node_mode():
    if args.image:
        if not IMAGE_RE.fullmatch(args.image):
            raise Refuse("--image must be ghcr.io/cosmicforgehealthnet/cfmeet-admin@sha256:<64 hex>")
        if shutil.which("docker") is None:
            raise Refuse("--image needs docker")
        return "image"
    if shutil.which("node") is None:
        raise Refuse("Node 22+ is not installed on this host: pass --image ghcr.io/cosmicforgehealthnet/cfmeet-admin@sha256:<digest> (the published image); nothing was changed")
    major = run(["node", "-p", "process.versions.node.split('.')[0]"]).stdout.decode().strip()
    if not major.isdigit() or int(major) < 22:
        raise Refuse("Node on this host is older than 22: upgrade it or pass --image ...cfmeet-admin@sha256:<digest>; nothing was changed")
    if not os.path.isfile(SERVICE_DIR + "/src/config/index.js"):
        raise Refuse(f"{SERVICE_DIR} is not a cfmeet-admin checkout (use --checkout)")
    return "host"

def node(stage, argv, script=None):
    """Run node in the checkout (host) or in the cfmeet-admin image. Every path
    the program reads lies inside `stage`, which the image sees as /stage."""
    if MODE == "host":
        return run(["node", *(["-e", script] if script else []), *argv], check=False, env={**os.environ, "NODE_OPTIONS": ""})
    mapped = [a.replace(stage, "/stage") for a in argv]
    return run(["docker", "run", "--rm", "--network", "none", "--read-only", "--cap-drop", "ALL",
                "--security-opt", "no-new-privileges", "--user", "0:0", "-v", f"{stage}:/stage:ro",
                "--entrypoint", "node", args.image, *(["-e", script.replace(stage, "/stage")] if script else []), *mapped], check=False)

def node_json(stage, mode, spec):
    if MODE == "image":
        spec = json.loads(json.dumps(spec).replace(stage, "/stage"))
    r = node(stage, [mode, json.dumps(spec)], NODE_JS)
    try:
        return json.loads(r.stdout.decode().strip().splitlines()[-1])
    except (ValueError, IndexError):
        raise Refuse(f"the Node {mode} check did not run (exit {r.returncode})")

# --------------------------------------------------------------------------
def write_new(path, data, mode, uid, gid):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | getattr(os, "O_BINARY", 0), 0o600)
    try:
        os.write(fd, data if isinstance(data, bytes) else data.encode())
        os.fchown(fd, uid, gid)
        os.fchmod(fd, mode)
        os.fsync(fd)
    finally:
        os.close(fd)

def mode_ok(st, uid, gid, modes):
    return st.st_uid == uid and st.st_gid == gid and stat.S_IMODE(st.st_mode) in modes

def build_env(values):
    """cfmeet-admin.env from the template: every agreed key is set (a commented
    template line is uncommented), everything else stays as in the template."""
    if not os.path.isfile(TEMPLATE):
        raise Refuse(f"{TEMPLATE} not found (use --checkout)")
    done, lines = set(), []
    for line in open(TEMPLATE, encoding="utf-8").read().splitlines():
        m = re.match(r"^#? ?([A-Z][A-Z0-9_]+)=", line)
        if m and m.group(1) in values and m.group(1) not in done:
            lines.append(f"{m.group(1)}={values[m.group(1)]}")
            done.add(m.group(1))
        else:
            lines.append(line)
    missing = [k for k in values if k not in done]
    if missing:
        lines += ["", "# --- set by bootstrap-cfmeet-admin.sh (not in the template) ---"] + [f"{k}={values[k]}" for k in missing]
    for line in lines:
        if line and not line.startswith("#") and "<" in line:
            raise Refuse("the template still has an unfilled placeholder: " + line.split("=", 1)[0])
    head = [f"# Generated by infrastructure/product-admin/staging/bootstrap-cfmeet-admin.sh at {NOW.isoformat()} from",
            "# cfmeet-admin.env.template. root:root 0600. Never copy this file anywhere."]
    return "\n".join(head + lines) + "\n"

# --------------------------------------------------------------------------
def main():
    global MODE
    if not 30 <= args.key_days <= 1095:
        raise Refuse("--key-days must be 30..1095")
    if not re.fullmatch(r"[A-Za-z0-9.,:_-]{0,512}", args.production_denylist):
        raise Refuse("--production-denylist: comma list of hostnames/IPs")
    for tool in ("openssl", "docker", "git"):
        if shutil.which(tool) is None:
            raise Refuse(f"{tool} is required on the host")
    MODE = node_mode()
    if lstat_dir(CONFIG) is None or lstat_dir(PIC_SEC) is None:
        raise Refuse(f"{CONFIG} or {PIC_SEC} is missing: the PIC/Karryam staging setup must exist first")
    lockdir = R + "/run/lock"
    if TEST:
        os.makedirs(lockdir, exist_ok=True)
    lock = os.open(lockdir + "/cf-cfmeet-admin-bootstrap.lock", os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        raise Refuse("another bootstrap run holds the lock")
    head = run(["git", "-c", f"safe.directory={CHECKOUT}", "-C", CHECKOUT, "rev-parse", "HEAD"], check=False).stdout.decode().strip()
    if not re.fullmatch(r"[0-9a-f]{40}", head):
        raise Refuse(f"{CHECKOUT} is not a git checkout (use --checkout)")
    info(f"CF Meet Admin bootstrap ({'TEST root ' + R if TEST else 'staging host'}), checkout {head}, Node checks: {MODE}")

    # ---- existing state, read only --------------------------------------
    if lstat_dir(CM_SEC) is None:
        raise Refuse(f"{CM_SEC} is missing: the CF Meet Bridge enrolment (bridge-enrollment.js prepare + CF Meet's files) must be done first")
    for name in BRIDGE_REQUIRED:
        if lstat_regular(f"{CM_SEC}/{name}", "Bridge enrolment") is None:
            raise Refuse(f"{CM_SEC}/{name} is missing: finish the Bridge enrolment first (go-live step 4)")
    if lstat_regular(SERVER_CRT, "CF Meet Bridge leaf") is None:
        raise Refuse(f"{SERVER_CRT} is missing: cannot derive CFMEET_BRIDGE_SERVER_FINGERPRINTS")
    if lstat_regular(PIC_ENV, "PIC env") is None:
        raise Refuse(f"{PIC_ENV} is missing")
    pic_env = read_env(PIC_ENV)
    pic_files = {}
    for key in ("PIC_ENDPOINTS_FILE", "PIC_TRUSTED_SIGNERS_FILE", "PIC_HQ_DELEGATION_KEYS_FILE"):
        v = pic_env.get(key, "")
        name = v[len(PIC_IN):] if v.startswith(PIC_IN) else ""
        if not re.fullmatch(r"[A-Za-z0-9._-]+", name):
            raise Refuse(f"{PIC_ENV}: {key} must name a file directly under {PIC_IN}")
        if lstat_regular(f"{PIC_SEC}/{name}", key) is None:
            raise Refuse(f"{PIC_SEC}/{name} ({key}) is missing")
        pic_files[key] = f"{PIC_SEC}/{name}"
    def load_json(path):
        raw = open(path, "rb").read()
        try:
            return raw, json.loads(raw)
        except ValueError:
            raise Refuse(f"{path} is not valid JSON")
    ep_raw, ep = load_json(pic_files["PIC_ENDPOINTS_FILE"])
    ts_raw, ts = load_json(pic_files["PIC_TRUSTED_SIGNERS_FILE"])
    _, hq = load_json(pic_files["PIC_HQ_DELEGATION_KEYS_FILE"])
    if not isinstance(ep.get("endpoints"), dict) or not isinstance(ts.get("signers"), dict):
        raise Refuse("endpoints.json needs an \"endpoints\" object and trusted-signers.json a \"signers\" object")
    def pic_key(entry, what):
        if isinstance(entry, dict) and isinstance(entry.get("key_b64url"), str):
            return unb64u(entry["key_b64url"], what)
        if isinstance(entry, dict) and str(entry.get("key_file", "")).startswith(PIC_IN):
            p = PIC_SEC + "/" + entry["key_file"][len(PIC_IN):]
            if os.path.isfile(p):
                return unb64u(open(p).read(), what)
        return None
    others = [(r, e) for r, e in ep["endpoints"].items() if r != ENDPOINT_REF]
    if any(isinstance(e, dict) and e.get("product_id") == "cfmeet" and e.get("environment") == "staging" for _, e in others):
        raise Refuse(f"endpoints.json has a cfmeet staging endpoint under another name than {ENDPOINT_REF}; reconcile by hand")
    if any(isinstance(s, dict) and s.get("product_id") == "cfmeet" and s.get("environment") == "staging" for k, s in ts["signers"].items() if k != SIGNER_KID):
        raise Refuse(f"trusted-signers.json has a cfmeet staging signer under another kid than {SIGNER_KID}; reconcile by hand")
    taken = []  # every key of another boundary; new CF Meet keys must differ
    for r, e in others:
        for part in ("service_auth", "delegation"):
            k = pic_key(e.get(part) if isinstance(e, dict) else None, f"endpoint {r}")
            if k:
                taken.append(k)
    for kid, e in (hq.get("keys") or {}).items():
        if isinstance(e, dict) and e.get("key_b64url"):
            taken.append(unb64u(e["key_b64url"], f"HQ delegation key {kid}"))
    taken.append(unb64u(open(f"{CM_SEC}/bridge-hmac-key").read(), "bridge-hmac-key"))

    db_exists = docker_ok("volume", "inspect", DB_VOLUME) or docker_ok("inspect", DB_CONTAINER)
    plan = []          # (tag, path, detail)
    fixes = []         # (path, uid, gid, mode)
    creates = []       # (staged, dest)
    edits = []         # (path, original_bytes, new_bytes)

    def want(path, uid, gid, modes, fix_mode, what):
        st = lstat_regular(path, what)
        if st is None:
            return False
        if mode_ok(st, uid, gid, modes):
            plan.append(("KEPT", path, f"{stat.S_IMODE(st.st_mode):04o} {st.st_uid}:{st.st_gid}"))
        else:
            fixes.append((path, uid, gid, fix_mode))
            plan.append(("MODE-FIXED", path, f"{stat.S_IMODE(st.st_mode):04o} {st.st_uid}:{st.st_gid} -> {fix_mode:04o} {uid}:{gid}, content untouched"))
        return True

    for name in BRIDGE_REQUIRED + BRIDGE_OPTIONAL:
        want(f"{CM_SEC}/{name}", UID, G["cm"], (0o440, 0o640), 0o440, "Bridge enrolment")
    for d, gid in ((CM_SEC, G["cm"]), (CM_DB_SEC, G["pg"])):
        st = lstat_dir(d)
        if st is not None and not mode_ok(st, UID, gid, (0o750,)):
            fixes.append((d, UID, gid, 0o750))
            plan.append(("MODE-FIXED", d + "/", f"{stat.S_IMODE(st.st_mode):04o} {st.st_uid}:{st.st_gid} -> 0750 {UID}:{gid}"))
    for name in sorted(os.listdir(CM_SEC)):
        if name not in BRIDGE_REQUIRED + BRIDGE_OPTIONAL + ["hq-service-keys.json", "delegation-keys.json", "manifest-signer.pem", "cursor-key"]:
            p = f"{CM_SEC}/{name}"
            st = os.lstat(p)
            if not stat.S_ISREG(st.st_mode) or stat.S_IMODE(st.st_mode) & 0o027:
                raise Refuse(f"{p}: unexpected entry that preflight would refuse (symlink, directory, world access or group write); review and remove it")
            info(f"NOTE       {p} is not managed by this bootstrap; left unchanged")

    has_h = want(f"{CM_SEC}/hq-service-keys.json", UID, G["cm"], (0o440, 0o640), 0o440, "HQ service keys")
    has_d = want(f"{CM_SEC}/delegation-keys.json", UID, G["cm"], (0o440, 0o640), 0o440, "delegation keys")
    has_e = ENDPOINT_REF in ep["endpoints"]
    has_m = want(f"{CM_SEC}/manifest-signer.pem", UID, G["cm"], (0o440, 0o640), 0o440, "manifest signer")
    has_t = SIGNER_KID in ts["signers"]
    has_p = want(f"{PIC_SEC}/{SIGNER_PUB}", UID, G["pic"], (0o440, 0o640), 0o440, "manifest signer public key")
    has_c = want(f"{CM_SEC}/cursor-key", UID, G["cm"], (0o440, 0o640), 0o440, "cursor key")
    has_env = want(ENV_FILE, UID, G["root"], (0o600, 0o640), 0o600, "env")
    has_mig = want(MIGRATE_FILE, UID, G["root"], (0o600, 0o640), 0o600, "migrate env")
    has_pg = want(PG_PASSWORD, UID, G["pg"], (0o440, 0o640), 0o440, "DB superuser password")

    # ---- consistency of what exists -------------------------------------
    if len({has_h, has_d, has_e}) != 1:
        raise Refuse("partial HQ<->CF Meet Admin key setup: hq-service-keys.json, delegation-keys.json and the "
                     f"PIC endpoint {ENDPOINT_REF} must all exist or all be absent; review and remove the partial pieces")
    if has_e:
        e = ep["endpoints"][ENDPOINT_REF]
        if not isinstance(e, dict) or (e.get("product_id"), e.get("environment"), e.get("transport"), e.get("socket_path")) != ("cfmeet", "staging", "unix", SOCKET):
            raise Refuse(f"PIC endpoint {ENDPOINT_REF} is not cfmeet/staging/unix {SOCKET}")
        hk = json.load(open(f"{CM_SEC}/hq-service-keys.json"))
        dk = json.load(open(f"{CM_SEC}/delegation-keys.json"))
        sk, dkid = (e.get("service_auth") or {}).get("key_id"), (e.get("delegation") or {}).get("kid")
        if sk not in hk or pic_key(e.get("service_auth"), "endpoint service key") != unb64u(hk[sk].get("key_b64url", ""), "hq-service-keys.json"):
            raise Refuse(f"the PIC endpoint {ENDPOINT_REF} service key does not equal hq-service-keys.json")
        if dkid not in dk or pic_key(e.get("delegation"), "endpoint delegation key") != unb64u(dk[dkid].get("key_b64url", ""), "delegation-keys.json"):
            raise Refuse(f"the PIC endpoint {ENDPOINT_REF} delegation key does not equal delegation-keys.json")
        plan.append(("KEPT", f"{pic_files['PIC_ENDPOINTS_FILE']} [{ENDPOINT_REF}]", "matches hq-service-keys.json and delegation-keys.json"))
    if len({has_m, has_t, has_p}) != 1:
        raise Refuse(f"partial manifest signer setup: manifest-signer.pem, the trusted-signers.json entry {SIGNER_KID} and "
                     f"{PIC_SEC}/{SIGNER_PUB} must all exist or all be absent; review and remove the partial pieces")
    if has_t:
        s = ts["signers"][SIGNER_KID]
        if not isinstance(s, dict) or (s.get("product_id"), s.get("environment"), s.get("public_key_file")) != ("cfmeet", "staging", PIC_IN + SIGNER_PUB) or s.get("revoked"):
            raise Refuse(f"trusted-signers.json {SIGNER_KID} is not cfmeet/staging, unrevoked, with public_key_file {PIC_IN + SIGNER_PUB}")
        a = run(["openssl", "pkey", "-in", f"{CM_SEC}/manifest-signer.pem", "-pubout", "-outform", "DER"]).stdout
        b = run(["openssl", "pkey", "-pubin", "-in", f"{PIC_SEC}/{SIGNER_PUB}", "-outform", "DER"]).stdout
        if a != b:
            raise Refuse(f"{PIC_SEC}/{SIGNER_PUB} is not the public key of manifest-signer.pem")
        plan.append(("KEPT", f"{pic_files['PIC_TRUSTED_SIGNERS_FILE']} [{SIGNER_KID}]", "public key matches manifest-signer.pem"))
    if has_c and len(unb64u(open(f"{CM_SEC}/cursor-key").read(), "cursor-key")) < 32:
        raise Refuse("cursor-key decodes to fewer than 32 bytes")
    if has_env != has_mig:
        raise Refuse("cfmeet-admin.env and cfmeet-admin.migrate.env must both exist or both be absent (their role passwords belong together)")
    if not has_env and db_exists:
        raise Refuse(f"the CF Meet Admin database ({DB_VOLUME} / {DB_CONTAINER}) already exists but its env files do not: "
                     "new role passwords would not match it; review the database first")
    if not has_pg and db_exists:
        raise Refuse("the CF Meet Admin database exists but its postgres-password file does not; never re-initialize it")

    # ---- stage ------------------------------------------------------------
    stage = tempfile.mkdtemp(prefix=".bootstrap-cfmeet-admin.", dir=CONFIG)
    try:
        return stage_and_commit(stage, locals())
    finally:
        shutil.rmtree(stage, ignore_errors=True)

def stage_and_commit(stage, s):
    plan, fixes, creates, edits, taken = s["plan"], s["fixes"], s["creates"], s["edits"], s["taken"]
    ep, ts, ep_raw, ts_raw, pic_files, db_exists = s["ep"], s["ts"], s["ep_raw"], s["ts_raw"], s["pic_files"], s["db_exists"]
    view = stage + "/view"
    os.mkdir(view, 0o700)
    os.mkdir(stage + "/new", 0o700)
    for name in os.listdir(CM_SEC):
        p = f"{CM_SEC}/{name}"
        if stat.S_ISREG(os.lstat(p).st_mode):
            shutil.copyfile(p, f"{view}/{name}", follow_symlinks=False)
    shutil.copyfile(SERVER_CRT, stage + "/server.crt", follow_symlinks=False)

    # Bridge enrolment material, with cfmeet-admin's own checks.
    if MODE == "host":
        r = run(["node", SERVICE_DIR + "/scripts/bridge-enrollment.js", "verify", "--dir", view, "--environment", "staging"], check=False)
    else:
        r = node(stage, ["scripts/bridge-enrollment.js", "verify", "--dir", view, "--environment", "staging"])
    report = r.stdout.decode(errors="replace").replace(view, CM_SEC)
    info("\n--- bridge-enrollment.js verify (" + CM_SEC + ") ---\n" + report.rstrip() + "\n---")
    if r.returncode != 0 or "RESULT: PASS" not in report:
        raise Refuse("the Bridge enrolment files do not verify (see above)")

    fp = node_json(stage, "fingerprint", {"serverCrt": stage + "/server.crt", "ca": view + "/bridge-ca.pem", "bridgeName": BRIDGE_NAME})
    if not fp.get("ok"):
        raise Refuse(f"{SERVER_CRT}: " + ", ".join(fp.get("problems") or ["UNREADABLE"]))
    fingerprint = fp["fingerprint"]
    info(f"Bridge leaf {SERVER_CRT}: sha256 {fingerprint}, expires {fp['expires']}, SAN {BRIDGE_NAME}, issued by bridge-ca.pem")

    new_keys = []
    def fresh(n=32):
        k = secrets.token_bytes(n)
        if any(k == t for t in taken + new_keys):
            raise Refuse("generated key collided with an existing key (should never happen)")
        new_keys.append(k)
        return k
    def stage_file(dest, data, mode, uid, gid, detail=""):
        staged = stage + "/new/" + str(len(creates))
        write_new(staged, data, mode, uid, gid)
        creates.append((staged, dest))
        plan.append(("CREATED", dest, f"{mode:04o} {uid}:{gid}" + (", " + detail if detail else "")))
        if dest.startswith(CM_SEC + "/"):
            shutil.copyfile(staged, view + "/" + os.path.basename(dest))
        return staged

    pub_info = None
    if not s["has_h"]:
        svc, dlg = fresh(), fresh()
        stage_file(f"{CM_SEC}/hq-service-keys.json", json.dumps({SERVICE_KID: {"service_id": "hq-product-integration-core", "key_b64url": b64u(svc), "not_after": NOT_AFTER}}, indent=2) + "\n",
                   0o440, UID, G["cm"], f"kid {SERVICE_KID}, not_after {NOT_AFTER}")
        stage_file(f"{CM_SEC}/delegation-keys.json", json.dumps({DELEGATION_KID: {"key_b64url": b64u(dlg), "not_after": NOT_AFTER}}, indent=2) + "\n",
                   0o440, UID, G["cm"], f"kid {DELEGATION_KID}, not_after {NOT_AFTER}")
        ep_new = json.loads(json.dumps(ep))
        ep_new["endpoints"][ENDPOINT_REF] = {"product_id": "cfmeet", "environment": "staging", "transport": "unix", "socket_path": SOCKET,
            "service_auth": {"key_id": SERVICE_KID, "key_b64url": b64u(svc)}, "delegation": {"kid": DELEGATION_KID, "key_b64url": b64u(dlg)}}
        edits.append((pic_files["PIC_ENDPOINTS_FILE"], ep_raw, (json.dumps(ep_new, indent=2) + "\n").encode(), ENDPOINT_REF))
    if not s["has_m"]:
        priv = stage + "/new/signer.pem"
        run(["openssl", "genpkey", "-algorithm", "ED25519", "-out", priv])
        pub = run(["openssl", "pkey", "-in", priv, "-pubout"]).stdout
        der = run(["openssl", "pkey", "-in", priv, "-pubout", "-outform", "DER"]).stdout
        pub_info = (der[-32:].hex(), hashlib.sha256(der).hexdigest())
        stage_file(f"{CM_SEC}/manifest-signer.pem", open(priv, "rb").read(), 0o440, UID, G["cm"], f"Ed25519 PKCS#8, kid {SIGNER_KID}")
        os.unlink(priv)
        stage_file(f"{PIC_SEC}/{SIGNER_PUB}", pub, 0o440, UID, G["pic"], f"public key, kid {SIGNER_KID}")
        ts_new = json.loads(json.dumps(ts))
        ts_new["signers"][SIGNER_KID] = {"product_id": "cfmeet", "environment": "staging", "public_key_file": PIC_IN + SIGNER_PUB, "not_after": NOT_AFTER, "revoked": False}
        edits.append((pic_files["PIC_TRUSTED_SIGNERS_FILE"], ts_raw, (json.dumps(ts_new, indent=2) + "\n").encode(), SIGNER_KID))
    if not s["has_c"]:
        stage_file(f"{CM_SEC}/cursor-key", b64u(fresh()) + "\n", 0o440, UID, G["cm"], "32 random bytes, base64url")
    if not s["has_pg"]:
        stage_file(PG_PASSWORD, secrets.token_hex(32), 0o440, UID, G["pg"], "cfmeet-admin-db superuser, never given to a service")

    if s["has_env"]:
        env_path, mig_path = ENV_FILE, MIGRATE_FILE
        env_vals = read_env(ENV_FILE)
        rp = db_password(env_vals, ENV_FILE, "CFMEET_ADMIN_DATABASE_URL", "cfmeet_admin_runtime", not db_exists)
        mp = db_password(read_env(MIGRATE_FILE), MIGRATE_FILE, "CFMEET_ADMIN_MIGRATION_DATABASE_URL", "cfmeet_admin_migrator", not db_exists)
        if rp == mp:
            raise Refuse("runtime and migration passwords must differ")
        if any(k.startswith(("KARRYAM_", "ADMIN_BACKOFFICE_", "PIC_")) for k in env_vals):
            raise Refuse(f"{ENV_FILE} holds Karryam/PIC variables (cross-boundary credentials)")
    else:
        rp, mp = secrets.token_hex(32), secrets.token_hex(32)
        scope = [{"market": MARKET, "organization": ORGANIZATION, "zone": ZONE, "tenant": TENANT}]
        values = {
            "CFMEET_ADMIN_ENABLED": "false", "CFMEET_BRIDGE_ENABLED": "false", "CFMEET_BRIDGE_FEED_ENABLED": "false",
            "CFMEET_ADMIN_SERVICE_INSTANCE_ID": "cfmeet-admin-staging-1",
            "CFMEET_ADMIN_WORKLOAD_IDENTITY": "cf://staging/product-admin/cfmeet",
            "CFMEET_ADMIN_BUILD_SHA": s["head"],
            "CFMEET_ADMIN_DATABASE_URL": f"postgresql://cfmeet_admin_runtime:{rp}@cfmeet-admin-db:5432/cfmeet_admin",
            "CFMEET_ADMIN_HQ_SERVICE_KEYS_FILE": SECRETS_IN + "hq-service-keys.json",
            "CFMEET_ADMIN_DELEGATION_KEYS_FILE": SECRETS_IN + "delegation-keys.json",
            "CFMEET_ADMIN_MANIFEST_SIGNING_KEY_FILE": SECRETS_IN + "manifest-signer.pem",
            "CFMEET_ADMIN_MANIFEST_SIGNING_KID": SIGNER_KID,
            "CFMEET_ADMIN_CURSOR_KEY_FILE": SECRETS_IN + "cursor-key",
            "CFMEET_BRIDGE_ORIGIN": f"https://{BRIDGE_NAME}:{BRIDGE_PORT}",
            "CFMEET_BRIDGE_ADDRESS": BRIDGE_ADDRESS,
            "CFMEET_BRIDGE_CA_FILE": SECRETS_IN + "bridge-ca.pem",
            "CFMEET_BRIDGE_CLIENT_CERT_FILE": SECRETS_IN + "bridge-client.pem",
            "CFMEET_BRIDGE_CLIENT_KEY_FILE": SECRETS_IN + "bridge-client.key",
            "CFMEET_BRIDGE_CLIENT_URI": "cf://staging/product-admin/cfmeet",
            "CFMEET_BRIDGE_SERVER_FINGERPRINTS": fingerprint,
            "CFMEET_BRIDGE_HMAC_KEY_FILE": SECRETS_IN + "bridge-hmac-key",
            "CFMEET_BRIDGE_SERVICE_KID": "hq-cfmeet-hmac-2026-11",
            "CFMEET_BRIDGE_STAFF_PRIVATE_KEY_FILE": SECRETS_IN + "bridge-staff-ed25519.pem",
            "CFMEET_BRIDGE_STAFF_KID": "hq-cfmeet-staff-2026-11",
            "CFMEET_BRIDGE_ISSUER": "cosmicforge-hq",
            "CFMEET_BRIDGE_AUDIENCE": "cfmeet-admin-bridge",
            "CFMEET_ADMIN_MARKET": MARKET, "CFMEET_ADMIN_ORGANIZATION": ORGANIZATION,
            "CFMEET_ADMIN_ZONES": ZONE, "CFMEET_ADMIN_TENANTS": TENANT,
            "CFMEET_ADMIN_ACR": "urn:cosmicforge:acr:mfa",
            "CFMEET_ADMIN_ROLE_MAP": json.dumps({r: r for r in ROLES}, separators=(",", ":")),
            "CFMEET_BRIDGE_FEED_SCOPES": json.dumps(scope, separators=(",", ":")),
            "CFMEET_BRIDGE_FEED_CONSUMER": "hq-cfmeet-feed",
            "CFMEET_BRIDGE_FEED_SUBJECT": "hq-cfmeet-worker",
            "CFMEET_BRIDGE_FEED_ROLE": "cfmeet.source_sync",
            "CFMEET_BRIDGE_FEED_ACR": "urn:cosmicforge:acr:workload",
            "CFMEET_ADMIN_CERTIFIED_DATASETS": "",
            "CFMEET_ADMIN_ENABLED_COMMANDS": "",
            "PRODUCT_ADMIN_PRODUCTION_DENYLIST": args.production_denylist,
        }
        env_path = stage_file(ENV_FILE, build_env(values), 0o600, UID, G["root"], "all flags false, no commands, fingerprint " + fingerprint)
        mig_path = stage_file(MIGRATE_FILE, "# Generated by bootstrap-cfmeet-admin.sh. root:root 0600. One-shot migration containers only.\n"
                              f"CFMEET_ADMIN_MIGRATION_DATABASE_URL=postgresql://cfmeet_admin_migrator:{mp}@cfmeet-admin-db:5432/cfmeet_admin\n"
                              "CFMEET_ADMIN_RUNTIME_ROLE=cfmeet_admin_runtime\n", 0o600, UID, G["root"], "migrator role cfmeet_admin_migrator")
    env_copy, mig_copy = stage + "/env", stage + "/migrate.env"
    shutil.copyfile(env_path, env_copy); shutil.copyfile(mig_path, mig_copy)

    # The whole resulting configuration, with cfmeet-admin's own loader.
    v = node_json(stage, "validate", {"config": (SERVICE_DIR if MODE == "host" else "/app/services/cfmeet-admin") + "/src/config/index.js",
                                      "env": env_copy, "migrateEnv": mig_copy, "view": view, "secretsIn": SECRETS_IN, "socket": SOCKET,
                                      "signerKid": SIGNER_KID, "fingerprint": fingerprint, "address": BRIDGE_ADDRESS, "port": BRIDGE_PORT})
    if not v.get("ok"):
        raise Refuse("cfmeet-admin rejects the resulting configuration: " + ", ".join(v.get("problems") or ["UNKNOWN"]))
    info("Configuration check (cfmeet-admin loader): staging " + json.dumps(v.get("staging")) + "; bridge+feed as at S3/S4 " + json.dumps(v.get("bridge")))

    info("\n--- plan ---")
    for tag, path, detail in plan:
        say(tag, path, detail)
    for path, _, _, ref in edits:
        say("UPDATED", path, f"adds {ref}; existing entries unchanged; backup first")
    if pub_info:
        info(f"Manifest signer {SIGNER_KID}: Ed25519 public key {pub_info[0]} (SPKI sha256 {pub_info[1]})")
    if args.dry_run:
        info("\nDRY RUN: nothing was written and prepare-host was not run.")
        return 0

    # ---- commit -----------------------------------------------------------
    committed = []
    try:
        for d, gid in ((CM_SEC, G["cm"]), (CM_DB_SEC, G["pg"])):
            if lstat_dir(d) is None:
                os.mkdir(d, 0o750)
                os.chown(d, UID, gid); os.chmod(d, 0o750)
                committed.append(d + "/")
        for path, uid, gid, mode in fixes:
            os.chown(path, uid, gid, follow_symlinks=False); os.chmod(path, mode)
        # cfmeet-admin secrets first, the PIC registration next, the env files last
        # (cfmeet-admin.env is what makes CF Meet Admin part of a release).
        order = sorted(creates, key=lambda c: (c[1] in (ENV_FILE, MIGRATE_FILE), c[1].startswith(PIC_SEC)))
        for staged, dest in [c for c in order if c[1] not in (ENV_FILE, MIGRATE_FILE)]:
            os.link(staged, dest)          # fails if dest exists: never overwrites
            committed.append(dest)
        if edits:
            bdir = f"{CONFIG}/bootstrap-backups/{TS}"
            os.makedirs(bdir, 0o700, exist_ok=True)
            os.chown(os.path.dirname(bdir), UID, G["root"]); os.chmod(os.path.dirname(bdir), 0o700)
            for path, original, new, ref in edits:
                if open(path, "rb").read() != original:
                    raise Refuse(f"{path} changed during the run; nothing more was written")
                st = os.lstat(path)
                backup = f"{bdir}/{os.path.basename(path)}.bak-{TS}"
                write_new(backup, original, 0o440, UID, G["root"])
                tmp = f"{path}.bootstrap-new"
                write_new(tmp, new, stat.S_IMODE(st.st_mode), st.st_uid, st.st_gid)
                os.replace(tmp, path)
                committed.append(path)
                say("UPDATED", path, f"added {ref}; backup {backup} (0440)")
        for staged, dest in [c for c in order if c[1] in (ENV_FILE, MIGRATE_FILE)]:
            os.link(staged, dest)
            committed.append(dest)
    except (OSError, Refuse) as exc:
        reason = str(exc) if isinstance(exc, Refuse) else type(exc).__name__ + (f" on {exc.filename}" if getattr(exc, "filename", None) else "")
        print(f"FAILED during commit: {reason}", file=sys.stderr)
        print("Already written: " + (", ".join(committed) or "nothing"), file=sys.stderr)
        print("A re-run refuses partial key/signer groups; review and remove the listed new files, then re-run.", file=sys.stderr)
        return 1
    info("\n--- written ---")
    for tag, path, detail in plan:
        say(tag, path, detail)
    return post_commit()

# --------------------------------------------------------------------------
def post_commit():
    problems = []
    ops = REPO_OPS
    try:
        st = os.lstat(BUNDLE_OPS)
        if stat.S_ISREG(st.st_mode) and st.st_uid == UID and b"cf-staging-cfmeet-bridge" in open(BUNDLE_OPS, "rb").read():
            ops = BUNDLE_OPS
    except OSError:
        pass
    why = "installed root capability bundle" if ops == BUNDLE_OPS else "checkout (the installed bundle is missing or predates CF Meet support)"
    info(f"\n--- prepare-host (same-host CF Meet transport) from the {why}: {ops} ---")
    # The host run gets a fixed minimal environment (as the capability does); a test keeps its stubs.
    env = {**(os.environ if TEST else {}), "PATH": os.environ.get("PATH", "") if TEST else "/usr/sbin:/usr/bin:/sbin:/bin", "HOME": os.environ.get("HOME", "/root"),
           "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8", "PA_CM_BRIDGE_MODE": "same-host", "PA_CM_BRIDGE_ADDRESS": BRIDGE_ADDRESS,
           "PA_CM_BRIDGE_PORT": BRIDGE_PORT, "PA_RUN_ID": f"bootstrap-cfmeet-{TS}", "PA_HOST_ROOT": HOSTROOT, "PA_CONFIG_ROOT": CONFIG,
           "PA_BRIDGE_CONTAINER": KARRYAM_BRIDGE_CONTAINER, "PA_BRIDGE_ADDRESS": KARRYAM_BRIDGE_ADDRESS}
    r = subprocess.run(["bash", ops, "prepare-host"], stdin=subprocess.DEVNULL, env=env)
    if r.returncode != 0:
        problems.append(f"prepare-host exited {r.returncode} (see its PA_CHECK lines above)")

    info("\n--- verification ---")
    # The modes pa-staging-ops.sh accepts: env files 0600/0640 uid 0, secret
    # dirs 0750 root:<gid>, secret files 0440/0640 (no world bits, no group write).
    def expect(path, uid, gid, mode, kind="f"):
        allowed = {0o440: (0o440, 0o640), 0o600: (0o600, 0o640)}.get(mode, (mode,)) if kind == "f" else (mode,)
        try:
            st = os.lstat(path)
        except FileNotFoundError:
            problems.append(f"{path} missing"); say("FAIL", path, "missing"); return
        good = (stat.S_ISDIR(st.st_mode) if kind == "d" else stat.S_ISREG(st.st_mode)) and mode_ok(st, uid, gid, allowed)
        say("OK" if good else "FAIL", path + ("/" if kind == "d" else ""), f"{stat.S_IMODE(st.st_mode):04o} {st.st_uid}:{st.st_gid}, want {mode:04o} {uid}:{gid}")
        if not good:
            problems.append(f"{path} owner/mode")
    expect(ENV_FILE, UID, G["root"], 0o600)
    expect(MIGRATE_FILE, UID, G["root"], 0o600)
    expect(CM_SEC, UID, G["cm"], 0o750, "d")
    for name in sorted(os.listdir(CM_SEC)):
        if name in BRIDGE_REQUIRED + BRIDGE_OPTIONAL + ["hq-service-keys.json", "delegation-keys.json", "manifest-signer.pem", "cursor-key"]:
            expect(f"{CM_SEC}/{name}", UID, G["cm"], 0o440)
    expect(CM_DB_SEC, UID, G["pg"], 0o750, "d")
    expect(PG_PASSWORD, UID, G["pg"], 0o440)
    expect(f"{PIC_SEC}/{SIGNER_PUB}", UID, G["pic"], 0o440)
    expect(f"{HOSTROOT}/run/cfmeet-admin", CM_UID, G["cm"] if TEST else 10003, 0o750, "d")
    for name, (subnet, gw) in NETWORKS.items():
        r = run(["docker", "network", "inspect", "-f", "{{.Internal}}|{{range .IPAM.Config}}{{.Subnet}}|{{.Gateway}}{{end}}", name], check=False)
        got = r.stdout.decode().strip()
        parts = got.split("|") if r.returncode == 0 else []
        good = len(parts) == 3 and parts[0] == "true" and parts[1] == subnet and parts[2] in (gw, "")
        say("OK" if good else "FAIL", f"network {name}", f"internal={parts[0] if parts else '?'} subnet={parts[1] if len(parts) > 1 else '?'} gateway={parts[2] if len(parts) > 2 else '?'}; want internal=true {subnet} gateway {gw}" if r.returncode == 0 else "not created")
        if not good:
            problems.append(f"network {name}")

    # HQ-side Bridge credential rotation agent (separate installer, optional).
    installer = CHECKOUT + "/infrastructure/product-admin/staging/bridge-credentials/install.sh"
    info("\n--- Bridge credential rotation agent ---")
    if not os.path.isfile(installer):
        info(f"SKIPPED    {installer} does not exist in this checkout yet")
    elif TEST:
        info(f"SKIPPED    {installer} (test root: the installer is never run from a test)")
    else:
        r = subprocess.run(["bash", installer, "--checkout", CHECKOUT], stdin=subprocess.DEVNULL,
                           env={"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "HOME": "/root", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"})
        say("OK" if r.returncode == 0 else "FAIL", installer, f"exit {r.returncode}")
        if r.returncode != 0:
            problems.append(f"bridge-credentials/install.sh exited {r.returncode}")
    info("")
    if problems:
        info("RESULT: FILES WRITTEN, BUT: " + "; ".join(problems))
        info("Fix the above and re-run this script (idempotent: existing files are KEPT).")
        return 3
    info("RESULT: PASS. CF Meet Admin is provisioned on this host (every flag false, no commands).")
    info("PIC: the trust store changed, so a running PIC fails closed (TRUST_STORE_CHANGED) until it is restarted by the next deploy.")
    info("NEXT: deploy now. In GitHub Actions re-run the failed 'Product Admin staging operations' push run if its commit is still the")
    info("      staging head (Re-run all jobs), otherwise push the next commit to staging. Repository variables: leave")
    info("      PRODUCT_ADMIN_STAGING_AUTO_DEPLOY and PRODUCT_ADMIN_STAGING_CFMEET unset (or true), PRODUCT_ADMIN_CM_BRIDGE_MODE/ADDRESS/PORT")
    info("      unset (or same-host / 10.231.14.2 / 8460) and PRODUCT_ADMIN_CM_DENY_TARGETS unset.")
    info("      cf-staging-cfmeet-bridge now exists: CF Meet can attach cfmeet-admin-bridge-hq-relay at 10.231.14.2.")
    return 0

MODE = "host"
try:
    sys.exit(main())
except Refuse as exc:
    print(f"REFUSED: {exc}; nothing was changed", file=sys.stderr)
    sys.exit(1)
except (OSError, ValueError, KeyError, TypeError) as exc:
    print(f"REFUSED: unexpected {type(exc).__name__}" + (f" on {exc.filename}" if getattr(exc, 'filename', None) else "") + "; nothing was changed", file=sys.stderr)
    sys.exit(1)
PY
