#!/usr/bin/env python3
"""Root-owned staging release gate.

The deployment account may only ask: "check this release". The answer does not
depend on anything that account says. Every release brings an identity token
that GitHub signed, for a few minutes, for one job of staging.yml on the
staging branch. Its audience names the exact image digest. The gate then

  1. checks GitHub's signature, the repository, branch, workflow and commit;
  2. checks that the commit is still the head of staging;
  3. reads the migrations out of that image without starting it;
  4. checks every checksum, that no accepted migration was changed or removed,
     and that new SQL only adds to the schema (anything else needs a reviewed
     exception installed by root);
  5. runs the installed migration procedure: backup, restore check, rehearsal,
     one transaction per file, receipts, verification;
  6. records the accepted manifest, so later releases are checked against it.

Nothing here is updated by a release. Only the SQL files and the manifest come
from the image. Staging only.

  ca-staging-release-gate.py serve                 (systemd, one request)
  ca-staging-release-gate.py lint DIRECTORY REVIEWED    (CI, no changes)
"""
import base64
import hashlib
import importlib.util
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
STATE = os.environ.get("CA_GATE_STATE", "/var/lib/ca-staging-release-gate")
REPOSITORY = "CosmicforgeHealthnet/centralize-admin"
ISSUER = "https://token.actions.githubusercontent.com"
CLAIMS = {
    "iss": ISSUER,
    "repository": REPOSITORY,
    "repository_id": "1193466195",
    "repository_owner_id": "210897347",
    "ref": "refs/heads/staging",
    "ref_type": "branch",
    "environment": "staging",
    "runner_environment": "github-hosted",
    "workflow_ref": "%s/.github/workflows/staging.yml@refs/heads/staging" % REPOSITORY,
}
# GitHub writes the subject with names or, since 2026, with the permanent IDs of
# owner and repository as well. Both name this repository and environment only.
SUBJECTS = (
    "repo:%s:environment:staging" % REPOSITORY,
    "repo:%s@%s/%s@%s:environment:staging" % (REPOSITORY.split("/")[0], CLAIMS["repository_owner_id"], REPOSITORY.split("/")[1], CLAIMS["repository_id"]),
)
IMAGE = re.compile(r"ghcr\.io/cosmicforgehealthnet/admin-backend@sha256:([0-9a-f]{64})")
MIGRATIONS = "/app/prisma/manual-migrations"
FILE = re.compile(r"[0-9]{8}_[a-z0-9_]{1,100}\.sql")
MAX_REQUEST, MAX_FILE, MAX_TOTAL, SKEW = 16_384, 8_000_000, 40_000_000, 60


class Refused(Exception):
    """code is safe to show in the public workflow log."""

    def __init__(self, code, detail=""):
        super().__init__(detail or code)
        self.code = code


def module(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), os.path.join(HERE, name + ".py"))
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return loaded


# --- Identity -----------------------------------------------------------------
def b64(text):
    if not re.fullmatch(r"[A-Za-z0-9_-]+", text):
        raise Refused("IDENTITY_INVALID", "not base64url")
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def signing_keys():
    with urllib.request.urlopen(ISSUER + "/.well-known/jwks", timeout=20) as response:
        return json.loads(response.read(200_000))["keys"]


# RSASSA-PKCS1-v1_5 with SHA-256: the whole padded block must match.
def signed(message, signature, key):
    n, e = (int.from_bytes(b64(key[k]), "big") for k in ("n", "e"))
    size = (n.bit_length() + 7) // 8
    if size < 256 or e < 65537 or len(signature) != size:
        return False
    block = pow(int.from_bytes(signature, "big"), e, n).to_bytes(size, "big")
    info = bytes.fromhex("3031300d060960864801650304020105000420") + hashlib.sha256(message).digest()
    return block == b"\x00\x01" + b"\xff" * (size - len(info) - 3) + b"\x00" + info


def identity(token, digest, keys=None, now=None):
    parts = token.split(".")
    if len(parts) != 3:
        raise Refused("IDENTITY_INVALID", "not a token")
    try:
        header, claims = (json.loads(b64(p)) for p in parts[:2])
        signature = b64(parts[2])
    except (ValueError, UnicodeDecodeError) as error:
        raise Refused("IDENTITY_INVALID", "unreadable token") from error
    if header.get("alg") != "RS256":
        raise Refused("IDENTITY_INVALID", "algorithm")
    match = [k for k in (keys if keys is not None else signing_keys()) if k.get("kid") == header.get("kid") and k.get("kty") == "RSA"]
    if len(match) != 1 or not signed(".".join(parts[:2]).encode(), signature, match[0]):
        raise Refused("IDENTITY_INVALID", "signature")
    now = time.time() if now is None else now
    if not (isinstance(claims.get("exp"), int) and isinstance(claims.get("iat"), int)) or now > claims["exp"] + SKEW or now < claims["iat"] - SKEW or now < claims.get("nbf", 0) - SKEW:
        raise Refused("IDENTITY_EXPIRED", "outside its validity")
    for name, value in CLAIMS.items():
        if str(claims.get(name)) != value:
            raise Refused("IDENTITY_NOT_ALLOWED", "claim %s" % name)
    if claims.get("sub") not in SUBJECTS:
        raise Refused("IDENTITY_NOT_ALLOWED", "claim sub")
    if claims.get("event_name") not in ("push", "workflow_dispatch"):
        raise Refused("IDENTITY_NOT_ALLOWED", "event")
    if claims.get("aud") != "ca-staging-release:" + digest:
        raise Refused("IDENTITY_NOT_ALLOWED", "audience is another image")
    sha = claims.get("sha", "")
    if not re.fullmatch(r"[0-9a-f]{40}", sha) or claims.get("workflow_sha") != sha:
        raise Refused("IDENTITY_NOT_ALLOWED", "commit")
    return {"sha": sha, "run": str(claims.get("run_id", ""))[:20], "attempt": str(claims.get("run_attempt", ""))[:4]}


def staging_head():
    out = subprocess.run(["git", "ls-remote", "https://github.com/%s.git" % REPOSITORY, "refs/heads/staging"], capture_output=True, text=True, timeout=60, check=True, env={"PATH": os.environ["PATH"], "GIT_TERMINAL_PROMPT": "0", "HOME": "/nonexistent"}).stdout
    return out.split("\t")[0]


# --- Migrations in the image ----------------------------------------------------
def docker(*args, **kwargs):
    return subprocess.run(["docker", *args], check=True, capture_output=True, timeout=300, **kwargs).stdout


def extract(image, sha, target):
    """Copies the migration files out of an image that is never started."""
    label = docker("image", "inspect", "-f", '{{index .Config.Labels "org.opencontainers.image.revision"}}', image).decode().strip()
    if label != sha:
        raise Refused("IMAGE_COMMIT_MISMATCH", "image was built from another commit")
    container = docker("create", "--network", "none", image).decode().strip()
    try:
        data = docker("cp", "%s:%s/." % (container, MIGRATIONS), "-")
    finally:
        docker("rm", container)
    total = 0
    with tarfile.open(fileobj=io.BytesIO(data)) as archive:
        for member in archive:
            name = member.name[2:] if member.name.startswith("./") else member.name
            if name != "manifest.json" and not FILE.fullmatch(name):
                continue
            total += member.size
            if not member.isreg() or member.size > MAX_FILE or total > MAX_TOTAL:
                raise Refused("MIGRATION_FILES_UNSAFE", name)
            with open(os.path.join(target, name), "xb") as out:
                out.write(archive.extractfile(member).read().replace(b"\r", b""))


# --- Policy ----------------------------------------------------------------------
SINGLE = re.compile(r"'(?:[^']|'')*'")


def statements(sql):
    """Splits SQL into (statement with strings removed, function bodies)."""
    out, text, bodies, i = [], [], [], 0
    while i < len(sql):
        two, ch = sql[i:i + 2], sql[i]
        if two == "--":
            i = (sql.find("\n", i) + 1) or len(sql)
            text.append(" ")
        elif two == "/*":
            depth, i = 1, i + 2
            while depth:
                if i >= len(sql):
                    raise Refused("MIGRATION_SQL_UNREADABLE", "open comment")
                if sql[i:i + 2] == "/*": depth, i = depth + 1, i + 2
                elif sql[i:i + 2] == "*/": depth, i = depth - 1, i + 2
                else: i += 1
            text.append(" ")
        elif ch == "'":
            if text and re.search(r"(?:^|[^A-Za-z0-9_\"])[eE]$", "".join(text[-3:])):
                raise Refused("MIGRATION_SQL_NOT_ADDITIVE", "escape strings are not allowed")
            match = SINGLE.match(sql, i)
            if not match:
                raise Refused("MIGRATION_SQL_UNREADABLE", "open string")
            text.append("''")
            i = match.end()
        elif ch == '"':
            end = sql.find('"', i + 1)
            if end < 0:
                raise Refused("MIGRATION_SQL_UNREADABLE", "open name")
            text.append(sql[i:end + 1])
            i = end + 1
        elif ch == "$" and re.match(r"\$([A-Za-z_]\w*)?\$", sql[i:i + 64]):
            tag = re.match(r"\$([A-Za-z_]\w*)?\$", sql[i:i + 64]).group(0)
            end = sql.find(tag, i + len(tag))
            if end < 0:
                raise Refused("MIGRATION_SQL_UNREADABLE", "open body")
            bodies.append(sql[i + len(tag):end])
            text.append("$$")
            i = end + len(tag)
        elif ch == "\\":
            raise Refused("MIGRATION_SQL_NOT_ADDITIVE", "client commands are not allowed")
        elif ch == ";":
            out.append((" ".join("".join(text).split()), bodies))
            text, bodies, i = [], [], i + 1
        else:
            text.append(ch)
            i += 1
    if "".join(text).strip():
        out.append((" ".join("".join(text).split()), bodies))
    return [s for s in out if s[0]]


NAME = r'(?:"[^"]+"|[A-Za-z_]\w*)(?:\.(?:"[^"]+"|[A-Za-z_]\w*))?'
ADDITIVE = [re.compile(p, re.I) for p in (
    r"CREATE TABLE (?:IF NOT EXISTS )?%s \(.*\)" % NAME,
    r"ALTER TYPE %s ADD VALUE (?:IF NOT EXISTS )?''(?: (?:BEFORE|AFTER) '')?" % NAME,
    r"CREATE TYPE %s AS ENUM \(.*\)" % NAME,
    r"CREATE (?:UNIQUE )?INDEX (?:IF NOT EXISTS )?%s ON %s ?(?:USING (?:btree|gin|gist|hash|brin) ?)?\(.*" % (NAME, NAME),
    r"CREATE TRIGGER %s (?:BEFORE|AFTER) .* ON %s .*EXECUTE (?:FUNCTION|PROCEDURE) %s\(.*\)" % (NAME, NAME, NAME),
    r"CREATE FUNCTION %s ?\((?:(?!'').)*\) RETURNS (?:(?!'').)* AS \$\$(?:(?!'').)*" % NAME,
    r"COMMENT ON (?:TABLE|COLUMN|INDEX|CONSTRAINT|FUNCTION|TYPE) .* IS .*",
    r"SET (?:LOCAL )?(?:lock_timeout|statement_timeout) ?(?:=|TO) ?''",
)]
ALTER = re.compile(r"ALTER TABLE (?:ONLY )?(?:IF EXISTS )?%s (.*)" % NAME, re.I)
ADDED = re.compile(r"(?:ADD COLUMN (?:IF NOT EXISTS )?|ADD CONSTRAINT |ADD CHECK |ADD FOREIGN KEY |VALIDATE CONSTRAINT |ALTER COLUMN %s (?:SET DEFAULT |DROP NOT NULL$)).*" % NAME, re.I)
# Never in new SQL without a reviewed exception, wherever it stands.
NEVER = re.compile(r"\b(?:DROP\b(?! NOT NULL)|EXECUTE\b(?! (?:FUNCTION|PROCEDURE)\b)|LANGUAGE\b(?! (?:SQL|PLPGSQL)\b)|(?:TRUNCATE|DELETE|UPDATE|INSERT|MERGE|COPY|GRANT|REVOKE|SECURITY DEFINER|ALTER SYSTEM|CREATE (?:ROLE|USER|EXTENSION|SERVER|DATABASE|RULE|POLICY|LANGUAGE|EVENT)|ALTER (?:ROLE|USER|DATABASE|FUNCTION|DEFAULT)|OWNER TO|RENAME|DISABLE|DO|CALL|PERFORM|DBLINK\w*|LO_\w+|PG_\w+|SET_CONFIG|SET ROLE|SESSION AUTHORIZATION)\b)", re.I)


def split_actions(text):
    parts, depth, start = [], 0, 0
    for i, ch in enumerate(text):
        depth += (ch == "(") - (ch == ")")
        if ch == "," and depth == 0:
            parts.append(text[start:i].strip())
            start = i + 1
    return parts + [text[start:].strip()]


def additive(sql):
    """None when every statement only adds to the schema, else the reason."""
    try:
        found = statements(sql)
    except Refused as error:
        return str(error)
    for text, bodies in found:
        # "UPDATE"/"DELETE" name trigger events and foreign-key rules here.
        plain = re.sub(r"\bON (?:DELETE|UPDATE) (?:CASCADE|RESTRICT|NO ACTION|SET NULL|SET DEFAULT)", " ", text, flags=re.I)
        if re.match(r"CREATE TRIGGER", plain, re.I):
            plain = re.sub(r"\b(BEFORE|AFTER) (?:(?:INSERT|DELETE|TRUNCATE|UPDATE(?: OF [\w\", ]+)?|OR) )+ON ", r"\1 ON ", plain, flags=re.I)
        banned = NEVER.search(re.sub(r'"[^"]*"', '""', plain))
        if banned:
            return "%s in: %s" % (banned.group(0).strip().upper(), text[:80])
        for body in bodies:
            inner = NEVER.search(" ".join(s for s, _ in statements(body)) or body)
            if inner:
                return "%s in a function body" % inner.group(0).strip().upper()
        alter = ALTER.fullmatch(text)
        if alter and all(ADDED.fullmatch(a) for a in split_actions(alter.group(1))):
            continue
        if not any(p.fullmatch(text) for p in ADDITIVE):
            return "statement is not on the additive list: %s" % text[:80]
    return None


def entries(manifest):
    return [(m["order"], m["file"], m["sha256"]) for m in manifest["migrations"]]


def policy(directory, accepted, reviewed):
    """Checks a release's migrations. Returns (manifest sha256, new orders)."""
    path = os.path.join(directory, "manifest.json")
    try:
        with open(path, "rb") as handle:
            raw = handle.read()
        manifest = json.loads(raw)
        window = module("ca-manual-migration-window").window(manifest, "staging")
        listed = entries(manifest)
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise Refused("MANIFEST_INVALID", str(error)) from error
    for order, file, sha in listed:
        try:
            with open(os.path.join(directory, file), "rb") as handle:
                got = hashlib.sha256(handle.read()).hexdigest()
        except OSError:
            got = "missing"
        if got != sha and (order, file, sha) in window:
            raise Refused("MIGRATION_CHECKSUM_MISMATCH", file)
    now, before = {o: (f, s) for o, f, s in listed}, {o: (f, s) for o, f, s in entries(accepted)}
    if len(now) != len(listed):
        raise Refused("MANIFEST_INVALID", "duplicate order")
    changed = [o for o in sorted(before) if now.get(o) != before[o]]
    if changed:
        raise Refused("ACCEPTED_MIGRATION_CHANGED", "orders %s differ from the accepted history" % changed[:5])
    known = {(f, s) for _, f, s in entries(reviewed)}
    fresh = [o for o in sorted(now) if o not in before]
    if fresh and before and fresh[0] != max(before) + 1:
        raise Refused("MANIFEST_INVALID", "new orders do not follow the accepted history")
    for order in fresh:
        file, sha = now[order]
        if (file, sha) in known:
            continue
        with open(os.path.join(directory, file), encoding="utf-8") as handle:
            reason = additive(handle.read())
        if reason:
            raise Refused("MIGRATION_NEEDS_REVIEW", "%s: %s" % (file, reason))
    return hashlib.sha256(raw).hexdigest(), fresh


# --- Service ----------------------------------------------------------------------
def load(path, default=None):
    try:
        with open(path, encoding="utf-8") as handle:
            return json.load(handle)
    except FileNotFoundError:
        if default is None:
            raise
        return default


def store(path, value):
    temporary = path + ".new"
    with open(temporary, "w", encoding="utf-8") as handle:
        json.dump(value, handle, indent=1)
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(temporary, path)


def log(text):
    print(text, file=sys.stderr, flush=True)


def check(request, keys=None, head=staging_head):
    image, token = request.get("image"), request.get("token")
    match = IMAGE.fullmatch(image) if isinstance(image, str) else None
    if not match or not isinstance(token, str) or set(request) != {"image", "token"}:
        raise Refused("REQUEST_INVALID")
    who = identity(token, match.group(1), keys=keys)
    log("release %s image %s run %s" % (who["sha"], match.group(1), who["run"]))
    if head() != who["sha"]:
        raise Refused("RELEASE_SUPERSEDED", "staging has moved on")
    os.makedirs(os.path.join(STATE, "receipts"), mode=0o700, exist_ok=True)
    work = tempfile.mkdtemp(prefix="release-", dir=STATE)
    try:
        extract(image, who["sha"], work)
        accepted = load(os.path.join(STATE, "accepted.json"), {"migrations": []})
        manifest, fresh = policy(work, accepted, load(os.path.join(HERE, "reviewed.json")))
        for name in ("ca-manual-migration-window.py", "ca-verification-reconcile.py"):
            shutil.copy(os.path.join(HERE, name), work)
        log("manifest %s accepted; new orders %s" % (manifest, fresh or "none"))
        run = subprocess.run(["bash", os.path.join(HERE, "ca-mail-staging-ops.sh"), "--migrate-apply"], stdin=subprocess.DEVNULL, stdout=sys.stderr, stderr=sys.stderr, timeout=1500, check=False, env={
            "PATH": os.environ["PATH"], "HOME": "/root", "CA_MAIL_BUNDLE_DIR": work, "CA_MIGRATION_SOURCE": work, "CA_RECONCILE_VERIFICATION": "true"})
        if run.returncode:
            raise Refused("MIGRATION_FAILED", "exit %d; see the run directory" % run.returncode)
        receipt = {"commit": who["sha"], "image": match.group(1), "manifest": manifest, "newOrders": fresh, "workflowRun": who["run"], "attempt": who["attempt"], "verifiedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
        store(os.path.join(STATE, "receipts", "%s-%s.json" % (who["sha"], who["run"])), receipt)
        store(os.path.join(STATE, "accepted.json"), load(os.path.join(work, "manifest.json")))
        return "VERIFIED %s %s %s" % (who["sha"], match.group(1), manifest)
    finally:
        shutil.rmtree(work, ignore_errors=True)


def serve():
    os.umask(0o077)
    if os.geteuid() != 0:
        raise SystemExit("run as root")
    try:
        signal_line = sys.stdin.buffer.readline(MAX_REQUEST + 1)
        if len(signal_line) > MAX_REQUEST or not signal_line.endswith(b"\n"):
            raise Refused("REQUEST_INVALID")
        try:
            request = json.loads(signal_line)
        except ValueError as error:
            raise Refused("REQUEST_INVALID") from error
        if not isinstance(request, dict):
            raise Refused("REQUEST_INVALID")
        answer = check(request)
    except Refused as error:
        log("refused %s: %s" % (error.code, error))
        # New SQL is public in the repository, and a refused claim is only
        # named, so these reasons may be shown.
        answer = "REFUSED %s%s" % (error.code, " " + re.sub(r"[^ -~]", " ", str(error))[:200] if error.code in ("MIGRATION_NEEDS_REVIEW", "ACCEPTED_MIGRATION_CHANGED", "MANIFEST_INVALID", "IDENTITY_NOT_ALLOWED") else "")
    except Exception as error:  # every other fault refuses the release
        log("failed: %s" % type(error).__name__)
        answer = "REFUSED GATE_UNAVAILABLE"
    sys.stdout.write(answer + "\n")
    sys.stdout.flush()


def lint(manifest_dir, reviewed):
    manifest, fresh = policy(manifest_dir, load(reviewed), load(reviewed))
    print("manifest %s: %d migrations after the reviewed history, all additive" % (manifest, len(fresh)))


if __name__ == "__main__":
    if sys.argv[1:] == ["serve"]:
        serve()
    elif len(sys.argv) == 4 and sys.argv[1] == "lint":
        try:
            lint(sys.argv[2], sys.argv[3])
        except Refused as error:
            raise SystemExit("REFUSED %s: %s" % (error.code, error)) from error
    else:
        raise SystemExit("usage: serve | lint DIRECTORY REVIEWED_MANIFEST")
