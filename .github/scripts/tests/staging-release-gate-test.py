"""The staging release gate: identity, policy and SQL rules. No host, no network."""
import base64
import hashlib
import importlib.util
import json
import os
import pathlib
import shutil
import subprocess
import tempfile
import time
import unittest

HERE = pathlib.Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("gate", HERE.parent / "ca-staging-release-gate.py")
gate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)
REAL = HERE.parents[2] / "services/central-admin-api/prisma/manual-migrations"
SHA, DIGEST = "a" * 40, "d" * 64
b64 = lambda raw: base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


class Signer:
    def __init__(self, kid="k1"):
        self.dir = tempfile.mkdtemp()
        self.key = os.path.join(self.dir, "key.pem")
        subprocess.run(["openssl", "genpkey", "-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048", "-out", self.key], check=True, capture_output=True)
        modulus = subprocess.run(["openssl", "rsa", "-in", self.key, "-noout", "-modulus"], check=True, capture_output=True, text=True).stdout.split("=")[1].strip()
        self.jwk = {"kty": "RSA", "kid": kid, "n": b64(bytes.fromhex(modulus)), "e": b64(b"\x01\x00\x01")}
        self.kid = kid

    def token(self, header=None, **changes):
        now = int(time.time())
        claims = {**gate.CLAIMS, "sub": gate.SUBJECTS[0], "aud": "ca-staging-release:" + DIGEST, "sha": SHA, "workflow_sha": SHA, "event_name": "push", "iat": now, "nbf": now, "exp": now + 300, "run_id": "1", "run_attempt": "1", **changes}
        text = b64(json.dumps(header or {"alg": "RS256", "kid": self.kid}).encode()) + "." + b64(json.dumps(claims).encode())
        signature = subprocess.run(["openssl", "dgst", "-sha256", "-sign", self.key], input=text.encode(), check=True, capture_output=True).stdout
        return text + "." + b64(signature)


class Identity(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.signer, cls.other = Signer(), Signer()

    def refused(self, code, token, digest=DIGEST, keys=None):
        with self.assertRaises(gate.Refused) as caught:
            gate.identity(token, digest, keys=keys or [self.signer.jwk])
        self.assertEqual(caught.exception.code, code)

    def test_the_release_job_is_accepted(self):
        self.assertEqual(gate.identity(self.signer.token(), DIGEST, keys=[self.signer.jwk])["sha"], SHA)

    def test_both_subject_formats_name_only_this_environment(self):
        old = "repo:CosmicforgeHealthnet/centralize-admin:environment:staging"
        new = "repo:CosmicforgeHealthnet@210897347/centralize-admin@1193466195:environment:staging"
        self.assertEqual(set(gate.SUBJECTS), {old, new})
        for subject in (old, new):
            self.assertEqual(gate.identity(self.signer.token(sub=subject), DIGEST, keys=[self.signer.jwk])["sha"], SHA)
            for wrong in (subject.replace("staging", "production"), subject.replace("210897347", "1").replace("CosmicforgeHealthnet/", "Other/"), subject + "x", subject.replace("environment:staging", "ref:refs/heads/staging")):
                self.refused("IDENTITY_NOT_ALLOWED", self.signer.token(sub=wrong))
        self.refused("IDENTITY_NOT_ALLOWED", self.signer.token(sub=None))

    def test_every_pinned_claim_matters(self):
        for name in gate.CLAIMS:
            self.refused("IDENTITY_NOT_ALLOWED", self.signer.token(**{name: "another"}))
        for changes in ({"event_name": "pull_request"}, {"sha": "b" * 40}, {"workflow_sha": "b" * 40}, {"aud": "ca-staging-release:" + "e" * 64}, {"aud": ["ca-staging-release:" + DIGEST]}, {"sha": "main", "workflow_sha": "main"}):
            self.refused("IDENTITY_NOT_ALLOWED", self.signer.token(**changes))

    def test_production_and_other_branches_are_refused(self):
        self.refused("IDENTITY_NOT_ALLOWED", self.signer.token(ref="refs/heads/main"))
        self.refused("IDENTITY_NOT_ALLOWED", self.signer.token(environment="production"))

    def test_signature_and_algorithm(self):
        good = self.signer.token()
        self.refused("IDENTITY_INVALID", self.other.token())
        head, body, signature = good.split(".")
        changed = json.loads(gate.b64(body))
        changed["sha"] = "c" * 40
        self.refused("IDENTITY_INVALID", ".".join([head, b64(json.dumps(changed).encode()), signature]))
        for alg in ("none", "HS256", "RS512"):
            self.refused("IDENTITY_INVALID", self.signer.token(header={"alg": alg, "kid": "k1"}))
        self.refused("IDENTITY_INVALID", self.signer.token(header={"alg": "RS256", "kid": "unknown"}))
        for text in ("", "a.b", "a.b.c", good + ".x", good[:-8]):
            self.refused("IDENTITY_INVALID", text)

    def test_time(self):
        now = int(time.time())
        self.refused("IDENTITY_EXPIRED", self.signer.token(exp=now - 120))
        self.refused("IDENTITY_EXPIRED", self.signer.token(iat=now + 600))
        self.refused("IDENTITY_EXPIRED", self.signer.token(exp=None))


class Policy(unittest.TestCase):
    def setUp(self):
        self.dir = pathlib.Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.dir)
        for file in REAL.iterdir():
            if file.name == "manifest.json" or file.suffix == ".sql":
                (self.dir / file.name).write_bytes(file.read_bytes().replace(b"\r", b""))
        self.history = json.loads((self.dir / "manifest.json").read_text())
        self.last = max(m["order"] for m in self.history["migrations"])

    def write(self, manifest):
        (self.dir / "manifest.json").write_text(json.dumps(manifest))

    def add(self, sql, order=None, file="20300101_future_change.sql"):
        (self.dir / file).write_text(sql)
        manifest = json.loads((self.dir / "manifest.json").read_text())
        manifest["migrations"].append({"order": order or self.last + 1, "file": file, "sha256": hashlib.sha256(sql.encode()).hexdigest()})
        self.write(manifest)

    def refused(self, code, accepted=None):
        with self.assertRaises(gate.Refused) as caught:
            gate.policy(str(self.dir), accepted or self.history, self.history)
        self.assertEqual(caught.exception.code, code, caught.exception)

    def test_the_current_release(self):
        self.assertEqual(gate.policy(str(self.dir), self.history, self.history)[1], [])
        # First run after installation: the whole history is reviewed.
        self.assertEqual(len(gate.policy(str(self.dir), {"migrations": []}, self.history)[1]), self.last)

    def test_a_future_additive_migration_needs_no_host_change(self):
        self.add('CREATE TABLE "future_things" ("id" UUID PRIMARY KEY, "note" TEXT NOT NULL DEFAULT \'none\');\nCREATE INDEX "IX_future" ON "future_things"("note");\nALTER TABLE "future_things" ADD COLUMN "more" INTEGER;\n')
        self.assertEqual(gate.policy(str(self.dir), self.history, self.history)[1], [self.last + 1])

    def test_a_change_to_existing_data_needs_a_reviewed_exception(self):
        self.add('ALTER TABLE "admin_users" DROP COLUMN "name";\n')
        self.refused("MIGRATION_NEEDS_REVIEW")
        approved = json.loads((self.dir / "manifest.json").read_text())
        self.assertEqual(gate.policy(str(self.dir), self.history, approved)[1], [self.last + 1])

    def test_history_cannot_change_or_shrink(self):
        manifest = json.loads(json.dumps(self.history))
        manifest["migrations"] = [m for m in manifest["migrations"] if m["order"] != self.last]
        self.write(manifest)
        self.refused("ACCEPTED_MIGRATION_CHANGED")
        entry = self.history["migrations"][-1]
        changed = (self.dir / entry["file"]).read_text() + "\n-- changed\n"
        (self.dir / entry["file"]).write_text(changed)
        manifest = json.loads(json.dumps(self.history))
        manifest["migrations"][-1]["sha256"] = hashlib.sha256(changed.encode()).hexdigest()
        self.write(manifest)
        self.refused("ACCEPTED_MIGRATION_CHANGED")

    def test_files_must_match_the_manifest(self):
        entry = self.history["migrations"][-1]
        with open(self.dir / entry["file"], "a") as handle:
            handle.write("-- tampered\n")
        self.refused("MIGRATION_CHECKSUM_MISMATCH")
        (self.dir / entry["file"]).unlink()
        self.refused("MIGRATION_CHECKSUM_MISMATCH")

    def test_malformed_manifests(self):
        for text in ("{", "[]", '{"migrations":[{}]}'):
            (self.dir / "manifest.json").write_text(text)
            self.refused("MANIFEST_INVALID")
        self.write(self.history)
        self.add("SELECT 1;", order=self.last + 2)
        self.refused("MANIFEST_INVALID")

    def test_sql_rules(self):
        allowed = [
            'ALTER TABLE a ADD CONSTRAINT "FK" FOREIGN KEY (b) REFERENCES c (d) ON DELETE CASCADE ON UPDATE RESTRICT;', "ALTER TYPE \"Kind\" ADD VALUE IF NOT EXISTS 'X';",
            "CREATE FUNCTION f() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF OLD.a = NEW.a THEN RAISE EXCEPTION 'no'; END IF; RETURN NEW; END $$;",
            'CREATE TRIGGER t BEFORE UPDATE OR DELETE ON "a" FOR EACH ROW EXECUTE FUNCTION f();', "-- DROP TABLE a;\nCREATE TABLE a (b text DEFAULT 'DROP TABLE x; --');", "COMMENT ON TABLE a IS 'x';",
        ]
        for sql in allowed:
            self.assertIsNone(gate.additive(sql), sql)
        denied = [
            "DROP TABLE a;", "TRUNCATE a;", "DELETE FROM a;", "UPDATE a SET b = 1;", "INSERT INTO a VALUES (1);", "COPY a FROM PROGRAM 'id';", "\\! id", "CREATE TABLE a (b int);\n\\copy a from 'x'", "SELECT 1;",
            "DO $$ BEGIN END $$;", "DO LANGUAGE plpgsql $x$ BEGIN END $x$;", "GRANT ALL ON a TO PUBLIC;", "ALTER TABLE a OWNER TO b;", "ALTER TABLE a RENAME TO b;", "ALTER TABLE a ADD COLUMN b int, DROP COLUMN c;", "ALTER TABLE a ALTER COLUMN b TYPE int;",
            "ALTER TABLE a DISABLE TRIGGER ALL;", "CREATE TABLE a AS SELECT 1;", "CREATE INDEX i ON a (pg_read_file('/etc/passwd'));", "CREATE EXTENSION dblink;", "CREATE ROLE r SUPERUSER;", "ALTER SYSTEM SET x = 1;", "SET ROLE postgres;",
            "CREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $$ BEGIN EXECUTE 'DROP TABLE x'; END $$;", "CREATE FUNCTION f() RETURNS void LANGUAGE plpython3u AS $$ pass $$;", "CREATE FUNCTION f() RETURNS void LANGUAGE sql SECURITY DEFINER AS $$ SELECT 1 $$;",
            "CREATE FUNCTION f() RETURNS void LANGUAGE sql AS 'DROP TABLE x';", "CREATE OR REPLACE FUNCTION f() RETURNS void LANGUAGE sql AS $$ SELECT 1 $$;", "CREATE TABLE a (b text DEFAULT E'\\'');", "CREATE TABLE a (b text", "CREATE TABLE a (b text DEFAULT 'x", "/* open", "$$ open",
            "COMMIT;", "BEGIN;", "VACUUM;", "CREATE VIEW v AS SELECT 1;", "CREATE RULE r AS ON SELECT TO a DO INSTEAD NOTHING;", "ALTER TABLE a ENABLE ROW LEVEL SECURITY;", 'DROP/**/TABLE a;', "CREATE TABLE a (b int) ; DROP TABLE c",
        ]
        for sql in denied:
            self.assertIsNotNone(gate.additive(sql), sql)


if __name__ == "__main__":
    unittest.main()
