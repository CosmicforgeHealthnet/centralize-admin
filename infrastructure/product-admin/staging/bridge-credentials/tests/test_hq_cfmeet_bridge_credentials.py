"""HQ-side lifecycle tests for hq_cfmeet_bridge_credentials.py.

Throwaway CAs and keys in temp dirs (openssl CLI), a fake CF Meet agent that
answers over the real spool layout, and fake compose / readiness / probe
hooks whose probe checks the HQ files against what the fake CF Meet Bridge has
enrolled (so a wrong swap fails exactly like the real Bridge would). Covers
flows 1-5, overlap then retirement, rollback on probe failure for every flow,
byte-preserving env edits, modes/owners, the 90/180-day schedule, alert bands,
timeouts, backup/restore and that no secret is ever printed.

Run: python3 -m unittest discover -s infrastructure/product-admin/staging/bridge-credentials/tests -v
POSIX-only assertions (modes, ownership) skip on Windows.
"""

import base64
import datetime as dt
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
import uuid

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import hq_cfmeet_bridge_credentials as A  # noqa: E402

POSIX = os.name == "posix"
CLIENT_URI = "cf://staging/product-admin/cfmeet"


def have_openssl():
    try:
        return subprocess.run(["openssl", "version"], stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False).returncode == 0
    except OSError:
        return False


OPENSSL = have_openssl()


def ossl(*args, data=None):
    res = subprocess.run(["openssl"] + list(args), input=data, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False)
    if res.returncode != 0:
        raise RuntimeError("openssl " + args[0] + " failed: " + res.stderr.decode("utf-8", "replace")[:300])
    return res.stdout


def rd(path):
    with open(path, "rb") as f:
        return f.read()


def wr(path, data, mode=None):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        f.write(data)
    if mode is not None and POSIX:
        os.chmod(path, mode)


class Pki:
    """A root CA and intermediates, as the CF Meet side would hold them."""

    def __init__(self, d):
        self.d = d
        os.makedirs(d, exist_ok=True)
        self.root_key, self.root = self.self_signed("root", "cfmeet-admin-bridge-root")
        self.inter_key, self.inter = self.intermediate("inter1")

    def p(self, name):
        return os.path.join(self.d, name)

    def ec_key(self, name):
        key = ossl("genpkey", "-algorithm", "EC", "-pkeyopt", "ec_paramgen_curve:P-256", "-pkeyopt", "ec_param_enc:named_curve")
        wr(self.p(name + ".key"), key)
        return self.p(name + ".key")

    def self_signed(self, name, cn):
        key = self.ec_key(name)
        ossl("req", "-x509", "-new", "-key", key, "-subj", "/CN=" + cn, "-days", "3650", "-sha256",
             "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign,cRLSign", "-out", self.p(name + ".crt"))
        return key, self.p(name + ".crt")

    def sign(self, csr_pem, issuer_key, issuer_crt, ext, days, name):
        wr(self.p(name + ".csr"), csr_pem)
        wr(self.p(name + ".ext"), ext.encode("ascii"))
        ossl("x509", "-req", "-in", self.p(name + ".csr"), "-CA", issuer_crt, "-CAkey", issuer_key, "-set_serial", "0x" + uuid.uuid4().hex,
             "-days", str(days), "-sha256", "-extfile", self.p(name + ".ext"), "-out", self.p(name + ".crt"))
        return rd(self.p(name + ".crt"))

    def intermediate(self, name):
        key = self.ec_key(name)
        csr = ossl("req", "-new", "-key", key, "-subj", "/CN=cfmeet-admin-bridge-" + name)
        self.sign(csr, self.root_key, self.root, "basicConstraints=critical,CA:TRUE,pathlen:0\nkeyUsage=critical,keyCertSign,cRLSign\n", 1095, name)
        return key, self.p(name + ".crt")

    def server_cert(self, name, inter_key=None, inter_crt=None):
        key = self.ec_key(name)
        csr = ossl("req", "-new", "-key", key, "-subj", "/CN=admin-bridge.cfmeet.internal")
        return self.sign(csr, inter_key or self.inter_key, inter_crt or self.inter,
                         "subjectAltName=DNS:admin-bridge.cfmeet.internal\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n", 365, name)

    def client_cert(self, csr_pem, name):
        return self.sign(csr_pem, self.inter_key, self.inter,
                         "subjectAltName=URI:" + CLIENT_URI + "\nextendedKeyUsage=clientAuth\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature\n", 365, name)


def fp_of(pem):
    return A.cert_fingerprint(A.split_certs(pem)[0])


def ed_pub_hex(key_pem):
    return ossl("pkey", "-pubout", "-outform", "DER", data=key_pem)[-32:].hex()


class FakeCfMeet:
    """The CF Meet agent, as seen through the spool."""

    def __init__(self, world, pki):
        self.w = world
        self.pki = pki
        self.enrolled_clients = set()
        self.revoked = set()
        self.hmac = {}
        self.staff = {}
        self.flows = {}
        self.server_fp = None
        self.server_issuer_fp = fp_of(rd(pki.inter))
        self.pending_server = None
        self.received = []
        self.bundle = rd(pki.root) + rd(pki.inter)

    def write(self, mtype, mid, **fields):
        msg = {"v": 1, "id": mid, "type": mtype, "created_at": A.iso(self.w.hooks.now()), "from": "cfmeet"}
        msg.update(fields)
        wr(os.path.join(self.w.paths.inbox, mid + "." + mtype + ".json"), json.dumps(msg).encode("utf-8"))
        return msg

    def respond(self):
        out = self.w.paths.outbox
        done = os.path.join(out, "processed")
        os.makedirs(done, exist_ok=True)
        for name in sorted(n for n in os.listdir(out) if n.endswith(".json")):
            msg = json.loads(rd(os.path.join(out, name)))
            os.replace(os.path.join(out, name), os.path.join(done, name))
            self.received.append(msg["type"])
            getattr(self, "on_" + msg["type"].replace(".", "_").replace("-", "_"), lambda m: None)(msg)

    # HQ-initiated
    def on_client_cert_request(self, m):
        cert = self.pki.client_cert(m["csr_pem"].encode("ascii"), "client-" + m["id"][:8])
        fp = fp_of(cert)
        self.enrolled_clients.add(fp)
        self.flows[m["id"]] = ("client-cert", fp)
        self.write("client-cert.issued", m["id"], cert_pem=cert.decode("ascii"), chain_pem=rd(self.pki.inter).decode("ascii"),
                   ca_bundle_pem=self.bundle.decode("ascii"), fingerprint_sha256=fp, not_before="", not_after="")

    def on_hmac_request(self, m):
        secret_path = os.path.join(self.w.paths.spool_secrets, m["id"] + ".hmac")
        if not os.path.exists(secret_path):
            self.write("hmac.failed", m["id"], reason="SPOOL_SECRET_MISSING")
            return
        key = rd(secret_path)
        os.unlink(secret_path)
        self.hmac[m["kid"]] = key
        self.flows[m["id"]] = ("hmac", m["kid"])
        self.write("hmac.enrolled", m["id"], kid=m["kid"], sha256=hashlib.sha256(key).hexdigest())

    def on_staff_key_request(self, m):
        self.staff[m["kid"]] = m["public_key_hex"]
        self.flows[m["id"]] = ("staff-key", m["kid"])
        self.write("staff-key.enrolled", m["id"], kid=m["kid"])

    def revoke(self, kind, key_id):
        if kind == "client-cert":
            self.revoked.add(key_id)
        elif kind == "hmac":
            self.hmac.pop(key_id, None)
        else:
            self.staff.pop(key_id, None)

    def on_rotation_commit(self, m):
        self.revoke(m["old"]["kind"], m["old"]["key_id"])  # "commit + 24h", immediately in tests
        self.write("rotation.retired", m["id"])

    def on_rotation_abort(self, m):
        if m["id"] in self.flows:
            kind, new = self.flows[m["id"]]
            self.revoke(kind, new)
        self.write("rotation.aborted", m["id"])

    # CF Meet-initiated
    def start_server_rotation(self, inter_key=None, inter_crt=None, extra_bundle=b""):
        cert = self.pki.server_cert("server-" + uuid.uuid4().hex[:6], inter_key, inter_crt)
        mid = str(uuid.uuid4())
        self.pending_server = (mid, fp_of(cert), fp_of(rd(inter_crt or self.pki.inter)), self.server_fp, self.server_issuer_fp)
        self.write("server-pin.add", mid, fingerprint_sha256=fp_of(cert), ca_bundle_pem=(self.bundle + extra_bundle).decode("ascii"))
        return mid

    def on_server_pin_added(self, m):
        mid, new_fp, new_issuer, _, _ = self.pending_server
        self.server_fp, self.server_issuer_fp = new_fp, new_issuer
        self.write("verify.request", mid)

    def on_verify_failed(self, m):
        _, _, _, old_fp, old_issuer = self.pending_server
        self.server_fp, self.server_issuer_fp = old_fp, old_issuer
        self.write("server-cert.rolled-back", m["id"])

    def remove_old_pin(self):
        mid, _, _, old_fp, _ = self.pending_server
        self.write("server-pin.remove", mid, fingerprint_sha256=old_fp)
        return mid

    def ca_bundle_add(self, pem):
        mid = str(uuid.uuid4())
        self.write("ca-bundle.add", mid, ca_bundle_pem=pem.decode("ascii"))
        return mid

    def ca_bundle_remove(self, fp, mid=None):
        mid = mid or str(uuid.uuid4())
        self.write("ca-bundle.remove", mid, fingerprint_sha256=fp)
        return mid


class FakeHooks(A.Hooks):
    def __init__(self, paths, world):
        super().__init__(paths)
        self.w = world
        self.offset = dt.timedelta(0)
        self.base = A.utcnow() + dt.timedelta(seconds=120)
        self.recreates = 0
        self.probes = 0
        self.fail_probes = 0
        self.fail_recreates = 0
        self.owner_calls = []

    def now(self):
        # Frozen, slightly ahead of real time: certificates signed during the
        # test (notBefore = real signing time) are already valid.
        return self.base + self.offset

    def set_owner_mode(self, path, uid, gid, mode):
        self.owner_calls.append((os.path.basename(path), uid, gid, mode))
        if POSIX:
            os.chmod(path, mode)

    def recreate(self):
        self.recreates += 1
        if self.fail_recreates:
            self.fail_recreates -= 1
            return False, "RECREATE_FAILED"
        return True, "OK"

    def ready(self, timeout_s=0):
        return True, "OK"

    def probe(self):
        self.probes += 1
        if self.fail_probes:
            self.fail_probes -= 1
            return False, "PROBE_FAIL:FORCED"
        code = self.simulate()
        return code is None, code or "OK"

    def simulate(self):
        """What the CF Meet Bridge would say to the files HQ has in place."""
        cf = self.w.cf
        env = A.env_parse(rd(self.paths.env_file).decode("utf-8"))
        sec = lambda n: rd(os.path.join(self.paths.secrets_dir, n))  # noqa: E731
        if cf.hmac.get(env.get(A.ENV_SERVICE_KID)) != sec("bridge-hmac-key"):
            return "PROBE_FAIL:HMAC"
        if cf.staff.get(env.get(A.ENV_STAFF_KID)) != ed_pub_hex(sec("bridge-staff-ed25519.pem")):
            return "PROBE_FAIL:STAFF"
        cert = sec("bridge-client.pem")
        fp = fp_of(cert)
        if fp not in cf.enrolled_clients or fp in cf.revoked:
            return "PROBE_FAIL:CLIENT_CERT"
        if ossl("x509", "-noout", "-pubkey", data=cert).strip() != ossl("pkey", "-pubout", data=sec("bridge-client.key")).strip():
            return "PROBE_FAIL:CLIENT_KEY"
        pins = A.pin_list(env.get(A.ENV_PINS))
        if pins and cf.server_fp not in pins:
            return "PROBE_FAIL:TRANSPORT_SECURITY"
        if cf.server_issuer_fp not in {A.cert_fingerprint(c) for c in A.split_certs(sec("bridge-ca.pem"))}:
            return "PROBE_FAIL:TRANSPORT_SECURITY"
        return None


ENV_TEMPLATE = (
    "# CF Meet Admin staging configuration (test copy)\n"
    "CFMEET_ADMIN_ENABLED=true\n"
    "CFMEET_BRIDGE_ENABLED=true\n"
    "CFMEET_ADMIN_MARKET=NG-LAGOS\r\n"
    "# CFMEET_BRIDGE_SERVICE_KID=<HMAC key id enrolled at the Bridge>\n"
    "CFMEET_BRIDGE_CA_FILE=/run/secrets/cfmeet-admin/bridge-ca.pem\n"
    "CFMEET_BRIDGE_CLIENT_CERT_FILE=/run/secrets/cfmeet-admin/bridge-client.pem\n"
    "CFMEET_BRIDGE_CLIENT_KEY_FILE=/run/secrets/cfmeet-admin/bridge-client.key\n"
    "CFMEET_BRIDGE_CLIENT_URI=" + CLIENT_URI + "\n"
    "CFMEET_BRIDGE_SERVER_FINGERPRINTS={pins}\n"
    "CFMEET_BRIDGE_HMAC_KEY_FILE=/run/secrets/cfmeet-admin/bridge-hmac-key\n"
    "CFMEET_BRIDGE_SERVICE_KID=hq-cfmeet-hmac-2026-11\n"
    "CFMEET_BRIDGE_STAFF_PRIVATE_KEY_FILE=/run/secrets/cfmeet-admin/bridge-staff-ed25519.pem\n"
    "CFMEET_BRIDGE_STAFF_KID=hq-cfmeet-staff-2026-11\n"
    "CFMEET_ADMIN_ROLE_MAP={{\"cfmeet.ops.viewer\":\"hq.cfmeet.read\"}}\n"
    "CFMEET_BRIDGE_REVOKED_FINGERPRINTS=\n"
    "LAST_LINE_WITHOUT_NEWLINE=1"
)


class World:
    def __init__(self, tc):
        self.tmp = tempfile.mkdtemp(prefix="hq-bcr-test-")
        tc.addCleanup(shutil.rmtree, self.tmp, True)
        j = os.path.join
        env = {
            "ROTATION_ROOT": j(self.tmp, "spool"),
            "HQ_BCR_STATE_DIR": j(self.tmp, "state"),
            "HQ_BCR_LOG_DIR": j(self.tmp, "log"),
            "PA_CONFIG_ROOT": j(self.tmp, "etc"),
            "PA_HOST_ROOT": j(self.tmp, "srv"),
            "PA_BUNDLE": j(self.tmp, "bundle"),
            "HQ_BCR_BACKUP_KEY_FILE": j(self.tmp, "backup", "backup.key"),
        }
        self.paths = A.Paths(env)
        self.hooks = FakeHooks(self.paths, self)
        self.out = io.StringIO()
        self.pki = Pki(j(self.tmp, "cf-pki"))
        self.cf = FakeCfMeet(self, self.pki)
        self.secrets_seen = []
        self._seen_raw = set()
        self.bootstrap()

    def bootstrap(self):
        p = self.paths
        wr(p.images_env, b"PIC_IMAGE=x\nKARRYAM_ADMIN_IMAGE=y\nCFMEET_ADMIN_IMAGE=ghcr.io/x/cfmeet-admin@sha256:" + b"0" * 64 + b"\n")
        wr(p.backup_key, base64.b64encode(os.urandom(48)) + b"\n", 0o400)
        server = self.pki.server_cert("server-initial")
        self.cf.server_fp = fp_of(server)
        key_path = self.pki.ec_key("hq-client-initial")
        csr = ossl("req", "-new", "-sha256", "-key", key_path, "-subj", "/CN=" + A.SUBJECT_CN, "-addext", "subjectAltName=URI:" + CLIENT_URI, "-addext", "extendedKeyUsage=clientAuth")
        cert = self.pki.client_cert(csr, "hq-client-initial")
        self.cf.enrolled_clients.add(fp_of(cert))
        hmac_key = A.b64url_key()
        staff = ossl("genpkey", "-algorithm", "ED25519")
        self.cf.hmac["hq-cfmeet-hmac-2026-11"] = hmac_key
        self.cf.staff["hq-cfmeet-staff-2026-11"] = ed_pub_hex(staff)
        s = p.secrets_dir
        wr(os.path.join(s, "bridge-ca.pem"), self.cf.bundle, 0o440)
        wr(os.path.join(s, "bridge-client.pem"), cert, 0o440)
        wr(os.path.join(s, "bridge-client.key"), rd(key_path), 0o440)
        wr(os.path.join(s, "bridge-hmac-key"), hmac_key, 0o440)
        wr(os.path.join(s, "bridge-staff-ed25519.pem"), staff, 0o440)
        wr(os.path.join(s, "hq-service-keys.json"), b"{}", 0o440)
        wr(p.env_file, ENV_TEMPLATE.format(pins=self.cf.server_fp).encode("utf-8"), 0o600)
        # Deterministic schedule: HMAC and staff keys rotated yesterday.
        yesterday = A.iso(self.hooks.now() - dt.timedelta(days=1))
        wr(p.state_file, json.dumps({"rotated_at": {"hmac": yesterday, "staff-key": yesterday}}).encode("utf-8"))
        self.remember_secrets()

    def remember_secrets(self):
        """Secret tokens: private scalars (hex, base64, base64url) and HMAC keys."""
        files = []
        s = self.paths.secrets_dir
        for n in ("bridge-client.key", "bridge-hmac-key", "bridge-staff-ed25519.pem"):
            for f in (n, n + ".prev"):
                if os.path.exists(os.path.join(s, f)):
                    files.append(rd(os.path.join(s, f)))
        files.extend(self.cf.hmac.values())
        if os.path.isdir(self.paths.pending_dir):
            for dp, _, fns in os.walk(self.paths.pending_dir):
                for fn in fns:
                    files.append(rd(os.path.join(dp, fn)))
        for data in files:
            if data in self._seen_raw:
                continue
            self._seen_raw.add(data)
            if data.startswith(b"-----BEGIN"):
                text = ossl("pkey", "-noout", "-text", data=data).decode("ascii", "replace")
                hexs, grab = "", False
                for line in text.splitlines():
                    if line.startswith("priv:"):
                        grab = True
                        continue
                    if grab and line.startswith(" "):
                        hexs += line.strip().replace(":", "")
                    elif grab:
                        break
                raw = bytes.fromhex(hexs)
                if len(raw) < 32:
                    raise AssertionError("private scalar not parsed")
            else:
                raw = base64.urlsafe_b64decode(data.strip() + b"=" * (-len(data.strip()) % 4))
                self.secrets_seen.append(data.strip())
            self.secrets_seen.extend([raw.hex().encode(), base64.b64encode(raw).rstrip(b"="), base64.urlsafe_b64encode(raw).rstrip(b"=")])

    def agent(self):
        return A.Agent(self.paths, self.hooks, self.out)

    def run(self, **kw):
        a = self.agent()
        code = a.cmd_run(**kw)
        self.remember_secrets()
        return code, a

    def rotate(self, kind):
        a = self.agent()
        a.cmd_rotate_now(kind)
        self.remember_secrets()
        return a

    def status(self):
        return json.loads(rd(os.path.join(self.paths.status_dir, "hq.json")))

    def cred(self, name):
        return next(c for c in self.status()["credentials"] if c["name"] == name)

    def state(self):
        return json.loads(rd(self.paths.state_file))

    def sent(self):
        return list(self.cf.received)

    def env_text(self):
        return rd(self.paths.env_file).decode("utf-8")

    def secret(self, name):
        return rd(os.path.join(self.paths.secrets_dir, name))

    def snapshot(self):
        s = self.paths.secrets_dir
        return {n: rd(os.path.join(s, n)) for n in sorted(os.listdir(s)) if not n.endswith(".prev") and not n.startswith(".")} | {"env": rd(self.paths.env_file)}


@unittest.skipUnless(OPENSSL, "openssl CLI not available")
class Lifecycle(unittest.TestCase):
    def setUp(self):
        self.w = World(self)

    def assert_probe_ok(self):
        self.assertIsNone(self.w.hooks.simulate())

    # ---------------- shared spool layout ----------------
    def test_spool_layout_is_the_full_shared_layout_from_both_installers(self):
        # CF Meet's dry run refuses a spool missing any of these (its SPOOL_DIRS), so HQ
        # creates the whole layout too, whichever side installed first.
        cf_layout = ("hq-to-cfmeet", "hq-to-cfmeet/processed", "hq-to-cfmeet/rejected",
                     "cfmeet-to-hq", "cfmeet-to-hq/processed", "cfmeet-to-hq/rejected", "secrets")
        self.assertEqual(A.SPOOL_SUBDIRS, cf_layout)
        w = self.w
        shutil.rmtree(w.paths.rotation_root, ignore_errors=True)
        a = w.agent()
        a.ensure_spool()
        for d in cf_layout + ("status",):
            path = os.path.join(w.paths.rotation_root, *d.split("/"))
            self.assertTrue(os.path.isdir(path), d)
            if POSIX:
                self.assertEqual(os.stat(path).st_mode & 0o777, 0o755 if d == "status" else 0o700, d)
        installer = rd(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "install.sh")).decode("utf-8")
        loop = installer[installer.index("for d in hq-to-cfmeet"):]
        loop = loop[:loop.index("; do")]
        tokens = [t for t in re.split(r"[\s\\]+", loop) if t]
        self.assertEqual(tuple(tokens[3:]), cf_layout, "install.sh provisions the same layout")

    # ---------------- flow 1 ----------------
    def test_flow1_client_cert_overlap_then_retirement(self):
        w = self.w
        old_fp = fp_of(w.secret("bridge-client.pem"))
        old_key = w.secret("bridge-client.key")
        w.rotate("client-cert")
        self.assertEqual(w.cred("client-cert")["state"], "ROTATING")
        w.cf.respond()
        self.assertEqual(w.sent(), ["client-cert.request"])
        w.run()
        new_fp = fp_of(w.secret("bridge-client.pem"))
        self.assertNotEqual(new_fp, old_fp)
        self.assertNotEqual(w.secret("bridge-client.key"), old_key)
        self.assertEqual(len(A.split_certs(w.secret("bridge-client.pem"))), 2, "leaf + chain")
        self.assertEqual(w.hooks.recreates, 1)
        self.assert_probe_ok()
        # Overlap: both principals enrolled until CF Meet retires the old one.
        self.assertTrue({old_fp, new_fp} <= w.cf.enrolled_clients and not w.cf.revoked)
        w.cf.respond()
        self.assertEqual(w.sent()[-1], "rotation.commit")
        self.assertIn(old_fp, w.cf.revoked)
        self.assertTrue(os.path.exists(os.path.join(w.paths.secrets_dir, "bridge-client.key.prev")))
        w.run()
        self.assertFalse(os.path.exists(os.path.join(w.paths.secrets_dir, "bridge-client.key.prev")), "old private key removed after retirement")
        self.assertEqual(w.state()["pending"], {})
        c = w.cred("client-cert")
        self.assertEqual((c["state"], c["key_id"], c["last_rotation"]["result"]), ("OK", new_fp, "COMMITTED"))
        self.assertGreater(c["days_left"], 300)
        self.assert_probe_ok()
        self.assert_no_secret_printed()

    # ---------------- flow 2 ----------------
    def test_flow2_hmac_rotation_changes_only_the_service_kid(self):
        w = self.w
        before = w.env_text()
        old_key = w.secret("bridge-hmac-key")
        w.rotate("hmac")
        spool = os.listdir(w.paths.spool_secrets)
        self.assertEqual(len(spool), 1)
        if POSIX:
            self.assertEqual(os.stat(os.path.join(w.paths.spool_secrets, spool[0])).st_mode & 0o777, 0o400)
        w.cf.respond()
        self.assertEqual(os.listdir(w.paths.spool_secrets), [], "CF Meet deletes the spool secret after staging")
        w.run()
        kid = A.env_parse(w.env_text())[A.ENV_SERVICE_KID]
        self.assertRegex(kid, r"^hq-cfmeet-hmac-\d{8}$")
        self.assertNotEqual(w.secret("bridge-hmac-key"), old_key)
        self.assertEqual(set(w.cf.hmac), {"hq-cfmeet-hmac-2026-11", kid}, "overlap")
        self.assert_env_only_changed(before, w.env_text(), {A.ENV_SERVICE_KID})
        w.cf.respond()
        self.assertEqual(set(w.cf.hmac), {kid}, "old kid retired")
        w.run()
        self.assertEqual(w.cred("hmac")["state"], "OK")
        self.assertEqual(w.cred("hmac")["key_id"], kid)
        self.assert_probe_ok()
        self.assert_no_secret_printed()

    # ---------------- flow 3 ----------------
    def test_flow3_staff_key_rotation(self):
        w = self.w
        before = w.env_text()
        w.rotate("staff-key")
        w.cf.respond()
        w.run()
        kid = A.env_parse(w.env_text())[A.ENV_STAFF_KID]
        self.assertRegex(kid, r"^hq-cfmeet-staff-\d{8}$")
        self.assertEqual(w.cf.staff[kid], ed_pub_hex(w.secret("bridge-staff-ed25519.pem")))
        self.assert_env_only_changed(before, w.env_text(), {A.ENV_STAFF_KID})
        w.cf.respond()
        w.run()
        self.assertEqual(set(w.cf.staff), {kid})
        self.assert_probe_ok()
        self.assert_no_secret_printed()

    def test_same_day_rerotation_gets_a_fresh_kid(self):
        w = self.w
        kids = []
        for _ in range(2):
            w.rotate("hmac")
            w.cf.respond()
            w.run()
            w.cf.respond()
            w.run()
            kids.append(A.env_parse(w.env_text())[A.ENV_SERVICE_KID])
        self.assertNotEqual(kids[0], kids[1])
        self.assertTrue(kids[1].startswith(kids[0]) and kids[1].endswith("-2"))

    # ---------------- rollback for flows 1-3 ----------------
    def rollback_case(self, kind):
        w = self.w
        snap = w.snapshot()
        w.rotate(kind)
        w.cf.respond()
        w.hooks.fail_probes = 1
        w.run()
        self.assertEqual(w.snapshot(), snap, "files and env restored byte-for-byte")
        self.assertEqual(w.hooks.recreates, 2, "recreated with the new material, then again with the restored material")
        self.assertEqual(w.hooks.probes, 2)
        w.cf.respond()
        self.assertEqual(w.sent()[-1], "rotation.abort")
        self.assertEqual(w.cred(kind)["state"], "FAILED")
        self.assertIn("CFMEET_BRIDGE_CREDENTIAL_ROTATION_FAILED", [a["code"] for a in w.status()["alerts"]])
        w.run()
        self.assertEqual(w.state()["pending"], {})
        self.assert_probe_ok()
        self.assertEqual(os.listdir(os.path.join(w.paths.pending_dir)), [])
        self.assert_no_secret_printed()

    def test_rollback_client_cert(self):
        self.rollback_case("client-cert")

    def test_rollback_hmac(self):
        self.rollback_case("hmac")
        self.assertEqual(set(self.w.cf.hmac), {"hq-cfmeet-hmac-2026-11"}, "CF Meet revoked the NEW principal")

    def test_rollback_staff_key(self):
        self.rollback_case("staff-key")

    def test_rollback_when_recreate_fails(self):
        w = self.w
        snap = w.snapshot()
        w.rotate("hmac")
        w.cf.respond()
        w.hooks.fail_recreates = 1
        w.run()
        self.assertEqual(w.snapshot(), snap)
        w.cf.respond()
        self.assertEqual(w.sent()[-1], "rotation.abort")

    def test_rollback_verify_failure_raises_a_sticky_alert(self):
        w = self.w
        w.rotate("hmac")
        w.cf.respond()
        w.hooks.fail_probes = 2
        w.run()
        self.assertIn("CFMEET_BRIDGE_ROLLBACK_VERIFY_FAILED", [a["code"] for a in w.status()["alerts"]])
        w.cf.respond()
        w.run()
        self.assertNotIn("runtime_swap", w.state())
        self.assertNotIn("CFMEET_BRIDGE_ROLLBACK_VERIFY_FAILED", [a["code"] for a in w.status()["alerts"]])
        self.assertEqual(w.agent().cmd_probe(), 0)

    def test_invalid_issued_certificate_is_aborted_without_any_swap(self):
        w = self.w
        snap = w.snapshot()
        w.rotate("client-cert")
        out = w.paths.outbox
        name = [n for n in os.listdir(out) if n.endswith(".json")][0]
        req = json.loads(rd(os.path.join(out, name)))
        os.unlink(os.path.join(out, name))
        other_key = w.pki.ec_key("intruder")
        csr = ossl("req", "-new", "-key", other_key, "-subj", "/CN=x", "-addext", "subjectAltName=URI:" + CLIENT_URI)
        cert = w.pki.client_cert(csr, "intruder")
        w.cf.flows[req["id"]] = ("client-cert", fp_of(cert))
        w.cf.write("client-cert.issued", req["id"], cert_pem=cert.decode("ascii"), chain_pem=rd(w.pki.inter).decode("ascii"),
                   ca_bundle_pem=w.cf.bundle.decode("ascii"), fingerprint_sha256=fp_of(cert))
        w.run()
        self.assertEqual(w.snapshot(), snap)
        self.assertEqual(w.hooks.recreates, 0)
        self.assertEqual(w.state()["failures"]["client-cert"]["reason"], "CLIENT_KEY_CERT_MISMATCH")
        w.cf.respond()
        self.assertEqual(w.sent()[-1], "rotation.abort")

    # ---------------- flow 4 ----------------
    def test_flow4_server_cert_add_verify_remove(self):
        w = self.w
        old = w.cf.server_fp
        before = w.env_text()
        w.cf.start_server_rotation()
        new = w.cf.pending_server[1]
        w.run()
        self.assertEqual(A.pin_list(A.env_parse(w.env_text())[A.ENV_PINS]), [old, new])
        self.assert_env_only_changed(before, w.env_text(), {A.ENV_PINS})
        w.cf.respond()
        self.assertEqual(w.sent(), ["server-pin.added"])
        self.assertEqual(w.cf.server_fp, new, "CF Meet swapped its server certificate")
        recreates = w.hooks.recreates
        w.run()
        self.assertEqual(w.hooks.recreates, recreates, "verify.request probes without recreating")
        w.cf.respond()
        self.assertEqual(w.sent()[-1], "verify.ok")
        w.cf.remove_old_pin()
        w.run()
        self.assertEqual(A.pin_list(A.env_parse(w.env_text())[A.ENV_PINS]), [new])
        w.cf.respond()
        self.assertEqual(w.sent()[-1], "server-pin.removed")
        self.assert_probe_ok()
        self.assertEqual(w.status()["last_rotation"]["result"], "PIN_REMOVED")

    def test_rollback_server_pin_add(self):
        w = self.w
        snap = w.snapshot()
        w.cf.start_server_rotation()
        w.hooks.fail_probes = 1
        w.run()
        self.assertEqual(w.snapshot(), snap)
        w.cf.respond()
        self.assertEqual(w.sent(), ["server-pin.failed"])
        self.assertIn("server-pin", [a.get("credential") for a in w.status()["alerts"]])

    def test_verify_failure_lets_cf_meet_roll_back(self):
        w = self.w
        old = w.cf.server_fp
        w.cf.start_server_rotation()
        w.run()
        w.cf.respond()
        w.hooks.fail_probes = 1
        w.run()
        w.cf.respond()
        self.assertEqual(w.sent()[-1], "verify.failed")
        self.assertEqual(w.cf.server_fp, old)
        w.run()
        self.assert_probe_ok()
        self.assertTrue(any(n.endswith("server-cert.rolled-back.json") for n in os.listdir(os.path.join(w.paths.inbox, "processed"))))

    def test_rollback_server_pin_remove_and_last_pin_refused(self):
        w = self.w
        w.cf.start_server_rotation()
        w.run()
        w.cf.respond()
        w.run()
        w.cf.respond()
        both = w.env_text()
        w.cf.remove_old_pin()
        w.hooks.fail_probes = 1
        w.run()
        self.assertEqual(w.env_text(), both)
        w.cf.respond()
        self.assertEqual(w.sent()[-1], "server-pin.failed")
        # Removing the only remaining pin would silently disable pinning.
        only = w.cf.server_fp
        env = A.env_set(w.env_text(), {A.ENV_PINS: only})
        wr(w.paths.env_file, env.encode("utf-8"))
        mid = str(uuid.uuid4())
        w.cf.write("server-pin.remove", mid, fingerprint_sha256=only)
        w.run()
        w.cf.respond()
        self.assertEqual(w.sent()[-1], "server-pin.failed")
        self.assertEqual(w.state()["last_rotation"]["server-pin"]["reason"], "LAST_PIN_REFUSED")

    def test_server_pin_add_without_pins_only_merges_the_ca_bundle(self):
        w = self.w
        wr(w.paths.env_file, A.env_set(w.env_text(), {A.ENV_PINS: ""}).encode("utf-8"))
        w.cf.start_server_rotation()
        w.run()
        self.assertEqual(A.env_parse(w.env_text())[A.ENV_PINS], "")
        w.cf.respond()
        self.assertEqual(w.sent(), ["server-pin.added"])

    def test_revoked_server_fingerprint_is_refused(self):
        w = self.w
        w.cf.start_server_rotation()
        new = w.cf.pending_server[1]
        wr(w.paths.env_file, w.env_text().replace("CFMEET_BRIDGE_REVOKED_FINGERPRINTS=\n", "CFMEET_BRIDGE_REVOKED_FINGERPRINTS=" + new + "\n").encode("utf-8"))
        w.run()
        w.cf.respond()
        self.assertEqual(w.sent(), ["server-pin.failed"])
        self.assertEqual(w.hooks.recreates, 0)

    # ---------------- flow 5 ----------------
    def test_flow5_intermediate_rotation(self):
        w = self.w
        inter2_key, inter2 = w.pki.intermediate("inter2")
        old_inter_fp = fp_of(rd(w.pki.inter))
        w.cf.ca_bundle_add(rd(w.pki.root) + rd(w.pki.inter) + rd(inter2))
        w.run()
        self.assertEqual(len(A.split_certs(w.secret("bridge-ca.pem"))), 3)
        w.cf.respond()
        self.assertEqual(w.sent(), ["ca-bundle.added"])
        # Removing the old intermediate while the server still chains to it fails and is rolled back.
        snap = w.snapshot()
        w.cf.ca_bundle_remove(old_inter_fp)
        w.run()
        self.assertEqual(w.snapshot(), snap)
        w.cf.respond()
        self.assertEqual(w.sent()[-1], "ca-bundle.failed")
        # New server certificate from the new intermediate (flow 4), then removal succeeds.
        w.cf.start_server_rotation(inter2_key, inter2)
        w.run()
        w.cf.respond()
        w.run()
        w.cf.respond()
        w.cf.remove_old_pin()
        w.run()
        w.cf.respond()
        w.cf.ca_bundle_remove(old_inter_fp)
        w.run()
        w.cf.respond()
        self.assertEqual(w.sent()[-1], "ca-bundle.removed")
        fps = [A.cert_fingerprint(c) for c in A.split_certs(w.secret("bridge-ca.pem"))]
        self.assertNotIn(old_inter_fp, fps)
        self.assertEqual(len(fps), 2)
        self.assert_probe_ok()

    def test_ca_bundle_add_refuses_a_non_ca_certificate(self):
        w = self.w
        leaf = w.pki.server_cert("leaf-not-ca")
        w.cf.ca_bundle_add(leaf)
        w.run()
        w.cf.respond()
        self.assertEqual(w.sent(), ["ca-bundle.failed"])
        self.assertEqual(w.state()["last_rotation"]["ca-bundle"]["reason"], "CA_BUNDLE_NOT_A_CA")

    # ---------------- schedule, status, timeouts ----------------
    def test_schedule_due_logic_90_and_180_days(self):
        w = self.w
        a = w.agent()
        a.load_state()
        ctx = a.inspect()
        days_left = next(c for c in a.credentials(ctx) if c["name"] == "client-cert")["days_left"]
        self.assertEqual(a.due_kinds(ctx), [])
        w.hooks.offset = dt.timedelta(days=days_left - 91)
        self.assertNotIn("client-cert", a.due_kinds(ctx))
        w.hooks.offset = dt.timedelta(days=days_left - 90)
        self.assertIn("client-cert", a.due_kinds(ctx))
        w.hooks.offset = dt.timedelta(0)
        now = w.hooks.now()
        for kind, period in (("hmac", 90), ("staff-key", 180)):
            a.state["rotated_at"][kind] = A.iso(now - dt.timedelta(days=period - 1))
            self.assertNotIn(kind, a.due_kinds(ctx))
            a.state["rotated_at"][kind] = A.iso(now - dt.timedelta(days=period))
            self.assertIn(kind, a.due_kinds(ctx))
            c = next(c for c in a.credentials(ctx) if c["name"] == kind)
            self.assertEqual((c["state"], c["days_left"]), ("DUE", 90))
            a.state["failures"][kind] = {"at": A.iso(now - dt.timedelta(days=1)), "reason": "X"}
            self.assertNotIn(kind, a.due_kinds(ctx), "backoff after a failure")
            a.state["failures"][kind] = {"at": A.iso(now - dt.timedelta(days=4)), "reason": "X"}
            self.assertIn(kind, a.due_kinds(ctx))

    def test_scheduled_run_initiates_due_rotations(self):
        w = self.w
        st = w.state()
        st["rotated_at"]["hmac"] = A.iso(w.hooks.now() - dt.timedelta(days=91))
        wr(w.paths.state_file, json.dumps(st).encode("utf-8"))
        w.run()
        w.cf.respond()
        self.assertEqual(w.sent(), ["hmac.request"])
        w.run()
        w.cf.respond()
        w.run()
        self.assertEqual(w.cred("hmac")["state"], "OK")
        self.assertGreaterEqual(w.cred("hmac")["days_left"], 179)

    def test_kid_dates_seed_the_schedule(self):
        w = self.w
        wr(w.paths.state_file, b"{}")
        a = w.agent()
        a.load_state()
        self.assertEqual(a.rotated_at("hmac", "hq-cfmeet-hmac-2026-11", None), dt.datetime(2026, 11, 1, tzinfo=dt.timezone.utc))
        self.assertEqual(a.rotated_at("hmac", "hq-cfmeet-hmac-20270215-3", None), dt.datetime(2027, 2, 15, tzinfo=dt.timezone.utc))

    def test_status_bands_and_alerts(self):
        self.assertEqual([A.band_for(d) for d in (95, 91, 90, 61, 60, 31, 30, 8, 7, 0, -2)], [None, None, 90, 90, 60, 60, 30, 30, 7, 7, 7])
        w = self.w
        st = w.state()
        st["rotated_at"]["staff-key"] = A.iso(w.hooks.now() - dt.timedelta(days=180 + 90 - 25))
        st["failures"] = {"staff-key": {"at": A.iso(w.hooks.now()), "reason": "X"}}
        wr(w.paths.state_file, json.dumps(st).encode("utf-8"))
        w.run()
        doc = w.status()
        self.assertEqual((doc["v"], doc["side"]), (1, "hq"))
        exp = [a for a in doc["alerts"] if a["code"] == "CFMEET_BRIDGE_CREDENTIAL_EXPIRING" and a["credential"] == "staff-key"]
        self.assertEqual((exp[0]["band"], exp[0]["days_left"]), (30, 25))
        self.assertTrue(any(a["code"] == "CFMEET_BRIDGE_CREDENTIAL_ROTATION_FAILED" and a["credential"] == "staff-key" for a in doc["alerts"]))
        names = {c["name"] for c in doc["credentials"]}
        self.assertEqual(names, {"client-cert", "hmac", "staff-key", "root-ca", "intermediate-ca"})
        for c in doc["credentials"]:
            self.assertEqual(set(c), {"name", "key_id", "not_after", "days_left", "next_rotation_due", "state", "last_rotation"})
            self.assertIn(c["state"], ("OK", "DUE", "ROTATING", "FAILED"))
        if POSIX:
            self.assertEqual(os.stat(os.path.join(w.paths.status_dir, "hq.json")).st_mode & 0o777, 0o644)
            self.assertEqual(os.stat(w.paths.status_dir).st_mode & 0o777, 0o755)
            self.assertEqual(os.stat(w.paths.rotation_root).st_mode & 0o777, 0o700)

    def test_response_timeout_aborts_and_cleans_up(self):
        w = self.w
        w.rotate("hmac")
        w.hooks.offset = dt.timedelta(days=8)
        w.run()
        self.assertEqual(os.listdir(w.paths.spool_secrets), [])
        self.assertEqual(w.state()["failures"]["hmac"]["reason"], "RESPONSE_TIMEOUT")
        self.assertEqual(w.cred("hmac")["state"], "FAILED")
        w.cf.respond()
        self.assertEqual(w.sent(), ["hmac.request", "rotation.abort"])
        w.run()
        self.assertEqual(w.state()["pending"], {})

    def test_inactive_bridge_defers_and_does_not_initiate(self):
        w = self.w
        wr(w.paths.env_file, w.env_text().replace("CFMEET_BRIDGE_ENABLED=true", "CFMEET_BRIDGE_ENABLED=false").encode("utf-8"))
        st = w.state()
        st["rotated_at"]["hmac"] = A.iso(w.hooks.now() - dt.timedelta(days=200))
        wr(w.paths.state_file, json.dumps(st).encode("utf-8"))
        w.cf.start_server_rotation()
        w.run()
        self.assertEqual([n for n in os.listdir(w.paths.outbox) if n.endswith(".json")], [])
        self.assertEqual(len([n for n in os.listdir(w.paths.inbox) if n.endswith(".json")]), 1, "message waits")
        self.assertIn("CFMEET_BRIDGE_AGENT_INACTIVE", [a["code"] for a in w.status()["alerts"]])
        with self.assertRaises(A.AgentError):
            w.agent().cmd_rotate_now("hmac")

    def test_invalid_unknown_and_duplicate_messages(self):
        w = self.w
        wr(os.path.join(w.paths.inbox, "garbage.json"), b"{not json")
        mid = str(uuid.uuid4())
        wr(os.path.join(w.paths.inbox, "spoof.json"), json.dumps({"v": 1, "id": mid, "type": "verify.request", "from": "hq"}).encode("utf-8"))
        w.cf.write("weird.thing", str(uuid.uuid4()))
        w.cf.write("verify.request", mid)
        w.run()
        rejected = sorted(os.listdir(os.path.join(w.paths.inbox, "rejected")))
        self.assertEqual(len(rejected), 3)
        probes = w.hooks.probes
        w.cf.write("verify.request", mid)
        w.run()
        w.cf.respond()
        self.assertEqual(w.sent(), ["verify.ok", "verify.ok"], "a retry gets the original answer")
        self.assertEqual(w.hooks.probes, probes, "a retry does not repeat the signed probe")

    def test_interrupted_swap_is_restored_before_processing(self):
        w = self.w
        agent = w.agent()
        agent.load_state()
        before = rd(w.paths.env_file)
        A.Swap(agent).write(w.paths.env_file, before + b"\nCFMEET_BRIDGE_ENABLED=false\n", (0, 0, 0o600))
        self.assertNotEqual(rd(w.paths.env_file), before)
        self.assertTrue(w.state()["runtime_swap"])
        w.run()
        self.assertEqual(rd(w.paths.env_file), before)
        self.assertNotIn("runtime_swap", w.state())
        self.assertGreater(w.hooks.recreates, 0)

    def test_dry_run_writes_nothing(self):
        w = self.w
        st = w.state()
        st["rotated_at"]["hmac"] = A.iso(w.hooks.now() - dt.timedelta(days=200))
        wr(w.paths.state_file, json.dumps(st).encode("utf-8"))
        before = rd(w.paths.state_file)
        w.cf.start_server_rotation()
        code, _ = w.run(dry_run=True)
        self.assertEqual(code, 0)
        self.assertFalse(os.path.exists(w.paths.outbox))
        self.assertFalse(os.path.exists(os.path.join(w.paths.status_dir, "hq.json")))
        self.assertFalse(os.path.exists(w.paths.audit))
        self.assertEqual(rd(w.paths.state_file), before)
        out = w.out.getvalue()
        self.assertIn('"plan": "initiate"', out)
        self.assertIn('"plan": "handle"', out)

    # ---------------- env, modes, backup ----------------
    def test_env_edits_preserve_every_other_byte(self):
        text = "A=1\r\n# CFMEET_BRIDGE_SERVICE_KID=old\nCFMEET_BRIDGE_SERVICE_KID=x\nB=2\nCFMEET_BRIDGE_SERVICE_KID=y\r\nTAIL=3"
        out = A.env_set(text, {A.ENV_SERVICE_KID: "new"})
        self.assertEqual(out, "A=1\r\n# CFMEET_BRIDGE_SERVICE_KID=old\nCFMEET_BRIDGE_SERVICE_KID=new\nB=2\nCFMEET_BRIDGE_SERVICE_KID=new\r\nTAIL=3")
        self.assertEqual(A.env_set("A=1", {A.ENV_STAFF_KID: "k"}), "A=1\nCFMEET_BRIDGE_STAFF_KID=k\n")
        with self.assertRaises(A.AgentError):
            A.env_set(text, {"CFMEET_ADMIN_DATABASE_URL": "x"})
        with self.assertRaises(A.AgentError):
            A.env_set(text, {A.ENV_PINS: "a\nEVIL=1"})

    @unittest.skipUnless(POSIX, "POSIX modes and ownership")
    def test_modes_and_owners_preserved(self):
        w = self.w
        s = w.paths.secrets_dir
        st = {n: os.stat(os.path.join(s, n)) for n in ("bridge-hmac-key", "bridge-staff-ed25519.pem")}
        env_st = os.stat(w.paths.env_file)
        w.rotate("hmac")
        w.cf.respond()
        w.rotate("staff-key")
        w.cf.respond()
        w.run()
        for n, before in st.items():
            after = os.stat(os.path.join(s, n))
            self.assertEqual(after.st_mode & 0o7777, 0o440, n)
            calls = [c for c in w.hooks.owner_calls if c[0].startswith("." + n + ".") and c[0].endswith(".tmp")]
            self.assertTrue(calls and all(c[1:] == (before.st_uid, before.st_gid, 0o440) for c in calls), n)
            self.assertEqual(os.stat(os.path.join(s, n + ".prev")).st_mode & 0o7777, 0o440)
        self.assertEqual(os.stat(w.paths.env_file).st_mode & 0o7777, 0o600)
        env_calls = [c for c in w.hooks.owner_calls if c[0].startswith(".cfmeet-admin.env.")]
        self.assertTrue(env_calls and all(c[1:] == (env_st.st_uid, env_st.st_gid, 0o600) for c in env_calls))
        self.assertEqual(os.stat(w.paths.state_file).st_mode & 0o777, 0o600)
        self.assertEqual(os.stat(w.paths.audit).st_mode & 0o777, 0o600)
        for dp, dns, fns in os.walk(w.paths.pending_dir):
            for fn in fns:
                self.assertEqual(os.stat(os.path.join(dp, fn)).st_mode & 0o077, 0, fn)

    def test_default_owner_for_new_secret_files_is_root_10003_0440(self):
        w = self.w
        a = w.agent()
        a.load_state()
        target = os.path.join(w.paths.secrets_dir, "new-file")
        A.Swap(a).write(target, b"x", (0, A.SECRET_GID, 0o440))
        call = [c for c in w.hooks.owner_calls if c[0].startswith(".new-file.")][-1]
        self.assertEqual(call[1:], (0, 10003, 0o440))

    def test_backup_restore_roundtrip_and_tamper_refused(self):
        w = self.w
        w.rotate("hmac")
        w.run()
        a = w.agent()
        a.load_state()
        path = a.backup()
        if POSIX:
            self.assertEqual(os.stat(path).st_mode & 0o777, 0o600)
        raw = rd(path)
        self.assertTrue(raw.startswith(b"HQBCR1\n"))
        for s in w.secrets_seen:
            self.assertNotIn(s, raw, "backup is encrypted")
        snap = w.snapshot()
        state = rd(w.paths.state_file)
        spool_secret = os.listdir(w.paths.spool_secrets)
        broken_key = os.path.join(w.paths.secrets_dir, "bridge-hmac-key")
        os.unlink(broken_key)  # the agent leaves it 0400; replace it rather than write through it
        wr(broken_key, b"broken")
        wr(w.paths.env_file, A.env_set(w.env_text(), {A.ENV_SERVICE_KID: "wrong-kid"}).encode("utf-8"))
        os.unlink(w.paths.state_file)
        shutil.rmtree(w.paths.spool_secrets)
        b = w.agent()
        b.load_state()
        self.assertGreater(b.restore(path), 5)
        self.assertEqual(w.snapshot(), snap)
        self.assertEqual(json.loads(rd(w.paths.state_file)), json.loads(state))
        self.assertEqual(os.listdir(w.paths.spool_secrets), spool_secret)
        bad = bytearray(raw)
        bad[-5] ^= 0x01
        wr(path + ".bad", bytes(bad))
        with self.assertRaises(A.AgentError) as e:
            b.restore(path + ".bad")
        self.assertEqual(e.exception.code, "BACKUP_TAMPERED_OR_WRONG_KEY")
        # The pending rotation still completes after the restore.
        w.cf.respond()
        w.run()
        w.cf.respond()
        w.run()
        self.assertEqual(w.cred("hmac")["state"], "OK")

    def test_scheduled_run_writes_a_daily_backup_and_cli_status(self):
        w = self.w
        w.run()
        backups = os.listdir(w.paths.backup_dir)
        self.assertEqual(len(backups), 1)
        w.run()
        self.assertEqual(len(os.listdir(w.paths.backup_dir)), 1, "at most one backup per 20 hours")
        buf = io.StringIO()
        a = A.Agent(w.paths, w.hooks, buf)
        self.assertEqual(A.main(["status"], agent=a), 0)
        doc = json.loads(buf.getvalue())
        self.assertEqual(doc["side"], "hq")
        self.assertEqual(A.main(["rotate-now", "--kind", "hmac"], agent=A.Agent(w.paths, w.hooks, buf)), 0)
        self.assertEqual(A.main(["rotate-now", "--kind", "hmac"], agent=A.Agent(w.paths, w.hooks, buf)), 1)
        self.assertIn("ROTATION_ALREADY_IN_PROGRESS", buf.getvalue())

    def test_audit_is_append_only_jsonl_without_secrets(self):
        w = self.w
        w.rotate("staff-key")
        w.cf.respond()
        w.run()
        lines = rd(w.paths.audit).decode("utf-8").splitlines()
        self.assertGreater(len(lines), 5)
        events = [json.loads(line)["event"] for line in lines]
        for e in ("rotation.initiated", "message.received", "swap.applied", "runtime.recreate", "runtime.probe", "rotation.committed"):
            self.assertIn(e, events)
        self.assert_no_secret_printed()

    # ---------------- helpers ----------------
    def assert_env_only_changed(self, before, after, keys):
        b, a = before.splitlines(keepends=True), after.splitlines(keepends=True)
        self.assertEqual(len(b), len(a))
        for lb, la in zip(b, a):
            if lb != la:
                self.assertIn(lb.split("=", 1)[0], keys)
                self.assertEqual(lb[len(lb.rstrip("\r\n")):], la[len(la.rstrip("\r\n")):], "line ending kept")

    def assert_no_secret_printed(self):
        w = self.w
        w.remember_secrets()
        texts = [w.out.getvalue().encode("utf-8")]
        for path in (w.paths.audit, os.path.join(w.paths.status_dir, "hq.json"), w.paths.state_file):
            if os.path.exists(path):
                texts.append(rd(path))
        for root in (w.paths.outbox, w.paths.inbox):
            for dp, _, fns in os.walk(root):
                for fn in fns:
                    texts.append(rd(os.path.join(dp, fn)))
        blob = b"\n".join(texts)
        self.assertGreater(len(w.secrets_seen), 6)
        leaked = [c for c in w.secrets_seen if c in blob]
        self.assertEqual(leaked, [], "secret material printed, audited or messaged")


class Pure(unittest.TestCase):
    def test_pin_list_normalizes(self):
        self.assertEqual(A.pin_list(" AA:bb ,aabb,, cc "), ["aabb", "cc"])
        self.assertEqual(A.pin_list(""), [])

    def test_reason_codes_are_sanitized(self):
        self.assertEqual(A.reason_code("bad thing\nline2"), "BAD_THING_LINE2")
        self.assertEqual(len(A.reason_code("x" * 500)), 120)

    def test_paths_follow_the_environment(self):
        p = A.Paths({"ROTATION_ROOT": "/r", "PA_CONFIG_ROOT": "/c", "PA_HOST_ROOT": "/h", "PA_BUNDLE": "/b"})
        self.assertEqual(p.inbox.replace("\\", "/"), "/r/cfmeet-to-hq")
        self.assertEqual(p.env_file.replace("\\", "/"), "/c/cfmeet-admin.env")
        self.assertEqual(p.secrets_dir.replace("\\", "/"), "/c/secrets/cfmeet-admin")
        self.assertEqual(p.images_env.replace("\\", "/"), "/h/release/images.env")
        self.assertEqual(p.compose_file.replace("\\", "/"), "/b/infrastructure/product-admin/staging/docker-compose.yml")
        d = A.Paths({})
        self.assertEqual(d.rotation_root, "/var/lib/cfmeet-bridge-rotation")
        self.assertEqual(d.audit.replace("\\", "/"), "/var/log/hq-cfmeet-bridge-credentials/audit.jsonl")

    def test_real_recreate_uses_the_staging_compose_invocation(self):
        calls = []
        tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, tmp, True)
        paths = A.Paths({"PA_HOST_ROOT": tmp, "PA_BUNDLE": "/opt/b", "PA_CONFIG_ROOT": "/etc/cs"})
        wr(paths.images_env, b"CFMEET_ADMIN_IMAGE=ghcr.io/x/cfmeet-admin@sha256:" + b"1" * 64 + b"\n")
        orig = A.subprocess.run

        class R:
            returncode = 0
            stdout = b'{"probe":"cfmeet-bridge","result":"FAIL","health":"TRANSPORT_SECURITY","capabilities":"BRIDGE_UNAVAILABLE","feed":"NOT_ENABLED"}\n'

        def fake_run(cmd, **kw):
            calls.append((cmd, kw.get("env", {}).get("PA_CONFIG_ROOT")))
            return R()

        A.subprocess.run = fake_run
        try:
            h = A.Hooks(paths)
            self.assertEqual(h.recreate(), (True, "OK"))
            R.returncode = 1
            self.assertEqual(h.probe(), (False, "PROBE_FAIL:TRANSPORT_SECURITY:BRIDGE_UNAVAILABLE:NOT_ENABLED"))
        finally:
            A.subprocess.run = orig
        cmd, cfg = calls[0]
        self.assertEqual(cmd[:4], ["docker", "compose", "--project-name", "cf-product-admin-staging"])
        self.assertEqual(cmd[4:6], ["--env-file", paths.images_env])
        self.assertEqual(cmd[6:8], ["-f", paths.compose_file])
        self.assertEqual(cmd[8:], ["--profile", "cfmeet", "up", "-d", "--force-recreate", "cfmeet-admin", "cfmeet-admin-worker"])
        self.assertEqual(cfg, "/etc/cs")
        self.assertEqual(calls[1][0], ["docker", "exec", "cf-product-admin-staging-cfmeet-admin-1", "node", "scripts/bridge-probe.js"])


if __name__ == "__main__":
    unittest.main()
