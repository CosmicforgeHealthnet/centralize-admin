# Karryam Admin — independent Product Admin service

Karryam Admin is the independent administrative runtime for the Karryam product. It implements the **Universal Product Admin Protocol v1** for Headquarters (HQ) and owns Karryam's private, read-only connection to the Karryam Backoffice Bridge. It is **disabled by default**. Centralized Admin (HQ) is the authority: HQ sections decide who may see or run what, HQ approvals authorize high-risk commands, Karryam Admin carries the command, and the Bridge executes it in the owning service, which keeps its own process (build plan `hq-control-build-plan-2026-12-05`, C1 to C5).

```text
HQ Product Integration Core ──(cf-svc-v1 + delegation, private transport)──▶ Karryam Admin
Karryam Admin ──(TLS 1.3 mTLS + HMAC v2 + Ed25519 staff assertion)──▶ Karryam Backoffice Bridge ──▶ native owner services
```

HQ never calls the bridge or any Karryam operational database. Karryam Admin never connects to HQ's database or to Karryam source databases; it has its own dedicated administrative database.

## What works now

- Own Node.js 22 runtime (`src/server/index.js`), strict fail-closed configuration, structured redacted JSON logs, correlation/request IDs, bounded bodies (64 KiB), request/header timeouts, graceful SIGTERM/SIGINT shutdown.
- Private-only listener: Unix socket (default `/run/cosmicforge/karryam-admin.sock`, mode 0660), loopback TCP, or a private-IP TCP listener that **requires** TLS 1.3 mutual TLS with an allowlist of client certificate SHA-256 fingerprints. Wildcard and public addresses are refused.
- All 12 Protocol v1 endpoints under `/internal/product-admin/v1`, mounted through the shared `createProductAdminHandler` kit (`packages/service-clients`): service authentication (cf-svc-v1 HMAC, durable nonce replay protection), delegated staff identity (`cf-product-delegation+jwt`, bound to method/path/body, ≤60 s, durable JTI replay protection), audit-before-execute (no audit, no access), envelope validation.
- Signed product manifest (`product_id` exactly `karryam`) when an operator provisions an Ed25519 signer; otherwise `503 UNAVAILABLE MANIFEST_SIGNER_NOT_PROVISIONED`.
- Pinned KarryGo bridge contract metadata (`src/bridge/contracts/karrygo-backoffice-v1.json`, KarryGo staging `2612918d…`, re-pinned 2026-12-05 after KG1 to KG5: 545 capabilities, 466 READ_ONLY / 66 AVAILABLE / 7 BLOCKED_DEPENDENCY / 6 DISABLED; 541 OpenAPI paths; 131/131 SHA256SUMS entries verified; 12 owner-command families in `karrygo-owner-commands.v1.json`). Source-matrix `AVAILABLE` is artifact state, never runtime authorization. The pinned `StaffAssertion`/`StaffAssertionZones` schemas carry the optional `hq_approval` claim, and the claim this service emits validates against them (tests). The event adapters (`karrygo-event-adapters.v1.json`) are unchanged at this commit.
- Read-only bridge capability discovery (ported from validated PR #36 code): pinned private IP, TLS 1.3 mTLS, HMAC v2, Ed25519 staff assertion with `request_digest`, one fixed path, 256 KiB cap, no redirects. Staff context requires recent MFA (≤300 s), at least one HQ KarryAm section and the bridge market/organization inside the delegated scope — all checked before any network call.
- Dedicated database schema `karryam_admin`: append-only `integration_audit` (triggers + runtime role without UPDATE/DELETE/TRUNCATE), `request_nonces`, `operation_requests`, and the append-only `hq_approval_consumptions` (migration 005).

## Authorization: HQ sections and HQ approvals

The product delegation from Product Integration Core carries two HQ claims (plan C3):

- `sections`: the staff member's effective HQ grants for module `karryam`, e.g. `[{"s":"verification","m":"EDIT"}]`.
- `approval` (only on `operation.submit`): `{id, requester, approver, approved_at, expires_at, command_digest, section}`.

**Permissions.** `src/security/sections.js` is the one table from HQ sections to modules. `VIEW` grants the READ capabilities of every module the section covers (including a module's related collections); `EDIT` adds the module's COMMAND/RETRIEVAL capabilities. A read, report or command not covered by a granted section is refused `403 FORBIDDEN SECTION_NOT_GRANTED` before any network call. Reports open with their domain section or `analytics`. There is no local role map (`KARRYAM_ADMIN_ROLE_MAP` is retired and never read) and no local permission list.

| HQ section | Karryam Admin modules |
|---|---|
| `verification` | verification, media (the verification inbox: case index, provider cases, documents, history, vendor cases, organization submissions, asset cases, outcomes; decisions through `verification.command.submit`) |
| `referral` | referral (programmes, campaigns, campaign leaderboards and the referral ledger; campaign owner actions through `referral.command.submit`) |
| `campaigns` | marketing (plus the HQ campaign submit/cancel commands, notification templates, template catalogues and messages, and the notification owner commands) |
| `support` | support, media (plus the HQ support chat retrievals and commands `hq.chats.*`) |
| `customers` | customer |
| `finance` | wallet, finance (plus Fleet payroll runs and entries) |
| `pricing` | pricing |
| `operations` | taxi, dispatch, hauling, fleet, partner (booking cancellations live in the taxi/dispatch/hauling modules) |
| `providers` | taxi, dispatch, hauling (riders included; plus Fleet provider memberships and the Fleet owner commands) |
| `vendors` | vendor (staff, staff roles and assignments, onboarding/KYB profiles) |
| `platform` | platform, governance, notification |
| `analytics` | analytics |

The Bridge staff assertion carries role `hq_staff` and the permissions of the exact capability being called (always a subset of the HQ grant; the full grant can exceed the Bridge's 128-entry claim). Recent MFA and scope are HQ facts re-checked from the delegation, not a second authorization.

**Approvals.** Owner-command submits (`<domain>.command.submit`, twelve owner domains including notification and partner) decide per action: the manifest declares `approval_actions` (with `requires_independent_approval: false`), the exact actions of the pinned owner dictionary (`karrygo-owner-commands.v1.json`, extracted from KarryGo `shared/go/admincommand` `ActionSpec.RequiresApproval` by the pin script and kept in sync by the drift test) that need an approval, and an approval is required exactly when `params.body.action` is one of them. An action outside the dictionary is refused `OWNER_ACTION_UNKNOWN`. Every other command with `requires_independent_approval` (R3/R4) must carry the HQ `approval` claim. Karryam Admin checks that the requester is the submitting staff member, the approver is someone else, `command_digest` equals `digestOf(command)`, the approval is unexpired and at most 24 hours long, and its section is one the requester holds `EDIT` on and that covers the command. It is consumed exactly once in the same transaction as the operation intent (`hq_approval_consumptions`). The approval travels to the Bridge as the staff-assertion claim

```json
{ "hq_approval": { "approval_id": "<uuid>", "requester_ref": "<staff id>", "approver_ref": "<staff id>",
  "approved_at": "<RFC3339>", "expires_at": "<RFC3339>", "command_digest": "sha256:<hex>" } }
```

and a source body's `approval_id` (sent by HQ as `""` or as the approval ID) is set to the HQ approval ID; an owner action that needs no approval always carries `""` (the owner contract refuses one there), while a presented approval is still verified and forwarded as the claim. An approved command keeps the `requested_at` HQ fixed when it created the action request: it must lie between `approved_at - 24 h - 5 min` and `approved_at + 1 min` (and not in the future), and the approval's `expires_at` caps the lifetime; without an approval the 5-minute window applies. The KarryGo owner contract applies the same approval-bound window (`shared/go/admincommand` `Command.Validate`). There are no local approval commands and no high-risk certification gate; the Bridge and the owning service still give their own answer.

**Retired Bridge-local approvals.** The Bridge answers `410 approval_moved_to_hq` for `<domain>.command.approval.propose|decide` (every owner domain) and `hq.approvals.propose|decide`. They stay in the pinned inventory as kind `RETIRED` (22 capabilities, exposure state `RETIRED`, blocker `APPROVAL_MOVED_TO_HQ`): no section grants them, `KARRYAM_ADMIN_ENABLED_COMMANDS` refuses them (and `*` never lists them), the manifest does not advertise them and the connector refuses to send them. The matching `.read` routes stay readable, so existing approvals remain visible.

## Endpoint behaviour

The scoped staging rollout checks the app and worker images, private network
memberships, and the app's local socket. A successful rollout emits
`PA_KARRYAM_DEPLOYMENT` for the exact staging revision. The signed Backoffice
feed has a separate read-only audit that checks upstream authentication.

If rollout verification fails, the staging capability restores the previous
Karryam images. Leave the recovery journal in place if verification of the
previous release also fails. The next scoped staging rollout reconciles that
journal before replacing the app or worker.

| Endpoint | Behaviour today |
|---|---|
| `GET /health/live` (also `/internal/product-admin/v1/health/live`) | 200 process liveness only |
| `GET /health/ready` | 200 `CONFIGURED` when the database answers, else 503; always `upstream_certified: false`; 503 `DISABLED` when disabled |
| `GET /manifest` | Signed manifest, or 503 `MANIFEST_SIGNER_NOT_PROVISIONED` |
| `GET /capabilities` | Catalog, pinned Bridge contract and registry summary, `modules`, `reports`, the 545-entry `capability_map`; `bridge_live` discovery with a `product.capabilities.read` delegation |
| `GET /datasets` | `karryam.support_operations`, `karryam.verification_pipeline`, `karryam.marketing_campaigns`, `karryam.sync_health` (`NOT_CERTIFIED` unless listed in `KARRYAM_ADMIN_CERTIFIED_DATASETS`) |
| `GET /datasets/{id}/snapshots` | 404 unknown; 503 `DATASET_NOT_CERTIFIED` / `EVENT_SOURCE_NOT_CERTIFIED`; else a consistent snapshot of the latest observations with `through_sequence` |
| `GET /events`, `POST /events/ack` | Derived outbox pages (contiguous sequences) and monotonic HQ ACKs; 503 while the dataset is uncertified or the pipeline is off (never an empty success) |
| `GET /sync/status` | `CERTIFIED` only with a running pipeline and a certified dataset; partitions and heads from the outbox |
| `POST /operations` | Governed pipeline: disabled capabilities durably `REJECTED`; enabled R1/R2 commands recorded, dispatched once, settled by owner evidence (`UNKNOWN_OUTCOME` otherwise); a command needs `EDIT` on a covering HQ section, and R3/R4 also the HQ approval |
| `GET /operations/{id}`, `GET /audit/{id}` | Requester-only status with authoritative readback of unsettled operations; sanitized audit trail |
| `GET /resources/...`, `GET /reports/...` (1.1) | Scoped module reads and reports through the pinned Bridge connector or local projections (see below) |

### Sections 6–8 (this service)

- **Modules (Section 6).** 19 modules cover all 545 pinned Bridge capabilities
  (`src/modules/catalog.js`). Reads: Protocol 1.1 `GET /resources/{module read
  capability}/{Bridge collection}[/{id}]` — scoped, bounded (≤100, ≤31 days),
  purpose-bound, sealed continuation tokens, audited, sensitive-access logged.
  Reports: `GET /reports/karryam.report.<id>` (14 reports, `src/modules/reports.js`).
  Commands: `POST /operations` governed pipeline (`src/operations/service.js`);
  `KARRYAM_ADMIN_ENABLED_COMMANDS` is `*` (every pinned source command whose
  matrix state is AVAILABLE or BLOCKED_POLICY), `none`, or exact IDs; unset or
  empty means `*` on staging and none elsewhere. R3/R4 commands are carried
  like any other and need an HQ approval at submission.
- **Connector (Section 7).** `src/bridge/client` + pinned registry
  `src/bridge/contracts/karrygo-capabilities.v1.json` (regenerate and review with
  `KARRYGO_CHECKOUT=... node scripts/pin-bridge-contract.js [--write]`; CI fails
  on drift).
- **Pipeline (Section 8).** Stage A worker `node src/worker/index.js` (Bridge
  feed → inbox → projections → derived outbox, ACK after commit); Stage B is
  served by `/events`, `/events/ack`, `/sync/status`, `/datasets/{id}/snapshots`
  from the derived outbox. Operator tools: `node scripts/pipeline-ops.js
  status | reconcile [--full-backfill] | release-hold --partition .. --resolution .. --operator ..`.

### HQ verification inbox and referral campaigns (snapshot reads)

HQ syncs both through Protocol 1.1 resource reads, not through a dataset:

| HQ view | Read (`GET /resources/{module read}/{collection}[/{id}]`) |
|---|---|
| Verification inbox (one inbox, every subject type) | `karryam.verification.read` / `verification.resources.verification-cases` (case index with origin fields), `verification.resources.verification-outcomes`, plus `provider-cases`, `provider-case-documents`, `provider-case-history`, `vendor-cases`, `vendor-case-findings`, `organization-submissions`, `asset-capability-cases` (`.list` and `.detail`) |
| Referral campaigns | `karryam.referral.read` / `referral.resources.programmes`, `referral.resources.campaigns`, `referral.resources.campaign-leaderboards` (`.list` and `.detail`) |

Each list is scoped (market, organization, zone, tenant), windowed (`start`/`end` at most 31 days, by update time), bounded (`limit` at most 100) and paged with sealed continuation tokens. Decisions go through `POST /operations` with `karryam.verification.command.submit` (APPROVE, REJECT, REQUEST_MORE_INFO, SUSPEND on vendor cases, organization submissions and provider cases) and `karryam.referral.command.submit` (CREATE_CAMPAIGN_DRAFT, UPDATE_CAMPAIGN_DRAFT, PUBLISH_CAMPAIGN_TERMS, SCHEDULE/ACTIVATE/PAUSE/RESUME/END/CANCEL_CAMPAIGN, INCREASE_CAMPAIGN_BUDGET on subject `programmes/karryam`). An HQ approval is needed exactly for the actions the owner marks RequiresApproval (see Approvals): APPROVE and SUSPEND, and SCHEDULE/ACTIVATE/END_CAMPAIGN and INCREASE_CAMPAIGN_BUDGET; drafts, terms, pause, resume, cancel, REJECT and REQUEST_MORE_INFO run with EDIT alone.

There is deliberately no `karryam.verification_inbox` or `karryam.referral_campaigns` dataset yet. The Stage A pipeline only projects Bridge feed events, and KarryGo `shared/go/adminevents` (pinned in `karrygo-event-adapters.v1.json`) exports exactly three types: support cases, vendor verification cases and notification campaigns. Owner-resource snapshots always report coverage `CONTEXT_SCOPED_PARTIAL` and are limited to a 31-day update window, so gauges derived from them could never be `OBSERVED` under this service's truthfulness rule (missing data is never zero). A dataset becomes possible once KarryGo exports verification-case (all subjects) and referral-campaign events through `adminevents`; then add an adapter, a dataset definition in `src/sync/datasets.js` and a snapshot backfill in `src/sync/bridge-consumer.js`, following the support-case pattern.

Evidence and blockers: [docs/product-admin/sections-6-8-implementation-report.md](../../docs/product-admin/sections-6-8-implementation-report.md).

## Run, test, migrate

```bash
cd services/karryam-admin
npm ci
npm run check
npm test                                  # Postgres test skipped
KARRYAM_ADMIN_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55432/postgres npm test   # disposable server only
```

The Postgres test creates and drops its own `ka_test_*` database and roles. Never point it at staging or production.

Migrations are forward-only and use a separate credential that the server never reads:

```bash
KARRYAM_ADMIN_MIGRATION_DATABASE_URL=postgresql://<migrator>@<host>/<db> KARRYAM_ADMIN_RUNTIME_ROLE=<runtime_role> npm run migrate
```

The runner takes an advisory lock, applies each file in its own transaction, records SHA-256 checksums and refuses to continue if an applied file changed. It never creates roles or passwords; the operator provisions a migration (owner) role and a runtime login role. **Rollback/restore:** take a `pg_dump` of the Karryam Admin database before migrating; to roll back, restore that dump (there are no down-migrations). The schema holds only integration metadata, nonces and rejected-operation records.

## Container

```bash
docker build -f services/karryam-admin/Dockerfile -t karryam-admin:local .   # from the repository root
```

Non-root (uid/gid 10001), no `EXPOSE`, default Unix socket in `/run/cosmicforge` (mount a host directory shared only with the approved Product Integration Core group). `Dockerfile.dockerignore` limits the build context to the shared packages and this service.

## Configuration

See `.env.example`. Every secret comes from an operator-mounted file referenced by an absolute path. Enabling the service without any required value stops startup with a sanitized reason code (for example `KARRYAM_ADMIN_ENVIRONMENT_REQUIRED`). Runtime and migration database URLs must differ.

## External blockers (operator action required)

- Approved HQ ↔ Karryam Admin service keys and delegation keys (`*_KEYS_FILE`), and the HQ registry's approved workload identity/fingerprint.
- Production/staging manifest signing key enrollment in the HQ trust store (no signer identity is invented here).
- Karryam Admin database, migration role and runtime role on the target host.
- KarryGo bridge trust enrollment: HQ client certificate fingerprint, HMAC key ID, staff Ed25519 key ID, issuer/audience, the `hq_staff` role, acceptance of the `hq_approval` claim (plan C5) and market/organization policy.
- Private network/socket provisioning via the approved GitHub Actions deployment workflow (no direct VPS access, no public ingress).
