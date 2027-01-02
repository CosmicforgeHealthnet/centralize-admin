# Product Admin services on the staging VPS (Sections 12.1–12.5)

Everything here is deployed **only** by
[`product-admin-staging-ops.yml`](../../../.github/workflows/product-admin-staging-ops.yml)
running [`release/pa-staging-ops.sh`](../release/pa-staging-ops.sh) on the host.
No coding agent connects to the VPS. Production, `main`, the Central Admin
API image, Mail and source-owned Karryam services are never touched.

| File | Purpose |
|---|---|
| [`network-policy.json`](network-policy.json) | Single source of truth: networks, members, sockets, allowed and forbidden flows, public ingress |
| [`docker-compose.yml`](docker-compose.yml) | Project `cf-product-admin-staging`: PIC, Karryam Admin, Stage A worker, DB-B |
| [`db-a-roles.sql`](db-a-roles.sql), [`db-b-roles.sql`](db-b-roles.sql) | Operator role templates for DB-A (HQ) and DB-B (Karryam Admin) |
| [`cfmeet-admin-db-roles.sql`](cfmeet-admin-db-roles.sql), [`cfmeet-admin.env.template`](cfmeet-admin.env.template) | CF Meet Admin database roles and configuration template (see [section 7](#7-cf-meet-admin-cfmeet)) |
| [`bootstrap-cfmeet-admin.sh`](bootstrap-cfmeet-admin.sh) | One-command, idempotent root bootstrap of the CF Meet Admin host files, PIC registration and `prepare-host` (see [section 7](#one-command-bootstrap)) |
| `*.env.template` | Sanitized configuration templates (no values) |
| [`../nginx/internal-deny.conf`](../nginx/internal-deny.conf) | Public-ingress guard to `include` in the API server block |
| [`../firewall/docker-user-rules.sh`](../firewall/docker-user-rules.sh) | DOCKER-USER host rules (UFW alone does not filter published Docker ports) |
| [`../release/`](../release/) | Host operations, S0–S7 state machine, evidence collection, CI rehearsal fixtures |
| [`../monitoring/`](../monitoring/) | Metrics, alert rules, recovery notes |

## Existing staging SSH identity — read-only connection check

The Product Admin workflow now reuses the protected GitHub `staging` environment and
the existing `STAGING_SSH_KEY` secret. As in the established `staging.yml`,
the already-verified host `173.249.30.55` and deploy account
`cf-staging-deploy` are pinned directly in the workflow rather than
assuming the optional `STAGING_HOST`/`STAGING_USER` environment secrets
contain those values.
Do **not** create a second SSH key or a `product-admin-staging` environment for
this initial check. It checks the pinned Contabo host and the established
`cf-staging-deploy` account against the existing SSH client and server key fingerprints.

The Product Admin workflow currently exists only on `staging`, while `main`
is the repository's default branch. GitHub may therefore hide its **Run workflow**
button. **Every push to `staging` that changes this workflow or Product Admin
infrastructure now automatically executes the read-only `connection-check`**
using the protected `staging` environment. Inspect the resulting Actions run
and its `Host connection-check` job; do not attempt a manual dispatch.
The check only reads the remote account, existing staging directory and Docker
project metadata. It does not upload a bundle, write files or start services.

**Privilege boundary:** the Product Admin host script performs root-only S1/S2
operations. The reused `cf-staging-deploy` account is not root. Other host
operations fail with `BLOCKED_PRIVILEGED_HOST_OPERATION` until a trusted
operator independently provisions and audits a narrowly scoped privileged
entry point. Never grant passwordless sudo for an uploaded, mutable script.
Application and Bridge keys remain under `/etc/cosmicforge/staging` on the VPS.
The successful connection check additionally records a **read-only VPS inventory**
as the `product-admin-staging-readonly-inventory.json` Actions artifact.
It reports the expected container/network presence, Docker access, and whether
the staging secret/release directories are visible to the deploy account. It
does not read secret values or modify anything. This inventory is *not* S1/S2
certification; do not mistake missing directory visibility for permission to
perform root operations.

## 1. Topology

```
Internet ─ Nginx (stagingca.cosmicforge-healthnet.com) ─ 127.0.0.1:4001 ─ Central Admin API (admin-server-staging-app-1)
                                                                              │ unix socket (read-only mount, attach-gateway)
                                                       Product Integration Core ── cf-staging-hq-private ── DB-A (admin-server-staging-db-1, alias hq-db)
                                                                              │ unix socket (group 10001, 0660)
                                                       Karryam Admin + worker ── cf-staging-karryam-admin-db ── DB-B (karryam-admin-db)
                                                                              │ cf-staging-karryam-bridge, TLS 1.3 mTLS :8110
                                                       Karryam Backoffice Bridge (source-owned) ── DB-C and source DBs (source-owned)
```

All four networks are Docker `internal` networks (no route out, no
masquerade) with fixed subnets `10.231.10–13.0/28`. No container publishes a
host port. The Central Admin API never joins a Product Admin network and
reaches PIC only through PIC's socket; nothing in HQ can reach the Bridge,
DB-B or any source database (`network-probe` proves it on every deploy).
The Bridge's owner attaches it to `cf-staging-karryam-bridge` with a fixed
address (`KARRYAM_BRIDGE_ADDRESS`); the Bridge's own DB-C stays on the
owner's side.

The existing Bridge is `karrygo-admin-backoffice-service` (legacy container name, owned by Karryam Backoffice) at `10.231.12.10`.
The root capability (`KARRYAM_BRIDGE_CONTAINER`/`KARRYAM_BRIDGE_ADDRESS` in
`pa-staging-capability.py`) and `bootstrap-cfmeet-admin.sh` pass these to
`pa-staging-ops.sh` as `PA_BRIDGE_CONTAINER`/`PA_BRIDGE_ADDRESS`. The network
audit treats a member of `cf-staging-karryam-bridge` as the Bridge only when
both the name and its address on that network match; any other container,
or the right name at another address, is an unknown member and fails
`networks_internal_and_isolated`. The two values are set together or not at
all, the address must be a host address inside `PA_SUBNET_BRIDGE` (not .0, the
.1 gateway or broadcast), and the name may not be a Product Admin, HQ or CF
Meet relay container; otherwise every operation is refused before it starts.
If Karryam Backoffice ever moves its Bridge, change both constants in one
reviewed commit and reinstall the capability.

## 2. Configuration inventory (Section 12.3)

Spec names are mapped to the variables the services actually implement; no
working variable was renamed.

**HQ (Central Admin API gateway + PIC)**

| Spec family | Implemented as | Where | Notes |
|---|---|---|---|
| `PRODUCT_INTEGRATION_ENABLED` | `PRODUCT_INTEGRATION_ENABLED` | API env | default false |
| — | `PRODUCT_INTEGRATION_CORE_SOCKET_PATH` | API env | `/run/cosmicforge/pic/product-integration-core.sock` |
| — | `PRODUCT_INTEGRATION_HQ_DELEGATION_KEY_FILE`, `_KID` | API env | HQ delegation key (≠ every product key) |
| `PRODUCT_INTEGRATION_REGISTRY_DB_URL` | `PIC_DATABASE_URL` | PIC env | runtime role `pic_runtime`, schema `hq_integration` |
| `PRODUCT_ADMIN_CONTRACT_TRUST_STORE_FILE` | `PIC_TRUSTED_SIGNERS_FILE` (+ `PIC_TRUST_STORE_RECHECK_SECONDS`, 1–60, default 5) | PIC | change → fail closed until restart |
| `PRODUCT_ADMIN_SYNC_WORKER_ENABLED` | `PIC_SYNC_ENABLED` (+ `PIC_SYNC_INTERVAL_SECONDS` 5–3600, `PIC_SYNC_LEASE_SECONDS` 5–600, `PIC_WORKER_ID`) | PIC | default false |
| `PRODUCT_ADMIN_DEFAULT_TIMEOUT_MS` | fixed constants (PIC→Product Admin 4 s; API→PIC gateway timeout) | code | deliberately not configurable: no unsafe value possible |
| — | `PIC_ENDPOINTS_FILE`, `PIC_HQ_DELEGATION_KEYS_FILE` | PIC | endpoints bound to product + environment |
| — | `PIC_HQ_GOVERNED_PRODUCTS` | PIC | staging `karryam`: Karryam commands need the HQ sections claim (and an HQ approval for R3/R4) |

**Karryam Admin** — every spec variable exists with the same name:
`KARRYAM_ADMIN_ENABLED`, `KARRYAM_ADMIN_DATABASE_URL`, `KARRYAM_BRIDGE_ORIGIN`,
`KARRYAM_BRIDGE_CLIENT_CERT_FILE`, `KARRYAM_BRIDGE_CLIENT_KEY_FILE`,
`KARRYAM_BRIDGE_CA_FILE`, `KARRYAM_BRIDGE_HMAC_KEY_FILE`,
`KARRYAM_BRIDGE_SERVICE_KID`, `KARRYAM_BRIDGE_STAFF_PRIVATE_KEY_FILE`,
`KARRYAM_BRIDGE_STAFF_KID`, `KARRYAM_BRIDGE_ISSUER`, `KARRYAM_BRIDGE_AUDIENCE`,
`KARRYAM_ADMIN_MARKET`, `KARRYAM_ADMIN_ORGANIZATION`, `KARRYAM_ADMIN_ACR`
(`KARRYAM_ADMIN_ROLE_MAP` is retired: Bridge permissions come from HQ KarryAm
sections on each delegation); the socket is `KARRYAM_ADMIN_LISTEN=unix:<path>`
(spec `KARRYAM_ADMIN_SOCKET_PATH`). Additional implemented families: identity
(`_SERVICE_INSTANCE_ID`, `_WORKLOAD_IDENTITY`, `_BUILD_SHA`), Bridge pinning
(`KARRYAM_BRIDGE_ADDRESS`, `_CLIENT_URI`, `_SERVER_FINGERPRINTS`,
`_REVOKED_FINGERPRINTS`), scope (`KARRYAM_ADMIN_ZONES`, `_TENANTS`, never `*`),
HQ trust (`_HQ_SERVICE_KEYS_FILE`, `_DELEGATION_KEYS_FILE`,
`_MANIFEST_SIGNING_KEY_FILE`/`_KID`), continuation tokens (`_CURSOR_KEY_FILE`),
feed (`KARRYAM_BRIDGE_FEED_*`), certification (`_CERTIFIED_DATASETS`),
commands (`_ENABLED_COMMANDS`, staging default `*`), retention (`_INBOX_RETENTION_DAYS`). See
[`karryam-admin.env.template`](karryam-admin.env.template).

**Bridge (source-owned, never copied into HQ)** — verified in KarryGo
`services/admin-backoffice-service` (commit `a4adee68`): `ADMIN_REMOTE_ENABLED`,
`ADMIN_BACKOFFICE_DATABASE_URL` (DB-C), `ADMIN_TRUST_FILE`,
`ADMIN_ACCESS_POLICY_FILE`, `ADMIN_REMOTE_WRITES_ENABLED`; default listener
`:8110`. They are set and held by the Karryam Backoffice owner only.

### Secret mount manifest

| Host path (root-owned) | Mode | Container path | Files |
|---|---|---|---|
| `/etc/cosmicforge/staging/product-integration-core.env` | 0600 | (compose env) | runtime config |
| `/etc/cosmicforge/staging/karryam-admin.env` | 0600 | (compose env) | runtime config |
| `/etc/cosmicforge/staging/*.migrate.env` | 0600 | one-shot migration containers only | migration roles |
| `/etc/cosmicforge/staging/secrets/product-integration-core/` | dir 0750 root:10002, files 0440 | `/run/secrets/product-integration-core` (ro) | `endpoints.json`, `trusted-signers.json` (+ signer `.pem`), `hq-delegation-keys.json` |
| `/etc/cosmicforge/staging/secrets/karryam-admin/` | dir 0750 root:10001, files 0440 | `/run/secrets/karryam-admin` (ro) | `hq-service-keys.json`, `delegation-keys.json`, `manifest-signer.pem`, `cursor-key`, Bridge `bridge-ca.pem`, `bridge-client.pem`, `bridge-client.key`, `bridge-hmac-key`, `bridge-staff-ed25519.pem` |
| `/etc/cosmicforge/staging/secrets/karryam-admin-db/` | dir 0750 root:70, file 0440 | `/run/secrets/karryam-admin-db` (ro) | `postgres-password` (DB-B superuser; never given to a service) |

`preflight` fails on group-writable or world-readable files and reports
missing files as `PENDING_EXTERNAL`.

## 3. Validation (what refuses what)

Run by `deploy` inside the release images before anything changes, and by
`preflight`:

| Defect | Refused as |
|---|---|
| missing variable / unreadable file | `<NAME>_REQUIRED` / `<NAME>_UNREADABLE` (name only, never the value) |
| expired or not-yet-valid client certificate | `KARRYAM_BRIDGE_CLIENT_CERT_NOT_CURRENTLY_VALID` |
| key does not belong to the certificate | `KARRYAM_BRIDGE_CLIENT_KEY_CERT_MISMATCH` |
| CA file not a current CA | `KARRYAM_BRIDGE_CA_FILE_INVALID` / `_NOT_A_CA` / `_CA_NOT_CURRENTLY_VALID` |
| wrong workload identity (SAN) | `KARRYAM_BRIDGE_CLIENT_CERT_URI_MISMATCH` |
| revoked certificate | `KARRYAM_BRIDGE_CLIENT_CERT_REVOKED` |
| wildcard scope | `KARRYAM_ADMIN_ZONES_INVALID` / `_TENANTS_INVALID` |
| key reused across boundaries | `KEY_REUSE_ACROSS_BOUNDARIES` |
| untrusted/expired signer | PIC trust store build errors |
| wrong environment | `*_ENVIRONMENT_NOT_EXPECTED` (compose forces `staging`) |
| production endpoint in staging | `PRODUCTION_ENDPOINT_IN_STAGING` (`PRODUCT_ADMIN_PRODUCTION_DENYLIST`; absent → reported `NOT_PROVIDED`) |
| superuser runtime identity | `DATABASE_SUPERUSER_IDENTITY`; `db-audit` also checks role attributes |
| runtime = migration credential | `RUNTIME_AND_MIGRATION_CREDENTIALS_MUST_DIFFER` |
| cross-boundary credentials | `db_no_cross_credentials` FAIL (PIC env with Bridge/DB-B, Karryam env with DB-A) |
| published port, host network, privileged, missing limits, mutable image tag | `compose_policy` (resolved model + `product-admin-infra-check.mjs --require-digests`) |

## 4. Rotation and emergency revocation

- **HQ↔PIC↔Karryam Admin keys**: add the new key ID next to the old one in
  both files, `deploy` (same digests) to load them, switch the signer side,
  wait out the 60-second token window, remove the old ID, `deploy` again.
- **Manifest signer**: enroll the new public key in PIC `trusted-signers.json`;
  PIC fails closed within `PIC_TRUST_STORE_RECHECK_SECONDS` (default 5 s,
  measured in journey 11) until restarted by `deploy`.
- **Bridge client certificate**: the Bridge owner issues the new certificate;
  place cert+key (checked as a pair) and `deploy`. To revoke the old one, add
  its fingerprint to `KARRYAM_BRIDGE_REVOKED_FINGERPRINTS`.
- **Emergency**: `disable` (stops PIC, Karryam Admin and the worker; DB-B,
  receipts, audit and evidence stay), or set `revoked: true` on a key entry
  and `deploy`. Product-level: suspend/revoke through the HQ API.

## 5. Operator sequence (S0–S7)

| Stage | Workflow operation(s) | Passes only with |
|---|---|---|
| S0 | automatic in `deploy` | commit on `origin/staging`; Product Admin Platform CI, Infrastructure Security CI and Monorepo CI green **for that commit** (a path-filtered run that did not happen is a failure) |
| S1 | `prepare-host`, write env/secret files, run `db-a-roles.sql`/`db-b-roles.sql`, `preflight`, `db-audit`, `backup`, `migrate-preview`, `migrate-apply`, `public-probe`, then `complete-stage S1` with operator evidence | every S1 check PASS, operator evidence, confirm phrase |
| S2 | `deploy` (S2 recorded automatically) and `attach-gateway` | all S2 checks PASS incl. API→PIC socket |
| S3–S7 | `complete-stage Sx` with operator evidence and an independent `approved_by` | see [`../release/stages.json`](../release/stages.json) |

The release state lives on the host in `/srv/cosmicforge/staging/release`
(`state.json`, append-only `events.jsonl`, `evidence/` by sha256) and in each
run's artifacts. A later stage cannot start until earlier ones passed for the
same commit; rollback marks dependents `ROLLED_BACK` and deletes nothing.

Automatic delivery after an approved staging push is **off** until the
repository variable `PRODUCT_ADMIN_STAGING_AUTO_DEPLOY=true` is set, and even
then runs only onto a host where S1 has passed.

## 6. Staging isolation test procedure

1. `public-probe` (runner → public hostname): no private path answers 2xx/3xx
   or reveals a private service.
2. `network-probe` (host): PIC→hq-db open; PIC→DB-B, PIC→Bridge, API→Bridge,
   API→DB-B, Karryam Admin→hq-db, any→internet closed; Karryam Admin→Bridge
   open once the Bridge is attached; CF Meet Admin→its Bridge (same-host relay
   `10.231.14.2:8460` or tunnel address) open and nothing else on the HQ side
   reaching it (see [CF Meet Bridge connectivity](#cf-meet-bridge-connectivity)).
3. `preflight`: networks internal with policy membership only, socket dirs,
   file modes, DOCKER-USER rules (exact set), no wildcard 5432/8110/8460
   listener; in same-host mode `cfmeet_bridge_same_host_boundary` (exact
   membership and fixed addresses on `cf-staging-cfmeet-bridge`, no host
   listener or published port 8460).
4. `db-audit`: unprivileged roles, no HQ roles on DB-B and no Karryam roles on
   DB-A, PUBLIC CONNECT revoked on `cosmicforge_admin`.

The same operations run on every CI push in the **rehearsal** job of
[Infrastructure Security CI](../../../.github/workflows/product-admin-infrastructure-ci.yml)
against disposable stand-ins; rehearsal evidence is labelled `rehearsal` and
can never satisfy a staging stage or gate.

## 7. CF Meet Admin (`cfmeet`)

CF Meet Admin (`services/cfmeet-admin`, product `cfmeet`) is the second
Product Admin. When included in a release (see the rule below) it runs in the
same compose project as Karryam Admin, with the same hardening, and shares **nothing** with it: own uid/gid,
own socket directory, own Bridge network, own database server, own keys.
Design: [`docs/product-admin/cfmeet-admin-design.md`](../../../docs/product-admin/cfmeet-admin-design.md).

| Item | Value |
|---|---|
| Services | `cfmeet-admin`, `cfmeet-admin-worker` (Stage A, `node src/worker/index.js`, same image), `cfmeet-admin-db` |
| Container user | `10003:10003` (Karryam Admin is 10001, PIC 10002) |
| Socket | host `${PA_HOST_ROOT}/run/cfmeet-admin` (dir `10003:10003 0750`), container `/run/cosmicforge/cfmeet/cfmeet-admin.sock` (`0660`); PIC mounts it read-only with `group_add: ["10003"]` |
| Networks | `cf-staging-cfmeet-bridge` `10.231.14.0/28`: CF Meet Admin (`.3`) + worker (`.4`) to the CF Meet Admin Bridge on `PA_CM_BRIDGE_ADDRESS:8460` (TLS 1.3 mTLS). Default `PA_CM_BRIDGE_MODE=same-host`: an **internal** network whose only other member is CF Meet's relay `cfmeet-admin-bridge-hq-relay` at `.2`; `tunnel` (separate hosts): the only **non-internal** Product Admin network, behind a one-destination DOCKER-USER egress allowlist (see [CF Meet Bridge connectivity](#cf-meet-bridge-connectivity)). `cf-staging-cfmeet-admin-db` `10.231.15.0/28` (internal): CF Meet Admin + worker to `cfmeet-admin-db`. No HQ component joins either, no Bridge container joins either, the relay joins only `cf-staging-cfmeet-bridge`, and Karryam services never join them |
| Database | `cfmeet_admin` on `cfmeet-admin-db`; owner `cfmeet_admin_migrator`, runtime `cfmeet_admin_runtime` (no UPDATE/DELETE on append-only audit), from [`cfmeet-admin-db-roles.sql`](cfmeet-admin-db-roles.sql) |
| Identity | instance `cfmeet-admin-staging-1`, workload `cf://staging/product-admin/cfmeet`, manifest signer kid `cfmeet-staging-manifest-2026-11` (Ed25519) |
| Bridge | base `/internal/cfmeet-admin/v1`, HQ principal `cosmicforge-hq-cfmeet-admin`; owned and enrolled by the CF Meet team |

Operator files (root-owned, same modes as Karryam Admin):

| Host path | Mode | Container path | Files |
|---|---|---|---|
| `/etc/cosmicforge/staging/cfmeet-admin.env` | 0600 | (compose env) | from [`cfmeet-admin.env.template`](cfmeet-admin.env.template); `CFMEET_ADMIN_ENABLED=false`, `CFMEET_BRIDGE_ENABLED=false`, `CFMEET_BRIDGE_FEED_ENABLED=false` |
| `/etc/cosmicforge/staging/cfmeet-admin.migrate.env` | 0600 | one-shot migration container only | see [`migrate.env.template`](migrate.env.template) |
| `/etc/cosmicforge/staging/secrets/cfmeet-admin/` | dir 0750 root:10003, files 0440 | `/run/secrets/cfmeet-admin` (ro) | `hq-service-keys.json`, `delegation-keys.json`, `manifest-signer.pem`, `cursor-key`, Bridge `bridge-ca.pem`, `bridge-client.pem`, `bridge-client.key`, `bridge-hmac-key`, `bridge-staff-ed25519.pem` |
| `/etc/cosmicforge/staging/secrets/cfmeet-admin-db/` | dir 0750 root:70, file 0440 | `/run/secrets/cfmeet-admin-db` (ro) | `postgres-password` (cfmeet-admin-db superuser; never given to a service) |

PIC needs two more entries, then a restart (`deploy`): endpoint
`cfmeet-staging` (`transport: unix`, `socket_path:
/run/cosmicforge/cfmeet/cfmeet-admin.sock`, its own service and delegation
keys) in `endpoints.json`, and signer `cfmeet-staging-manifest-2026-11` in
`trusted-signers.json`. Shapes: [`../endpoints.example.json`](../endpoints.example.json),
[`../trusted-signers.example.json`](../trusted-signers.example.json),
[`../cfmeet-admin-keys.example.json`](../cfmeet-admin-keys.example.json).
Every CF Meet key is at least 32 random bytes and differs from every Karryam
and HQ key.

### One-command bootstrap

On the staging VPS the files above, the PIC registration and the CF Meet
networks are provisioned by one idempotent command, run **once as root** by an
authorized operator from a checkout of `staging` (coding agents never run it):

```sh
sudo bash <checkout>/infrastructure/product-admin/staging/bootstrap-cfmeet-admin.sh
```

Options: `--checkout DIR` (default: the checkout holding the script), `--image
ghcr.io/cosmicforgehealthnet/cfmeet-admin@sha256:<digest>` (run the Node checks
in the published image when the host has no Node 22+), `--key-days N` (expiry
of the new keys and signer, default 365), `--production-denylist LIST`
(default `admin-server-db-1`) and `--dry-run` (validate and print the plan,
write nothing).

It needs the CF Meet Bridge enrolment to be complete (the six `bridge-*` files
in `secrets/cfmeet-admin/`) and CF Meet's leaf
`/opt/cfmeet-core/admin-bridge/tls/server.crt`. Those are only read. In order:

1. **Checks, read only.** `bridge-enrollment.js verify` on the enrolment files.
   It derives `CFMEET_BRIDGE_SERVER_FINGERPRINTS` (sha256 of the leaf) and
   requires the SAN `admin-bridge.cfmeet.internal`, current validity and
   issuance by `bridge-ca.pem`. It then checks every existing piece for
   consistency (see "Refuses" below).
2. **Stage.** Only what is missing is generated, in a root-only temp
   directory under `/etc/cosmicforge/staging`:
   - `cfmeet-admin.env` (0600), from the template with the agreed values of
     [`cfmeet-admin-go-live.md`](../../../docs/product-admin/cfmeet-admin-go-live.md).
     Every flag is `false`, `CFMEET_ADMIN_ENABLED_COMMANDS` is empty, and the
     runtime role password is generated;
   - `cfmeet-admin.migrate.env` (0600), with its own migrator password;
   - in `secrets/cfmeet-admin/` (dir 0750 root:10003, files 0440):
     `hq-service-keys.json` (kid `pic-cfmeet-staging-k1`),
     `delegation-keys.json` (kid `pic-cfmeet-staging-d1`), `manifest-signer.pem`
     (Ed25519, kid `cfmeet-staging-manifest-2026-11`) and `cursor-key`;
   - `secrets/cfmeet-admin-db/postgres-password` (dir 0750 root:70, file 0440).
3. **Validate.** cfmeet-admin's own config loader checks the resulting
   configuration twice: as staging, and with Bridge and feed enabled the way
   S3/S4 will enable them. Nothing is written if it refuses.
4. **Commit.** Each new file is hard-linked into place, which never replaces
   an existing file. Two PIC files are then edited atomically:
   `endpoints.json` gains `cfmeet-staging` (`transport: unix`,
   `socket_path: /run/cosmicforge/cfmeet/cfmeet-admin.sock`, inline service and
   delegation keys, the same bytes as the two key files above), and
   `trusted-signers.json` gains `cfmeet-staging-manifest-2026-11`
   (`public_key_file: /run/secrets/product-integration-core/cfmeet-staging-manifest-signer.pub.pem`,
   written 0440 root:10002). Existing entries are never changed. A root-only
   backup goes to `/etc/cosmicforge/staging/bootstrap-backups/<UTC>/<file>.bak-<UTC>`
   (0440), outside every container mount. `hq-delegation-keys.json` is not
   touched: it is HQ-wide (API ↔ PIC) and has no per-product entry. The
   existing enrolment files are never rewritten; only their owner and mode
   are normalized to root:10003 0440 (`prepare` leaves the CSR 0444, which
   preflight refuses).
5. **`prepare-host`.** The script runs `pa-staging-ops.sh prepare-host` with
   `PA_CM_BRIDGE_MODE=same-host PA_CM_BRIDGE_ADDRESS=10.231.14.2 PA_CM_BRIDGE_PORT=8460`.
   It uses the installed capability bundle
   (`/opt/cosmicforge/product-admin-staging/bundle`) when that bundle knows
   CF Meet, otherwise the checkout's copy, and prints which. This step
   creates `cf-staging-cfmeet-bridge` (internal, `10.231.14.0/28`) and
   `cf-staging-cfmeet-admin-db` (internal, `10.231.15.0/28`), plus
   `run/cfmeet-admin` (10003:10003 0750) and the same-host DOCKER-USER rules.
   It is exactly what `auto-deploy` runs. The bootstrap does not create the
   networks itself, so their parameters have one owner. Once
   `cf-staging-cfmeet-bridge` exists, CF Meet can attach its relay.
6. **Verify.** It checks every owner and mode the capability checks, plus both
   networks (`internal=true`, subnet, gateway `.1`). If
   `bridge-credentials/install.sh` exists in the checkout, it runs it last.
   Then it prints the next step.

Output is `CREATED` / `KEPT` / `MODE-FIXED` / `UPDATED` per path, plus
fingerprints and public keys. It never prints a password, key or private key.

**Refuses (exit 1, nothing written)** when:

- an enrolment file is missing;
- the leaf does not match the CA or name;
- the HQ key group (`hq-service-keys.json`, `delegation-keys.json`, the
  `cfmeet-staging` endpoint) or the signer group (`manifest-signer.pem`, the
  signer entry, its public key file) is only partly present or does not match;
- only one of the two env files exists;
- an existing env names a stale leaf or fails the loader;
- `cf-staging-cfmeet-admin-db-data` or the `cfmeet-admin-db` container
  already exists without env files or without its password file;
- a cfmeet endpoint or signer exists under another name.

**Exit 3:** files were written, but `prepare-host` or the final verification
reported a problem. Fix it and re-run. A re-run keeps every existing file.

After a PASS, PIC's trust store has changed. A running PIC therefore fails
closed (`TRUST_STORE_CHANGED`) until the next deploy restarts it, so deploy
right away. Re-run the failed `Product Admin staging operations` push run if
its commit is still the `staging` head; otherwise push to `staging`.
`auto-deploy` then creates `cfmeet-admin-db`, the roles (from the two env
files, via `pa-staging-db-bootstrap.py cfmeet`), backs up, migrates and
deploys CF Meet Admin disabled.
Covered in CI by
[`product-admin-cfmeet-bootstrap.test.mjs`](../../scripts/tests/product-admin-cfmeet-bootstrap.test.mjs)
(disposable root via `BOOTSTRAP_ROOT`, stubbed Docker and `prepare-host`).

The service starts **disabled** (ready 503) until the operator enables it
after S1. Stages S0–S7 are the same as for Karryam (design section 9). As
for Karryam, the privileged S1/S2 host steps (networks, directories, roles,
backup, migrations, deploy) cannot run from GitHub Actions today
(`BLOCKED_PRIVILEGED_HOST_OPERATION`): an authorized operator runs them on
the server unless a narrowly scoped elevation path is approved first.

CF Meet Admin is **optional** in a release (`release/pa-staging-ops.sh`):

- **The rule.** CF Meet Admin joins a release iff `PA_CM_IMAGE` is set to a
  `cfmeet-admin@sha256:<digest>` (revision label = release commit) **and**
  `/etc/cosmicforge/staging/cfmeet-admin.env` exists. Otherwise the release is
  PIC + Karryam Admin exactly as before, and existing Karryam-only deploys
  need no CF Meet files.
- **Partial setup is refused.** `PA_CM_IMAGE` set but `cfmeet-admin.env`,
  `run/cfmeet-admin`, `secrets/cfmeet-admin-db/postgres-password` or a
  `cf-staging-cfmeet-*` network missing: `deploy` stops before anything
  changes. `cfmeet-admin.env` present but no `PA_CM_IMAGE`: the release is
  PIC + Karryam only and the log says CF Meet Admin was skipped.
- **Decided once, recorded.** `deploy` writes the decision into the release's
  `images.env` (`CFMEET_ADMIN_IMAGE` and `CFMEET_ADMIN_DB_IMAGE`, the same
  PostgreSQL digest as DB-B, present or absent). `verify`, `network-probe`,
  `status`, `db-audit`, `backup`, `migrate-preview`/`migrate-apply`,
  `rollback` and `disable` read it from there. The compose profile `cfmeet` is
  activated only for such a release, and explicit service lists mean no
  cfmeet container is created otherwise.
- **Not deployed means skipped, never failed or passed.** Checks that need CF
  Meet running (`pic_to_cfmeet_socket`, `bridge_network_reachable_only_from_cfmeet`,
  `migration_*_cfmeet`) report `SKIPPED_NOT_DEPLOYED`. In same-host mode
  `cfmeet_bridge_same_host_boundary` still audits `cf-staging-cfmeet-bridge`
  (membership, relay, no 8460 on the host) whenever the network exists. Stage evidence records
  `pic_to_cfmeet_socket` as `NOT_APPLICABLE` (allowed only because S2 lists it
  in `optional_product_checks`), and the S1 migration composites leave the
  CF Meet part out while every other part must pass. Isolation checks that
  assert the *absence* of CF Meet paths still run: no CF Meet roles in
  DB-A/DB-B, no route to `cfmeet-admin-db`, and Karryam Admin cannot reach
  the CF Meet socket.
- **Rollback.** A release without `CFMEET_ADMIN_IMAGE` (including any
  release from before CF Meet support) is a valid target: PIC + Karryam are
  restored and any running CF Meet containers are stopped (their data volume
  is kept).
- **Host preparation.** `prepare-host` always creates `cf-staging-cfmeet-bridge`
  and `cf-staging-cfmeet-admin-db` (`PA_SUBNET_CMBRIDGE`, `PA_SUBNET_CMDB`),
  `run/cfmeet-admin` (10003:10003 0750), the CF Meet secret directories and the
  DOCKER-USER rules for both subnets (`cf-staging-cfmeet-bridge` internal in
  the default same-host mode, non-internal in tunnel mode). PIC always bind-mounts the (empty)
  `run/cfmeet-admin` directory read-only with `group_add` 10003; `deploy`
  creates that empty directory if a host prepared before CF Meet support
  lacks it. Re-run `prepare-host` (idempotent) on such a host to add the
  networks and firewall rules; until then `preflight` reports the CF Meet
  networks as "not created" without failing, but the firewall verification
  lists their DOCKER-USER rules as missing.
- **Cross-product credentials** fail preflight whenever the files exist, for
  example a `KARRYAM_*` variable in `cfmeet-admin.env` or a CF Meet variable
  in `karryam-admin.env`.
- **CI.** `product-admin-staging-ops.yml` builds and passes the CF Meet image
  only with `include_cfmeet=true`, or for automatic delivery when the
  repository variable `PRODUCT_ADMIN_STAGING_CFMEET` is `true`.
  `product-admin-release-staging.yml` builds and publishes it only with
  `include_cfmeet=true`.
- Each Stage A worker runs only when its own `*_BRIDGE_FEED_ENABLED=true`.

### CF Meet Bridge connectivity

The CF Meet Admin Bridge listens behind TCP **8460**, an nginx stream
passthrough (pure TCP/TLS, no termination) to the Bridge's TLS 1.3 mTLS
listener; the Bridge terminates mTLS. Its base path is
`/internal/cfmeet-admin/v1`, and its server certificate carries the DNS SAN
`admin-bridge.cfmeet.internal` from CF Meet's private CA. HQ always connects
to a pinned address with that name as SNI, pins the leaf fingerprint and
presents the client certificate with URI SAN `cf://staging/product-admin/cfmeet`.
Karryam's model, with the Bridge container attached locally to
`cf-staging-karryam-bridge` on :8110, is unchanged.

How HQ reaches 8460 is chosen by **`PA_CM_BRIDGE_MODE`** (repository variable
`PRODUCT_ADMIN_CM_BRIDGE_MODE`; default **`same-host`**):

| | `same-host` (default, this VPS) | `tunnel` (separate hosts only) |
|---|---|---|
| Where the Bridge is | CF Meet production on the **same VPS** as HQ staging | CF Meet's own host |
| `cf-staging-cfmeet-bridge` | **internal** (no route out) | **non-internal**, the only one |
| Members | exactly `cfmeet-admin` (10.231.14.3), `cfmeet-admin-worker` (10.231.14.4), CF Meet's relay `cfmeet-admin-bridge-hq-relay` (10.231.14.2) | `cfmeet-admin`, `cfmeet-admin-worker` only |
| `PA_CM_BRIDGE_ADDRESS` | 10.231.14.2 (default; nothing else accepted) | tunnel IP of the CF Meet host, e.g. 10.250.0.1 |
| DOCKER-USER | no egress allowlist; only `INPUT -s 10.231.14.0/28 DROP` (the subnet never reaches the HQ host) | one-destination egress allowlist + drops (below) |

Both modes keep 8460 in the public-listener refusal list, and the HQ host
never publishes or listens on 8460. `cf-staging-cfmeet-admin-db`
(10.231.15.0/28, internal) stays HQ-only in both modes: `cfmeet-admin`,
`cfmeet-admin-worker`, `cfmeet-admin-db`.

**Host steps are privileged operator steps (S1/S2).** They run through the
`Product Admin staging operations` workflow, never by a coding agent on the
host (`BLOCKED_PRIVILEGED_HOST_OPERATION` until the narrowly scoped elevation
path exists, as for the rest of S1/S2).

#### Same-host (default)

The contract with the CF Meet track:

- **HQ creates and owns** `cf-staging-cfmeet-bridge`: Docker bridge,
  `--internal`, subnet `10.231.14.0/28`. `.1` is the Docker gateway (reserved).
- **`.2` = `cfmeet-admin-bridge-hq-relay`.** CF Meet attaches it from its own
  compose (the network is `external` there) with a fixed `ipv4_address`, no
  host port. Its ACL admits `.3` and `.4` only.
- **`.3` = `cfmeet-admin`, `.4` = `cfmeet-admin-worker`**, fixed
  `ipv4_address` in HQ's compose file (`network-policy.json`
  `fixed_addresses`; the infra check refuses a model without them).
- **Exact membership** {`cfmeet-admin`, `cfmeet-admin-worker`,
  `cfmeet-admin-bridge-hq-relay`}. Anything else on the network is a failure.
  The relay is never a member of any other HQ network; CF Meet Admin and its
  worker never join any CF Meet network.

Operator steps:

1. **HQ side.** Run `prepare-host` (the default mode needs no address).
   It creates `cf-staging-cfmeet-bridge` with `--internal` and installs the
   DOCKER-USER/INPUT rules for same-host mode (no allowlist). On a host that
   was prepared in tunnel mode, `prepare-host` re-creates the network as
   internal, but only while nothing is attached: run `disable` first and have
   CF Meet detach the relay; stopped CF Meet Admin containers (they hold no
   data) are removed and the next `deploy` re-creates them. The stale tunnel
   allowlist is replaced by the exact same-host rule set. If the repository
   variable `PRODUCT_ADMIN_CM_BRIDGE_ADDRESS` still holds a tunnel address,
   clear it (or set `10.231.14.2`): same-host refuses any other address.
2. **CF Meet side.** Attach `cfmeet-admin-bridge-hq-relay` to the external
   network `cf-staging-cfmeet-bridge` with `ipv4_address: 10.231.14.2`, no
   `ports:`, ACL allowing `10.231.14.3` and `10.231.14.4` only.
3. **Deploy.** A release with CF Meet Admin is refused unless the network is
   internal, the same-host DOCKER-USER rule set is exactly in place (no stale
   tunnel allowlist), `PA_CM_BRIDGE_ADDRESS` is empty or `10.231.14.2`, the
   compose file pins `.3`/`.4` of `PA_SUBNET_CMBRIDGE`, and
   `CFMEET_BRIDGE_ADDRESS` and the port in `CFMEET_BRIDGE_ORIGIN` agree. The
   release's `images.env` records `PA_CM_BRIDGE_MODE=same-host`, the address
   and the port.
4. **Verification.**
   - `cfmeet_bridge_same_host_boundary` (`preflight` and every `deploy`/
     `rollback` verification): the network is internal with its subnet and
     gateway `.1`; its members are exactly CF Meet Admin at `.3`, the worker at
     `.4` (while it runs) and the relay at `.2`; the relay is on no other HQ
     network (Product Admin networks, the HQ API's and the HQ database's);
     CF Meet Admin and its worker are on no network but their own two; no host
     process listens on 8460 and no container publishes it. A relay that is
     not attached yet is `PENDING_EXTERNAL`; any breach is `FAIL`.
   - `bridge_network_reachable_only_from_cfmeet` (`deploy`, `network-probe`):
     **PASS** when CF Meet Admin (and the worker, when it runs) open
     `10.231.14.2:8460`, and cannot reach the internet (443, 53), the HQ host
     (gateway), another port on the relay, the HQ database, DB-B, or any
     `PA_CM_DENY_TARGETS` entry (optional `ip:port` list, e.g. CF Meet
     operational databases; repository variable
     `PRODUCT_ADMIN_CM_DENY_TARGETS`); PIC, Karryam Admin, the API and a disposable
     unauthorized container on Docker's default bridge cannot reach the relay;
     that container cannot reach the CF Meet Admin database either.
     **PENDING_EXTERNAL** while the relay is not up; **FAIL** on any breach.
   - `networks_internal_and_isolated`: the relay is permitted only on
     `cf-staging-cfmeet-bridge`, and only in same-host mode.

#### Tunnel (separate hosts)

Kept for a CF Meet Bridge on another host: set `PA_CM_BRIDGE_MODE=tunnel`
(repository variable `PRODUCT_ADMIN_CM_BRIDGE_MODE=tunnel`). Its behavior is
unchanged.

1. **Tunnel.** Configure WireGuard peers on the HQ staging host and on the CF
   Meet host over a dedicated /30, for example `10.250.0.0/30`: CF Meet host
   `10.250.0.1` (the bridge address HQ connects to), HQ host `10.250.0.2`. The
   tunnel addresses must be **RFC 1918** (10/8, 172.16/12 or 192.168/16).
   **Never 100.64/10 (CGNAT):** HQ's shared `isPrivateAddress` refuses it, so
   cfmeet-admin, `prepare-host` and `deploy` would all refuse it too. The
   addresses must not overlap any `cf-staging-*` subnet (10.231.10–15.0/28).
2. **CF Meet side.** Over the tunnel, allow only TCP 8460 from HQ's tunnel IP.
   Set CF Meet's `ADMIN_BRIDGE_HQ_ALLOWED_SOURCE` to HQ's tunnel IP
   (`10.250.0.2`). Docker masquerades CF Meet Admin's traffic to that address.
3. **HQ side.** Run `prepare-host` with `PA_CM_BRIDGE_MODE=tunnel
   PA_CM_BRIDGE_ADDRESS=10.250.0.1` (`PA_CM_BRIDGE_PORT` defaults to 8460).
   The workflow takes these from the repository variables
   `PRODUCT_ADMIN_CM_BRIDGE_MODE`, `PRODUCT_ADMIN_CM_BRIDGE_ADDRESS` and
   `PRODUCT_ADMIN_CM_BRIDGE_PORT`. `prepare-host` validates the address
   (RFC 1918, outside every cf-staging subnet) and creates
   `cf-staging-cfmeet-bridge` **without** `--internal` (re-creating an
   internal one only while nothing is attached). It then installs the
   egress allowlist in DOCKER-USER (and INPUT):
   - **Allowed:** from `10.231.14.0/28`, NEW and ESTABLISHED TCP to
     `PA_CM_BRIDGE_ADDRESS:PA_CM_BRIDGE_PORT` only, plus its replies.
   - **Dropped from that subnet:** every other egress (internet, DNS, other
     ports on the CF Meet host, other `cf-staging` subnets) and any connection
     to the HQ host itself.
   - **Nothing else may open the bridge address:** PIC, Karryam Admin and the
     HQ API are refused.
   - **Without `PA_CM_BRIDGE_ADDRESS`:** the subnet gets no egress at all.
   - **Re-pointing the address:** re-running `prepare-host` with another
     address replaces the allowlist exactly. `verify` checks the exact rule
     set: every expected rule is present and no extra tagged rule exists.
4. **Deploy.** A release with CF Meet Admin is refused unless all of these hold:
   - `PA_CM_BRIDGE_ADDRESS` is set and valid;
   - the allowlist for that exact address and port is in place;
   - `CFMEET_BRIDGE_ADDRESS` and the port in `CFMEET_BRIDGE_ORIGIN`, in
     `cfmeet-admin.env`, match it.

   The values (and `PA_CM_BRIDGE_MODE=tunnel`) are recorded in the release's
   `images.env`. A CF Meet release recorded before the mode switch carries no
   mode and is read as `tunnel`.
5. **Verification** (`deploy` and `network-probe`, check
   `bridge_network_reachable_only_from_cfmeet`):
   - **PASS:** CF Meet Admin opens `PA_CM_BRIDGE_ADDRESS:8460`, and cannot reach:
     - the internet (443, 53);
     - the HQ host;
     - another port on the bridge host;
     - the HQ database.

     PIC, Karryam Admin and the API cannot open the bridge address.
   - **PENDING_EXTERNAL:** the tunnel or the Bridge is not up yet. Isolation is
     still verified; this is never reported as a pass.
   - **FAIL:** any isolation breach.

**Switching modes** re-creates `cf-staging-cfmeet-bridge` (see same-host
step 1); a `rollback` across a switch needs `prepare-host` in the old mode
first, otherwise its verification fails (fail-closed: the old release cannot
reach a Bridge in the wrong shape).

S3 out-of-band hand-offs. These values go operator to operator through the
approved secure channel. They are **never** put in git, in chat, in tickets
or in workflow logs; secrets go only into files under
`/etc/cosmicforge/staging/secrets/cfmeet-admin/`.

| From | To | What |
|---|---|---|
| HQ | CF Meet | HQ **client certificate** (URI SAN `cf://staging/product-admin/cfmeet`) and its **CA chain**, for the Bridge's mTLS enrollment and fingerprint pin |
| HQ ↔ CF Meet | both | **HMAC key**, **key id** (`CFMEET_BRIDGE_SERVICE_KID`) and **expiry** |
| HQ | CF Meet | **Staff-token Ed25519 public key** and **kid** (`CFMEET_BRIDGE_STAFF_KID`); claims `iss cosmicforge-hq`, `aud cfmeet-admin-bridge` |
| CF Meet | HQ | **Bridge CA bundle** (`bridge-ca.pem`, CF Meet's private CA for `admin-bridge.cfmeet.internal`) and the **leaf certificate fingerprint** (`CFMEET_BRIDGE_SERVER_FINGERPRINTS`) |
| CF Meet | HQ | **Enrolled scope**: market `GLOBAL`, organization `cfmeet`, zones `production,sandbox`, tenant `first-party` (`CFMEET_ADMIN_MARKET`, `CFMEET_ADMIN_ORGANIZATION`, `CFMEET_ADMIN_ZONES`, `CFMEET_ADMIN_TENANTS`) |

The CF Meet Admin env file then names the bridge endpoint and TLS identity:
- `CFMEET_BRIDGE_ORIGIN=https://admin-bridge.cfmeet.internal:8460` (SNI)
- `CFMEET_BRIDGE_ADDRESS=10.231.14.2` (same-host relay; tunnel mode: the tunnel IP of the CF Meet host)
- `CFMEET_BRIDGE_SERVER_FINGERPRINTS=<sha256 of the admin-bridge.cfmeet.internal leaf>` (pinned)
- `CFMEET_BRIDGE_CLIENT_URI=cf://staging/product-admin/cfmeet`

`CFMEET_BRIDGE_ENABLED` stays `false` until S3 is approved.


### Automatic Bridge credential renewal

HQ's half of the HQ <-> CF Meet credential rotation protocol v1
([`docs/product-admin/cfmeet-bridge-credential-rotation-protocol.md`](../../../docs/product-admin/cfmeet-bridge-credential-rotation-protocol.md))
lives in [`bridge-credentials/`](bridge-credentials/). It is a root agent
(Python 3 standard library and the openssl CLI) that renews:

- the client certificate 90 days before it expires
- the HMAC key every 90 days
- the staff key every 180 days

It also applies CF Meet's server-pin and CA-bundle changes. For the
operator view, see "Automatic credential renewal" in
[`cfmeet-admin-go-live.md`](../../../docs/product-admin/cfmeet-admin-go-live.md#automatic-credential-renewal).

**Install.** Run this as root. It is idempotent, and
`bootstrap-cfmeet-admin.sh` runs it as its last step:

```bash
sudo bash infrastructure/product-admin/staging/bridge-credentials/install.sh
```

| Path | Owner / mode | What |
|---|---|---|
| `/opt/cosmicforge/hq-cfmeet-bridge-credentials/hq_cfmeet_bridge_credentials.py` | root 0755 | the agent |
| `hq-cfmeet-bridge-credentials.service` / `.timer` | systemd | oneshot `run`, daily, `RandomizedDelaySec=1h`, `Persistent=true`; the agent takes a `flock`, so runs never overlap |
| `/var/lib/cfmeet-bridge-rotation/{hq-to-cfmeet,cfmeet-to-hq,secrets}` | root 0700 | shared spool. The CF Meet agent may create it first; either order works |
| `/var/lib/cfmeet-bridge-rotation/status/` | root 0755, files 0644 | `hq.json` and `cfmeet.json`. No secrets. Mounted read-only into `cfmeet-admin` at `/run/cfmeet-bridge-rotation/status` (`CFMEET_BRIDGE_RENEWAL_STATUS_DIR`) |
| `/var/lib/hq-cfmeet-bridge-credentials/` | root 0700 | `state.json`, staged keys (`pending/<id>/`), `backups/*.bak` (encrypted, 30 days) |
| `/var/log/hq-cfmeet-bridge-credentials/audit.jsonl` | root 0600, `chattr +a` | append-only audit: ids, kids, fingerprints and outcome codes only |
| `/etc/hq-cfmeet-bridge-credentials/backup.key` | root 0400 | backup key, created once. Keep a copy in the operator vault |

**What it changes.** The agent writes only the Bridge files in
`secrets/cfmeet-admin/`: `bridge-ca.pem`, `bridge-client.pem`,
`bridge-client.key`, `bridge-hmac-key` and `bridge-staff-ed25519.pem`. It
keeps each file's owner and mode (root:10003 0440) and keeps a `.prev`
copy. In `cfmeet-admin.env` (root 0600) it changes only these three keys,
and leaves every other byte as it was:

- `CFMEET_BRIDGE_SERVICE_KID`
- `CFMEET_BRIDGE_STAFF_KID`
- `CFMEET_BRIDGE_SERVER_FINGERPRINTS`

**How it applies a change.** It recreates the two services with the
deployed release's images:

```bash
docker compose --project-name cf-product-admin-staging --env-file /srv/cosmicforge/staging/release/images.env -f /opt/cosmicforge/product-admin-staging/bundle/infrastructure/product-admin/staging/docker-compose.yml --profile cfmeet up -d --force-recreate cfmeet-admin cfmeet-admin-worker
```

Then it requires both of these to pass:

- `/health/ready` returns 200 on `run/cfmeet-admin/cfmeet-admin.sock`
- `docker exec cf-product-admin-staging-cfmeet-admin-1 node scripts/bridge-probe.js` succeeds

If either fails, it puts the `.prev` files back, recreates and verifies
again, then sends CF Meet the abort.

The agent does nothing while `cfmeet-admin.env` has
`CFMEET_ADMIN_ENABLED` or `CFMEET_BRIDGE_ENABLED` not set to `true`, or
while the release has no `CFMEET_ADMIN_IMAGE`. In that case the status
shows `CFMEET_BRIDGE_AGENT_INACTIVE`.

**Commands.** `python3 /opt/cosmicforge/hq-cfmeet-bridge-credentials/hq_cfmeet_bridge_credentials.py <command>`:

| Command | What it does |
|---|---|
| `run [--dry-run]` | the timer's pass |
| `status` | prints the current status (read-only) |
| `rotate-now --kind client-cert\|hmac\|staff-key` | starts a rotation now |
| `probe` | runs the readiness check and the signed probe against the running service |
| `backup` | writes an encrypted backup |
| `restore <file.bak> [--recreate]` | checks the backup's tag, then restores the agent state, the spool, the Bridge secret files and the three env values. With `--recreate` it also recreates the services and verifies |

**Recovery.**

1. Read the status `alerts` and the audit log.
2. Fix the cause. Then run `rotate-now`, or wait: retries start automatically after 3 days.
3. If the status shows `CFMEET_BRIDGE_ROLLBACK_VERIFY_FAILED`, run `probe`, then run `restore` with the newest good backup and `--recreate`.
4. Last resort: copy the `.prev` files back by hand, keeping the same owner and mode, and run `deploy`.

**Deploy note.** The compose change (the status mount) is part of the
privileged root bundle. It takes effect only after the reviewed reinstall
of the staging capability (see below). Until then the deployed compose has
no status mount, and `connector_health` reports `credential_renewal` as
`NOT_CONFIGURED`.


## Automatic staging capability (one-time authorized host installation)

The staging-push workflow now requests deployment through a fixed root-owned entry point rather than uploading scripts for root execution. The installer must run once as an authorized VPS administrator from a clean, reviewed, full-SHA checkout of this repository. Run `bash infrastructure/product-admin/release/install-staging-capability.sh FULL_REVIEWED_SHA`. The helper accepts only exact staging-push CI-certified service digests, checks the installed privileged bundle against the candidate revision and keeps production credentials out of staging. Normal application releases do not need host approval. Changes to the privileged bundle itself require a reviewed reinstall. Missing service-specific runtime/migration configuration or source-owned bridge enrollment still fails closed; this is not automatic authorization of S3–S7 business activation. The helper prepares configured service infrastructure, backs up staging data, previews and applies candidate migrations, deploys and verifies images, and records an automatic deployment receipt. This path requires live-host verification before certification.

### Managed non-secret env keys

`release/pa-staging-managed-env.py` (part of the root bundle) names the only
keys the capability keeps in the operator env files during `auto-deploy`:
`PIC_HQ_GOVERNED_PRODUCTS=karryam` in `product-integration-core.env`, and
`KARRYAM_ADMIN_ENABLED_COMMANDS=*` plus the removal of the retired
`KARRYAM_ADMIN_ROLE_MAP` in `karryam-admin.env`. Every other line is preserved.
The reconciled copy is validated inside the candidate images
(`scripts/check-config.js`) before it replaces the file (owner and mode kept);
the previous file stays in the run directory (`env-before/`). Secret, URL,
path or credential names are refused by the helper itself.

Because the helper is root-installed, adding or changing a managed key takes
effect only after the reviewed reinstall: run the `CA Mail staging operations
(manual)` workflow on `staging` with operation
`install-product-admin-staging-capability`, target `staging` and confirm
`INSTALL_STAGING_PRODUCT_ADMIN_CAPABILITY` (it requires the `production`
environment approval and green exact-commit CI, and only accepts the current
`staging` head). The next staging push then deploys and reconciles.
