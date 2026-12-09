# CF Meet Admin: independent Product Admin service

CF Meet Admin is HQ's Product Admin runtime for **CF Meet** (`product_id` `cfmeet`). It implements the Universal Product Admin Protocol for HQ, and it owns the private connection to the **CF Meet Admin Bridge** in the cfmeet repo.

- It is **disabled by default**.
- No CF Meet command runs until all of these hold:
  - the command family is enabled by an operator;
  - R3/R4 commands are certified by two reviewers;
  - the Bridge reports the capability AVAILABLE at runtime;
  - a second staff member approves the exact intent.

```text
HQ Product Integration Core ──(cf-svc-v1 + delegation, unix socket)──▶ CF Meet Admin
CF Meet Admin ──(TLS 1.3 mTLS + HMAC v2 + Ed25519 staff token + approval claim)──▶ CF Meet Admin Bridge ──▶ CF Meet owner services
```

Design: [docs/product-admin/cfmeet-admin-design.md](../../docs/product-admin/cfmeet-admin-design.md).
Two-track plan and Bridge interface v1: [docs/product-admin/cfmeet-admin-parallel-workplan.md](../../docs/product-admin/cfmeet-admin-parallel-workplan.md).

This service is a file-for-file sibling of [services/karryam-admin](../karryam-admin/README.md). Transport, protocol handlers, governed operations, approvals, certifications, Stage A/B pipeline and database governance work the same way. What differs is listed below.

## Bridge contract: DRAFT until Track A's A0 is pinned

| File | Meaning |
|---|---|
| `src/bridge/contracts/cfmeet-backoffice-v1.json` | Pinned metadata, including `contract_status` (`DRAFT` or `PINNED`) and `source_commit` |
| `src/bridge/contracts/cfmeet-capabilities.v1.json`, `cfmeet-bridge-schemas.v1.json`, `cfmeet-event-adapters.v1.json` | Registry, schemas and event adapters, generated from the contract |
| `contract-draft/` | HQ's draft of interface v1, laid out like the cfmeet repo (`services/admin-bridge/docs/contract/`), and its generator `build-draft.js` |

- While `contract_status` is `DRAFT`, configuration **refuses to enable the Bridge in staging or production** (`CFMEET_BRIDGE_CONTRACT_NOT_PINNED`). The draft is only for local development and tests.
- The draft models the agreed wire format and the target end state, so the governed pipeline can be tested.

Re-pinning is a reviewed change:

```bash
# Draft (default checkout = contract-draft/)
node contract-draft/build-draft.js && node scripts/pin-bridge-contract.js --write
# Real contract, after Track A's A0 merges (public repo):
CFMEET_CHECKOUT=/path/to/cfmeet node scripts/pin-bridge-contract.js --write --commit <40-hex merge sha>
# Drift check (CI): exit 1 on any difference
CFMEET_CHECKOUT=/path/to/cfmeet node scripts/pin-bridge-contract.js
```

Before every pin, read "Deviations from HQ interface v1" in `cfmeet/docs/admin/cfmeet-admin-bridge.md`.

## What is specific to CF Meet

- **Scope.** Every Bridge route is zone- and tenant-scoped. The query shapes are a closed, ordered set:
  - `SCOPED`: market, organization, zone, tenant, purpose
  - `SCOPED_PAGE`: SCOPED + limit, cursor
  - `SCOPED_WINDOW`: SCOPED_PAGE + start, end
  - `SCOPED_SEARCH`: SCOPED_PAGE + q

  Discovery uses the first enrolled zone and tenant that the delegation also grants, never "every zone".
- **Purposes.** Only the Bridge's fixed, hyphenated list:
  - support-review, verification-review, abuse-review, billing-review, pricing-change, ops-incident, release-request, privacy-request;
  - metrics-read (staff reads and dataset pulls);
  - admin-ui-capabilities (discovery);
  - event-sync (the worker only).

  Commands use their module's purpose. Feature switch-on requests are `release-request`.
- **Approval claim.** Every `TWO_PERSON` capability carries this claim in the staff token: `{approval_id, capability, requester_ref, approver_ref, intent_digest, decided_at, expires_at}`.
  - It is built from the consumed approval and checked locally with the same rules as the Bridge, before any network call.
  - TWO_PERSON or R3/R4 means `requires_independent_approval`.
- **12-hour approvals.** `cfmeet.governance.approval.propose` allows `ttl_seconds` from 60 to 43,200. The default is 43,200.
- **Approvals inbox.** `cfmeet.governance.read` (READ_ONLY, local records, no Bridge call) serves `approvals-pending`, `approvals-mine` and `approvals/{id}` through the resource routes (`src/modules/approvals-inbox.js`). "Waiting for me" uses the decide path's own second-person rule; reads are scoped, MFA-fresh, audited and sealed-paged like module reads. Proposals record the proposing command's target, reason code and case reference for display (migration 005).
- **Modules.** 17 modules plus platform metadata, from accounts to telecom (design §4). Each has one `cfmeet.<module>.read` capability; commands are `cfmeet.<bridge capability id>`. See `src/modules/catalog.js`.
- **Reports.** 16 reports (`src/modules/reports.js`):
  - Bridge summaries: meeting activity, communications metrics, partner usage, finance usage, estimated charges (withheld under partial coverage), plan spread, and service health.
  - Local projection queues by state: verification, safety (4 owners), partner workspaces, Partner Portal accounts (`partner_accounts`, from `partner.account.changed.v1`), and incidents (4 owners). Owners are never added together.
  - Pipeline reports.
  - Telecom stays an explicit blocked dependency.
- **Datasets.** The 8 Bridge datasets (Track A §11) are pulled by the worker every `CFMEET_BRIDGE_DATASET_PULL_SECONDS` from `GET /datasets/{id}` (SCOPED_WINDOW, `metrics-read`).
  - Each metric per UTC day becomes one HQ metric observation.
  - A value is OBSERVED only for a non-null integer under COMPLETE coverage; otherwise it is UNAVAILABLE.
  - Unknown metric names are refused.
  - `cfmeet.sync_health` is HQ-local.
  - Only datasets listed in `CFMEET_ADMIN_CERTIFIED_DATASETS` are pulled or served.
- **Events.** The worker reads `hq.events.feed` (`GET /hq/events`, SCOPED_WINDOW, `event-sync`) as pinned: `HqEventPage {items, next_cursor}` of `HqEvent {sequence, event_id, type, producer, subject {kind, id}, state, version, occurred_at, appended_at}`.
  - **Paging.** It asks after the partition's committed cursor (`last_sequence`, the last sequence it applied) and follows `next_cursor` until it is null (at most 20 pages per run). `next_cursor` must be the last item's sequence; anything else fails the run (`FEED_CURSOR_INVALID`) before an item is applied. Items must increase in sequence; a regression is quarantined and holds the partition (`SEQUENCE_ANOMALY`).
  - **Verification.** Each item is checked against its pinned adapter: the type must be pinned (`EVENT_TYPE_UNKNOWN`), the producer must be an adapter's source for that type (`SOURCE_MISMATCH`), the subject kind must be the adapter's entity type (`ENTITY_TYPE_MISMATCH`), and every declared field (`{type, pattern, format, minimum, source}`, read from the item member `source` names by `declaredPayload`) must be present and valid (`PAYLOAD_FIELD_MISSING`, `PAYLOAD_FIELD_INVALID`). The page is first validated against the pinned schema by the Bridge client.
  - **Fail closed.** An item that fails verification is quarantined (metadata and digest only) and holds the partition at that sequence: nothing after it is applied or ACKed until an operator releases the hold, and the release re-reads the same item.
  - **Application.** A verified item becomes the projection `(producer, adapter entity type, subject id)` at `version`, with the declared payload only (e.g. `{account_id, state, version, occurred_at}`), in the partition's scope. Older versions are fenced, version gaps are recorded. The same `event_id` with the same owner content (at any sequence) is applied once; with other content it is an integrity incident (`EVENT_ID_DIGEST_CONFLICT`, held).
  - **ACK.** Only the committed cursor is ACKed, as `<CFMEET_BRIDGE_FEED_CONSUMER>.p-<digest of the partition key>` (the Bridge's consumer rule is `^[a-z][a-z0-9._-]{0,63}$`, so the configured consumer is at most 40 characters of that alphabet).
  - **One scope.** An `HqEvent` carries no scope: every scoped query reads the same product feed, so `CFMEET_BRIDGE_FEED_SCOPES` holds exactly one scope.
  - **Coverage.** Reconciliation reads `hq.projections.status` and records the Bridge `events.inbox` projection's coverage for every adapter source; local report counts are withheld unless it is COMPLETE with no open gaps. It also rewinds `CFMEET_BRIDGE_FEED_REWIND_EVENTS` sequences to catch late-visible items.
  - Local reports group by declared fields only (`state`): the feed carries no kind or severity.
  - No snapshot-backfill contract exists: open entity gaps are reported (`BACKFILL_CONTRACT_NOT_AVAILABLE`), never filled in.
- **Container.** uid/gid **10003**, unix socket `/run/cosmicforge/cfmeet-admin.sock` (mode 0660), no `EXPOSE`.

## Run, test, migrate

```bash
cd services/cfmeet-admin
npm ci
npm run check
npm test                                   # PostgreSQL suites skip without a database
CFMEET_ADMIN_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/postgres npm test   # disposable server only
```

- The PostgreSQL suites create and drop their own databases and roles. Never point them at staging or production.
- The restore drill also needs `pg_dump` and `pg_restore` on `PATH` (or `PG_BIN`).
- Migrations are forward-only and use a separate credential that the server never reads:

```bash
CFMEET_ADMIN_MIGRATION_DATABASE_URL=postgresql://<migrator>@<host>/cfmeet_admin CFMEET_ADMIN_RUNTIME_ROLE=cfmeet_admin_runtime npm run migrate
```

## Configuration

See `.env.example`.
- Every secret comes from an operator-mounted file, referenced by an absolute path.
- Each trust boundary needs its own key. The service keys, delegation keys, Bridge HMAC key and continuation-token key may never share key material.
- Staff tokens use acr `urn:cosmicforge:acr:mfa`; the worker uses `urn:cosmicforge:acr:workload` with bridge role `cfmeet.source_sync`.
- Default issuer and audience: `cosmicforge-hq` and `cfmeet-admin-bridge`.
- HQ product-grant roles (design §6) map 1:1 to Bridge roles through `CFMEET_ADMIN_ROLE_MAP`.

## Bridge credential renewal

HQ's root agent `infrastructure/product-admin/staging/bridge-credentials/` renews the Bridge client certificate, HMAC key and staff key and applies CF Meet's server-pin and CA-bundle changes (protocol: `docs/product-admin/cfmeet-bridge-credential-rotation-protocol.md`). The service's part:
- `scripts/bridge-probe.js`: the agent's verification probe, run as `docker exec cf-product-admin-staging-cfmeet-admin-1 node scripts/bridge-probe.js` after every swap. It loads the normal configuration and, through the configured transport, performs a signed `bridge.health.read` (purpose `ops-incident`) and `bridge.capabilities.read` as `hq-cfmeet-bridge-credentials-probe` with the first mapped role the Bridge ceiling lets read health (`cfmeet.viewer`, `cfmeet.platform_ops`, `cfmeet.release_manager`, `cfmeet.security_admin`; never the feed role), plus, while the feed is on, one read-only `hq.events.feed` page as the feed principal. It prints one JSON line of outcome codes (`health`, `capabilities`, `feed`; exit 0 = all SUCCESS, `feed` may be `NOT_ENABLED`). `CFMEET_BRIDGE_PROBE_SUBJECT` / `CFMEET_BRIDGE_PROBE_ROLE` override the staff identity.
- `CFMEET_BRIDGE_RENEWAL_STATUS_DIR` (set by the staging compose to the read-only mount `/run/cfmeet-bridge-rotation/status`): the agents' `hq.json` and `cfmeet.json` are re-validated and shown in the `connector_health` report (`credential_renewal`: per credential side, key id, `not_after`, days left, band 90/60/30/7, state, last rotation), in `/health/ready` (`credential_renewal: {state, min_days_left}`, never affects readiness) and as metrics (`cfmeet_admin_bridge_credential_expiry_timestamp_seconds`, `_days_left`, `_state`, `_status_age_seconds`, `_status_readable`). Alert rules: `CfmeetBridgeCredential*` in `infrastructure/product-admin/monitoring/alerts.yml`.
- Operator view and recovery: "Automatic credential renewal" in `docs/product-admin/cfmeet-admin-go-live.md`.

## External blockers (operator action required)

- Track A's A0 merged and pinned (`contract_status: PINNED`). Until then the Bridge cannot be enabled outside test and development.
- HQ ↔ CF Meet Admin service and delegation keys, and the manifest signer `cfmeet-staging-manifest-2026-11` enrolled in PIC's trust store.
- Database `cfmeet_admin`, with roles `cfmeet_admin_migrator` and `cfmeet_admin_runtime`, on the staging host.
- Bridge enrollment at CF Meet (S3): HQ client certificate fingerprint, HMAC key, staff-token key, and a signed read-only access policy.
  On the HQ host, `node scripts/bridge-enrollment.js prepare --dir <secrets dir>` generates the client key, CSR and staff key (the keys never leave the host; needs the openssl CLI). Once CF Meet returns the certificate, CA bundle and HMAC key, `node scripts/bridge-enrollment.js verify --dir <secrets dir>` runs the startup trust checks on them before the Bridge is enabled. See `--help` and step 4 of `docs/product-admin/cfmeet-admin-go-live.md`.
- Privileged S1/S2 host steps run by an authorized operator, as for Karryam (`BLOCKED_PRIVILEGED_HOST_OPERATION` from GitHub Actions).
