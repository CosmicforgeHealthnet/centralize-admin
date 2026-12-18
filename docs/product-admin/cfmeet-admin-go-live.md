# CF Meet Admin go-live: connecting HQ to the CF Meet Admin Bridge

Joint checklist for HQ (centralize-admin) and CF Meet (cfmeet). It covers
everything between "code is built" and "CF Meet Admin reads are live in HQ
staging". The HQ half is maintained here. The CF Meet half is drafted by the
CF Meet bridge track and lives in `docs/operations/admin-bridge-runbook.md` in
the cfmeet repository (cfmeet PR #133). Where the two differ, stop and
reconcile them before continuing.

**Who does what.** Host steps (Bridge network and relay, S1/S2, CF Meet releases) are privileged
operator steps. Coding agents never access either host. HQ host steps run
through the `Product Admin staging operations` GitHub Actions workflow.
**Secrets never go into git, chat, tickets or CI logs.** Operators carry them
as sealed files.

## Where things stand (2026-11-29)

| Item | State |
|---|---|
| HQ: `services/cfmeet-admin` | Built. The image is built and smoke-tested in CI. In staging it starts with every flag off |
| HQ: pinned Bridge contract | cfmeet contract 2.2.0 (response envelope `1.0`): 139 reads and 124 commands are in the contract, including the channel verification and moderation family (ADR 0072) and the Partner Portal controls (ADR 0075: partner accounts, support desk, status page, changelog, go-live request-info; event adapters `partner.account.changed.v1` and `partner.ticket.changed.v1`, every adapter with declared fields). The pinned commit is recorded in `cfmeet-backoffice-v1.json`. **This is a contract pin only: nothing is live** |
| HQ: Bridge network | HQ staging and CF Meet production share one VPS, so the default transport is **same-host** (`PA_CM_BRIDGE_MODE=same-host`): `cf-staging-cfmeet-bridge` (`10.231.14.0/28`) is internal and holds exactly CF Meet Admin (`.3`), its worker (`.4`) and CF Meet's relay `cfmeet-admin-bridge-hq-relay` (`.2`). Rehearsed in Infrastructure Security CI with a stand-in relay; the tunnel transport stays available for separate hosts |
| CF Meet: Bridge runtime | **Dark.** The bridge container runs in CF Meet production at `958e4d60` with every flag off. CF Meet's activation reconciliation (2026-11-29) shows `activate-admin-bridge` recorded but not yet verified; `activate-admin-bridge-hq`, the owner families (including `-messaging`) and `-hq-commands` have not run, and HQ is not enrolled |
| CF Meet: event feed | `hq.events.feed`/`hq.events.ack` are served from contract 2.0.0, so the HQ worker uses them once the Bridge is live and `CFMEET_BRIDGE_FEED_ENABLED=true` |
| CF Meet: datasets | All 8 datasets have owner sources in contract 2.0.0. Figures appear only after the Bridge is live and its collector has run |
| CF Meet: commands | In the contract, but **keep every command disabled** (`CFMEET_ADMIN_ENABLED_COMMANDS` empty) until CF Meet confirms each family is live. See step 7 |

## Gates (decisions, not technical steps)

| Gate | Decision | Owner |
|---|---|---|
| G1 | HQ **staging** connects to CF Meet **production**; CF Meet has one environment. **Decided 2026-11-20 by the product owner: read and modify, full functionality.** Every command still goes through HQ's governance: allowlist, independent approval for R3/R4 and two-person commands, audit, and readback on an unknown outcome. Commands only become possible as CF Meet serves them (see step 7) | Product owner (decided) |
| G2 | A window in CF Meet's single production release slot, to merge #133 and run the dark release. It is shared with the CF MEET and CF Meet Platform sessions, and needs their "slot free" plus the owner's go-ahead | Product owner, CF Meet release |
| G3 | Each HQ stage S3–S7 is closed with `complete-stage` evidence and an independent approver | HQ operator, approver |

## Agreed values (not secret)

| Setting | HQ (`cfmeet-admin.env`) | CF Meet bridge |
|---|---|---|
| Transport (same-host, primary) | `PA_CM_BRIDGE_MODE=same-host` (default); HQ creates `cf-staging-cfmeet-bridge` (`--internal`, `10.231.14.0/28`, `.1` Docker gateway); `cfmeet-admin` `10.231.14.3`, `cfmeet-admin-worker` `10.231.14.4` (fixed in HQ's compose) | relay `cfmeet-admin-bridge-hq-relay` joins `cf-staging-cfmeet-bridge` from CF Meet's compose with `ipv4_address: 10.231.14.2`, no host port; ACL allows `10.231.14.3` and `10.231.14.4` only |
| Endpoint (same-host) | `CFMEET_BRIDGE_ORIGIN=https://admin-bridge.cfmeet.internal:8460` (SNI), `CFMEET_BRIDGE_ADDRESS=10.231.14.2`, leaf fingerprint pinned (`CFMEET_BRIDGE_SERVER_FINGERPRINTS`); repository variables `PRODUCT_ADMIN_CM_BRIDGE_MODE` unset or `same-host`, `PRODUCT_ADMIN_CM_BRIDGE_ADDRESS` unset or `10.231.14.2`, `PRODUCT_ADMIN_CM_BRIDGE_PORT=8460` | nginx stream passthrough (pure TCP/TLS) on `10.231.14.2:8460` to the bridge on 8443; the Bridge terminates mTLS; 8460 is never published on the host |
| Transport (tunnel, separate hosts only) | `PA_CM_BRIDGE_MODE=tunnel`, HQ end `10.250.0.2`; `CFMEET_BRIDGE_ADDRESS=10.250.0.1`; repository variables `PRODUCT_ADMIN_CM_BRIDGE_MODE=tunnel`, `PRODUCT_ADMIN_CM_BRIDGE_ADDRESS=10.250.0.1` | `10.250.0.1`, `ADMIN_BRIDGE_HQ_LISTEN_ADDRESS=10.250.0.1`, `ADMIN_BRIDGE_HQ_ALLOWED_SOURCE=10.250.0.2`; 8460 allowed only on `wg0` from `10.250.0.2` |
| HQ client identity | `CFMEET_BRIDGE_CLIENT_URI=cf://staging/product-admin/cfmeet` | `ADMIN_BRIDGE_HQ_WORKLOAD_URI=cf://staging/product-admin/cfmeet` |
| Bridge-internal | (none) | `CF_ORGANIZATIONS_BASE_URL` (set by `activate-admin-bridge`); the bridge's own signing key `CF_SERVICE_AUTH_KEY_ID` / `CF_SERVICE_AUTH_PRIVATE_KEY_FILE` (from the release template) |
| Signing | `CFMEET_BRIDGE_ISSUER=cosmicforge-hq`, `CFMEET_BRIDGE_AUDIENCE=cfmeet-admin-bridge` | `enroll-staff-key --issuer cosmicforge-hq --audience cfmeet-admin-bridge` |
| Key ids | `CFMEET_BRIDGE_SERVICE_KID=hq-cfmeet-hmac-2026-11`, `CFMEET_BRIDGE_STAFF_KID=hq-cfmeet-staff-2026-11` | the same kids at enrolment |
| Scope | `CFMEET_ADMIN_MARKET=GLOBAL`, `CFMEET_ADMIN_ORGANIZATION=cfmeet`, `CFMEET_ADMIN_ZONES=production` | `ADMIN_BRIDGE_ENROLLED_MARKETS=GLOBAL`. There is no bridge-side zone setting: the zone is enforced per request against HQ's token `zone_scopes`, so production-only is decided by `CFMEET_ADMIN_ZONES` |
| Tenant | `CFMEET_ADMIN_TENANTS=<first-party Platform Access tenant UUID>`, lowercase. Staging refuses anything else | `ADMIN_BRIDGE_ENROLLED_TENANTS=<the same UUID>`, lowercase enforced. The operator reads it from Platform Access (the FIRST_PARTY tenant) at S3 |
| Assurance | `CFMEET_ADMIN_ACR=urn:cosmicforge:acr:mfa`; feed `CFMEET_BRIDGE_FEED_ACR=urn:cosmicforge:acr:workload` | `ADMIN_BRIDGE_STRONG_ACR`, `ADMIN_BRIDGE_WORKLOAD_ACR` with the same values |
| Roles | `CFMEET_ADMIN_ROLE_MAP` is the identity map over `cfmeet.viewer`, `cfmeet.support`, `cfmeet.trust_safety`, `cfmeet.verification.reviewer`, `cfmeet.partner_ops`, `cfmeet.finance`, `cfmeet.pricing.editor`, `cfmeet.pricing.approver`, `cfmeet.platform_ops`, `cfmeet.security_admin`, `cfmeet.release_manager`; worker `CFMEET_BRIDGE_FEED_ROLE=cfmeet.source_sync` | the same 11 staff roles plus `cfmeet.source_sync` in the signed access policy |
| Worker | `CFMEET_BRIDGE_FEED_SUBJECT=hq-cfmeet-worker`; `CFMEET_BRIDGE_FEED_CONSUMER=<approved name>` (lower case `a-z0-9._-`, at most 40 characters: the ACK consumer is `<name>.p-<digest>`); `CFMEET_BRIDGE_FEED_SCOPES` holds exactly one scope | the subject is not pinned |

## Steps

### 1. Same-host Bridge network (operators; can start now)

HQ staging and CF Meet production run on one VPS, so HQ reaches the relay on
an internal Docker network; no tunnel and no egress allowlist are needed.
Details and checks: `infrastructure/product-admin/staging/README.md`,
"CF Meet Bridge connectivity".

1. On HQ: leave `PRODUCT_ADMIN_CM_BRIDGE_MODE` unset (or `same-host`) and
   `PRODUCT_ADMIN_CM_BRIDGE_ADDRESS` unset (or `10.231.14.2`; clear an old
   tunnel address, same-host refuses it), `PRODUCT_ADMIN_CM_BRIDGE_PORT=8460`.
   `prepare-host` creates `cf-staging-cfmeet-bridge` as `--internal`
   `10.231.14.0/28`. A host prepared earlier in tunnel mode is switched by
   `prepare-host` only while nothing is attached: run `disable` first.
2. On CF Meet: attach `cfmeet-admin-bridge-hq-relay` to the external network
   `cf-staging-cfmeet-bridge` with `ipv4_address: 10.231.14.2`, no host port,
   ACL `10.231.14.3` and `10.231.14.4` only. It joins no other HQ network, and
   HQ's CF Meet Admin and worker join no CF Meet network.
3. `preflight` then reports `cfmeet_bridge_same_host_boundary` PASS (exact
   membership, fixed addresses, no 8460 on the host); before the relay is
   attached it is `PENDING_EXTERNAL`.

**Alternative for separate hosts (tunnel).** Only if the CF Meet Bridge moves
to another host: configure WireGuard peers on the HQ staging host
(`10.250.0.2`) and the CF Meet host (`10.250.0.1`), on `10.250.0.0/30`
(RFC 1918 only; HQ refuses `100.64/10`); on CF Meet allow TCP 8460 only on
`wg0`, only from `10.250.0.2`; on HQ set `PRODUCT_ADMIN_CM_BRIDGE_MODE=tunnel`,
`PRODUCT_ADMIN_CM_BRIDGE_ADDRESS=10.250.0.1` and
`PRODUCT_ADMIN_CM_BRIDGE_PORT=8460`, then re-run `prepare-host`. The HQ host
must not publish 8460 in either mode.

### 2. HQ S1/S2 (HQ operator; no CF Meet dependency)

Follow `infrastructure/product-admin/staging/README.md`. Run `prepare-host`
(including the CF Meet Bridge network and its firewall rules), write the env and secret
files, prepare the database roles, `preflight`, `migrate-apply`, `deploy`,
`attach-gateway`, then `complete-stage S1`/`S2`. CF Meet Admin is deployed with
`CFMEET_ADMIN_ENABLED=false`, `CFMEET_BRIDGE_ENABLED=false` and
`CFMEET_BRIDGE_FEED_ENABLED=false`.

**One command on the HQ host.** Once the S3 enrolment files are in
`secrets/cfmeet-admin/` (step 4), the HQ operator provisions everything else
for CF Meet Admin with one idempotent root command. That covers the env
files, keys, signer, DB password, PIC endpoint and signer registration, and
`prepare-host` for `cf-staging-cfmeet-bridge`/`cf-staging-cfmeet-admin-db`:

```sh
sudo bash <checkout>/infrastructure/product-admin/staging/bootstrap-cfmeet-admin.sh
```

It writes the agreed values above, with every flag `false` and no commands.
It never overwrites a file and prints no secret. It refuses inconsistent
states without writing anything. Details:
`infrastructure/product-admin/staging/README.md`, "One-command bootstrap".
Then deploy: re-run the failed push run of `Product Admin staging operations`,
or push to `staging`. With no repository variables set, the defaults are
correct: automatic delivery on, CF Meet Admin included, same-host transport.

### 3. CF Meet dark release (CF Meet; gate G2)

Merge cfmeet #133, then run a coordinated release: bridge database, roles,
migrations, container, every `ADMIN_BRIDGE_*` flag off. See the CF Meet
runbook.

### 4. S3 trust enrolment (both sides)

**HQ generates its keys on the HQ host.** The private keys never leave it.
Write them under `/etc/cosmicforge/staging/secrets/cfmeet-admin/` (dir 0750
root:10003, files 0440).

Use the helper `services/cfmeet-admin/scripts/bridge-enrollment.js`
(`node scripts/bridge-enrollment.js --help`). `prepare` needs Node 22 and the
openssl CLI (1.1.1 or newer). The cfmeet-admin image does not install the
openssl CLI, so run `prepare` from a checkout of this repository on the host:

```sh
cd <checkout>/services/cfmeet-admin
node scripts/bridge-enrollment.js prepare --dir /etc/cosmicforge/staging/secrets/cfmeet-admin --environment staging
chown root:10003 /etc/cosmicforge/staging/secrets/cfmeet-admin /etc/cosmicforge/staging/secrets/cfmeet-admin/*
```

`prepare` writes `bridge-client.key` (EC P-256, 0440), `bridge-client.csr`
(SHA-256, CN `cosmicforge-hq-cfmeet-admin`, EKU clientAuth, exactly one URI SAN
`cf://staging/product-admin/cfmeet`) and `bridge-staff-ed25519.pem` (0440). It
refuses to run if any of them already exists, and checks its own CSR before
writing it. It prints only public material: the CSR path and sha256, the staff
public key as 64 hex characters, and the kids (`--staff-kid` defaults to
`hq-cfmeet-staff-2026-11`).

**Fallback without the helper** (the same material by hand):

```sh
cd /etc/cosmicforge/staging/secrets/cfmeet-admin
# mTLS client key and CSR: EC P-256 / SHA-256, EKU clientAuth, exactly one URI SAN
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out bridge-client.key
openssl req -new -sha256 -key bridge-client.key -subj "/CN=cosmicforge-hq-cfmeet-admin" \
  -addext "subjectAltName=URI:cf://staging/product-admin/cfmeet" \
  -addext "extendedKeyUsage=clientAuth" -out bridge-client.csr
# Ed25519 staff assertion key, and its raw public key as 64 hex characters
openssl genpkey -algorithm ED25519 -out bridge-staff-ed25519.pem
openssl pkey -in bridge-staff-ed25519.pem -pubout -outform DER | tail -c 32 | xxd -p -c 64
```

**HQ → CF Meet (sealed):** `bridge-client.csr`, the staff public key hex, and
the staff kid `hq-cfmeet-staff-2026-11`. These are public material, but they
still travel through the operator channel so they cannot be swapped in transit.

**CF Meet → HQ (sealed):**

- `bridge-client.pem`: the signed client certificate.
- `bridge-ca.pem`: the bundle of CF Meet's private CA that issued
  `admin-bridge.cfmeet.internal`.
- The sha256 fingerprint of the `admin-bridge.cfmeet.internal` leaf, which goes
  in `CFMEET_BRIDGE_SERVER_FINGERPRINTS`.
- `bridge-hmac-key`: the HMAC v2 key, generated on the CF Meet side as base64url
  text of at least 32 bytes:
  `head -c 32 /dev/urandom | basenc --base64url -w0 | tr -d '='`.
  **It is the identical file on both sides.** HQ reads it as `bridge-hmac-key`;
  the bridge reads it as `ADMIN_BRIDGE_HMAC_KEY_DIR/hq-cfmeet-hmac-2026-11.key`.
  Both decode it, and the bridge refuses a raw binary file.

**HQ checks the returned material** as soon as it is in the secrets directory
(files 0440 root:10003), before the Bridge is enabled. `verify` needs no
openssl, so it also runs in the deployed cfmeet-admin image:

```sh
node scripts/bridge-enrollment.js verify --dir /etc/cosmicforge/staging/secrets/cfmeet-admin --environment staging
# or, in the image (read-only mount, no network):
docker run --rm --network none -v /etc/cosmicforge/staging/secrets/cfmeet-admin:/secrets:ro \
  --entrypoint node "$CFMEET_ADMIN_IMAGE" scripts/bridge-enrollment.js verify --dir /secrets
```

It uses cfmeet-admin's own startup checks and prints PASS/FAIL for each check:

- `bridge-client.pem` matches `bridge-client.key`;
- it has exactly the URI SAN `cf://staging/product-admin/cfmeet` and EKU clientAuth;
- it stays valid for at least `--min-days` (default 2);
- it chains to `bridge-ca.pem`, which must hold CA certificates;
- `bridge-hmac-key` decodes from base64url to at least 32 bytes. The tool prints
  the sha256 of the decoded key, never the key, so it can be compared with CF
  Meet's enrolment;
- the staff key loads.

It also prints the client certificate's sha256 fingerprint and expiry. It exits
1 if any check fails. Do not continue until it prints `RESULT: PASS`.

Fallback without the helper: `openssl x509 -in bridge-client.pem -noout -ext subjectAltName,extendedKeyUsage -enddate -fingerprint -sha256`,
`openssl verify -CAfile bridge-ca.pem bridge-client.pem`, and compare
`openssl x509 -in bridge-client.pem -noout -pubkey` with
`openssl pkey -in bridge-client.key -pubout`.

**CF Meet enrols HQ** with `admin-bridge-admin`: `enroll-cert`,
`enroll-hmac --kid hq-cfmeet-hmac-2026-11`,
`enroll-staff-key --kid hq-cfmeet-staff-2026-11 ... --issuer cosmicforge-hq --audience cfmeet-admin-bridge`.
Then `policy-ceiling` → edit → `policy-sign` (offline) → `policy-put`, for
policy revision 1: read-only, the 11 staff roles plus `source_sync`,
Organizations reads plus discovery, health and datasets.

**CF Meet activates the bridge for HQ** with the gated release operation
`activate-admin-bridge-hq` (`confirm=hq-enrolled-read-only`). It changes
nothing unless all of the following hold:

- HQ's client certificate and staff key are enrolled and valid for at least
  another day;
- the decoded sha256 of the staged HMAC file equals its enrolment;
- the pinned read-only policy revision is stored and is the newest.

It then enables the bridge (writes stay off), checks `/ready`, and only then
installs the relay (TLS passthrough): same-host, `cfmeet-admin-bridge-hq-relay`
on `cf-staging-cfmeet-bridge` at `10.231.14.2:8460`, admitting only
`10.231.14.3` and `10.231.14.4`; tunnel, `10.250.0.1:8460` admitting only
`10.250.0.2`. Until the relay exists, HQ sees no answer on 8460 (the
`network-probe` result is `PENDING_EXTERNAL`), not a TLS error. Rollback
removes the relay first, then returns the bridge to dark.

**HQ enables trust:** fill in the Bridge section of `cfmeet-admin.env` with the
agreed values, set `CFMEET_ADMIN_ENABLED=true` and `CFMEET_BRIDGE_ENABLED=true`,
then redeploy. cfmeet-admin refuses to start if anything is wrong. For example:

- the client certificate URI or expiry is wrong;
- the client key does not match the certificate;
- the CA file is not a CA;
- the tenant is not a lowercase UUID;
- the contract is not pinned.

**Prove S3:** through HQ, `bridge.health.read` and `bridge.capabilities.read`
(scoped discovery) succeed for a staff member with a CF Meet grant. Record the
evidence, then `complete-stage S3`.

### 5. S4 first event sync

Set `CFMEET_BRIDGE_FEED_ENABLED=true` with the worker settings above, including
an approved `CFMEET_BRIDGE_FEED_CONSUMER` (the feed's ACK uses it). Contract
2.0.0 serves the event feed and its ACK, so the worker syncs events and pulls
the 8 datasets. The worker reads the pinned `HqEventPage` (paging by
`next_cursor`) and projects each verified item; an item it cannot verify is
quarantined and holds the feed (see the service README, Events).

**Prove S4:** the `sync_lag` report shows the partition's committed cursor and
ACK at the Bridge head with no hold; `quarantine_reconciliation` shows no open
quarantine; after a reconcile run, a local projection report (for example
`partner_workspaces`) shows counts with COMPLETE coverage. A dataset shows real figures only once CF Meet's collector has
written days for it; until then it shows coverage NONE with null metrics, never
zero. If a pin ever stops serving the feed, the worker logs
`bridge_event_feed_not_served` and only pulls datasets.

### 6. S5 reads in HQ

On CF Meet: run the activation `activate-admin-bridge` for the Organizations
grants and set `ADMIN_BRIDGE_MODULE_ORGANIZATIONS=true`. On HQ: grant staff the
CF Meet product roles they need. The HQ web pages for CF Meet are frontend
work. Re-pin HQ as further CF Meet slices merge; each slice switches on more
reads.

### 7. S6 commands (owner approved "read and modify")

**Current instruction from CF Meet: keep every command disabled** until it
confirms that command family is live. Contract 2.0.0 lists them, but the Bridge
is dark.

HQ cannot switch on a command the Bridge does not serve:
`CFMEET_ADMIN_ENABLED_COMMANDS` refuses any capability that is DISABLED or
BLOCKED_DEPENDENCY in the pin. As each command family is served:

1. **CF Meet:** serve the command in the contract and set
   `ADMIN_BRIDGE_WRITES_ENABLED=true`. Sign a new access policy revision that
   adds the command permissions for the right roles, then `policy-put`.
2. **HQ:** re-pin, then list the command ids in `CFMEET_ADMIN_ENABLED_COMMANDS`.
   Before an R3/R4 command is exposed, its high-risk certification must be in
   force (Section 11.3).
3. **Governance (unchanged):** every command needs an Idempotency-Key and is
   audited. R3/R4 and two-person commands need an independent approver (12 h
   approvals). An unknown outcome is settled by reading back, never by
   resending.
4. Record the evidence, then run `complete-stage S6`.

**Stay on hold even after the Bridge is live** (in contract 2.0.0, but not
deliverable end to end on the CF Meet side). Keep these out of `CFMEET_ADMIN_ENABLED_COMMANDS`
until CF Meet confirms each one:

| Command | Waiting for |
|---|---|
| `cfmeet.identity.key.issue`, `cfmeet.identity.key.rotate` | Code-complete end to end (the reveal-once screen is in cfmeet #150). Waiting for cfmeet #149 (Platform Access) and #150 (Developer Platform) to be merged **and released to production**, confirmed explicitly by CF Meet |
| `cfmeet.organizations.organization.export` | A Notification Service template for the download email (the owner refuses with a definite 409 until then) |
| `cfmeet.messaging.export.request` | The recipient's claim screen |
| `cfmeet.accounts.user.export` | The Meeting Service's download page for the user (the email link is DOWNLOAD_LINK_EMAIL) |
| `cfmeet.partners.account.state.change` (R3, TWO_PERSON), `cfmeet.partners.account.sign-out` | Partner Portal accounts (contract 2.2.0, cfmeet ADR 0075). Do not enable until CF Meet confirms the family is live (Developer Platform partner accounts released and `ADMIN_BRIDGE_MODULE_PARTNERS` on). The R3 command also needs its two-reviewer high-risk certification |
| `cfmeet.partners.ticket.reply`, `cfmeet.partners.ticket.state.change` | Partner support desk (2.2.0). Do not enable until CF Meet confirms the family is live, including the partner reply email (`developer-platform.partner.ticket.replied`) |
| `cfmeet.partners.status-incident.record`, `cfmeet.partners.status-incident.update` | Public status page (2.2.0). Do not enable until CF Meet confirms the family is live. CF Meet releases no list of status incidents to HQ, so an update needs the incident id and version from the public page |
| `cfmeet.partners.changelog.publish` | Public changelog (2.2.0; entries are immutable). Do not enable until CF Meet confirms the family is live |
| `cfmeet.verification.case.request-info` | Go-live "ask the partner for more information" (2.2.0). Do not enable until CF Meet confirms the family is live (the partner's answer screen and `NEEDS_INFO` state released) |

**Channel verification and moderation (contract 2.1.0, ADR 0072).** HQ's
screens are on the CF Meet page, section *Channels*. All five commands are R3
and TWO_PERSON, so each runs only through propose, an independent approver,
then one run of the same command. They are not on the hold list. To switch
them on:

| Side | Step |
|---|---|
| CF Meet | `activate-admin-bridge-messaging` (Messaging grant, owner URL, `ADMIN_BRIDGE_MODULE_MESSAGING=true`) |
| CF Meet | The read-only policy revision grants `messaging.channel-verifications.read`, `messaging.channels.read` and `messaging.channel-actions.read` to `cfmeet.verification.reviewer` and `cfmeet.trust_safety`, and `messaging.channel-reports.read` to `cfmeet.trust_safety` |
| CF Meet | The command policy revision (CF Meet runbook §3.1) grants `messaging.channel-verification.decide` to `cfmeet.verification.reviewer`; `messaging.channel-verification.revoke` to both roles; `messaging.channel.moderate`, `messaging.channel-post.takedown` and `messaging.channel-report.resolve` to `cfmeet.trust_safety`. Then `activate-admin-bridge-hq-commands` |
| HQ | Product grants with role `cfmeet.verification.reviewer` (verification queue) or `cfmeet.trust_safety` (moderation), each with `resource.read` and `operation.submit` |
| HQ | A two-reviewer high-risk certification for each of `cfmeet.messaging.channel-verification.decide`, `cfmeet.messaging.channel-verification.revoke`, `cfmeet.messaging.channel.moderate`, `cfmeet.messaging.channel-post.takedown` and `cfmeet.messaging.channel-report.resolve`, then list them in `CFMEET_ADMIN_ENABLED_COMMANDS` |

HQ sends `decide` with the purpose `verification-review` (the only one the
Bridge accepts for it) and the other four with `abuse-review`. A post takedown
is addressed as `<channel_id>:<post_id>`; its expected version is the
channel's version.

Secrets and exports never pass through HQ. The owner delivers them to the
rightful recipient (claim link or reveal-once), and HQ receives a reference
only: delivery channel, `recipient_masked`, `expires_at`, and key or export
identifiers.

## Automatic credential renewal

After S3, every HQ <-> CF Meet Bridge credential renews itself. Two root
agents on the shared VPS talk through a root-only file spool
(`/var/lib/cfmeet-bridge-rotation/`). The shared contract is
[`cfmeet-bridge-credential-rotation-protocol.md`](cfmeet-bridge-credential-rotation-protocol.md);
read its **Changes** section too. HQ's agent is
`infrastructure/product-admin/staging/bridge-credentials/hq_cfmeet_bridge_credentials.py`.

| Credential | Owner | Renewed | How |
|---|---|---|---|
| HQ mTLS client certificate | HQ key, CF Meet signs | 90 days before expiry (365-day certs) | flow 1: new key + CSR -> issued cert -> swap -> verify -> commit; CF Meet revokes the old certificate 24 h later |
| HMAC key (`CFMEET_BRIDGE_SERVICE_KID`) | HQ | every 90 days | flow 2: new `hq-cfmeet-hmac-YYYYMMDD` |
| Staff assertion key (`CFMEET_BRIDGE_STAFF_KID`) | HQ | every 180 days | flow 3: new `hq-cfmeet-staff-YYYYMMDD` |
| Bridge server certificate (`CFMEET_BRIDGE_SERVER_FINGERPRINTS`) | CF Meet | 90 days before expiry | flow 4: HQ adds the new pin, CF Meet swaps, HQ verifies, HQ removes the old pin 24 h later |
| Issuing intermediate (`bridge-ca.pem`) | CF Meet | 90 days before expiry | flow 5: the CA bundle is merged, then flows 1 and 4, then the old CA is removed |
| Policy signing key | CF Meet operator | controlled, not automatic | see the protocol |

The existing `hq-cfmeet-hmac-2026-11` and `hq-cfmeet-staff-2026-11` stay valid
until their first rotation.

**Every HQ swap is verified, or it is undone.** HQ swaps only the Bridge
files and keys. Each swap is atomic, keeps a `.prev` copy with the same
owner and mode, and leaves every other line of `cfmeet-admin.env` exactly as
it was. Then the agent recreates `cfmeet-admin` and `cfmeet-admin-worker`
with the release's own images (`images.env`). It requires `/health/ready`
200 and passes `scripts/bridge-probe.js`: a signed `bridge.health.read` and
`bridge.capabilities.read` through the real transport. If anything fails,
the agent restores the `.prev` files, recreates, verifies again and tells
CF Meet to abort, and CF Meet revokes the new principal. The old credential
stays in use, so the Bridge connection never drops.

**Install (once, as root, on the HQ staging host).** The cfmeet-admin
bootstrap script `infrastructure/product-admin/staging/bootstrap-cfmeet-admin.sh`
calls this as its last step. You can re-run it at any time:

```bash
sudo bash infrastructure/product-admin/staging/bridge-credentials/install.sh
```

The installer preserves the current agent configuration and backup key on upgrade.
It checks the installation with a dry run before enabling these triggers:

- `hq-cfmeet-bridge-credentials.timer` keeps the daily expiration pass and missed-run recovery.
- `hq-cfmeet-bridge-credentials.path` wakes the agent when the CF Meet inbox directory changes.
- `hq-cfmeet-bridge-credentials-poll.timer` runs within 45 seconds of an idle service, with a one-second timer accuracy. It covers boot, missed notifications and messages deferred while HQ is inactive.

Verify each unit is active. The inbox uses change notifications so a deferred message does
not keep the service active. A retry of a known verification ID gets its saved reply.
If the agent stops during a file swap, it restores the prior files and checks signed connectivity
before processing new messages. Keep an offline copy of
`/etc/hq-cfmeet-bridge-credentials/backup.key` in the operator vault.

**Prerequisite at CF Meet.** The probe reads `bridge.health.read` (purpose
`ops-incident`) and `bridge.capabilities.read` as the staff subject
`hq-cfmeet-bridge-credentials-probe` with the first mapped role the Bridge
ceiling lets read health (`cfmeet.viewer`, then `cfmeet.platform_ops`,
`cfmeet.release_manager`, `cfmeet.security_admin`); CF Meet's policy must grant
that role both reads. It never uses the feed role `cfmeet.source_sync`, which
the ceiling limits to `event-sync` and `metrics-read`. While the feed is on it
also reads one `hq.events.feed` page as the feed principal (nothing is
acknowledged), so the policy must grant `cfmeet.source_sync` `hq.events.read`.
`CFMEET_BRIDGE_PROBE_SUBJECT` and `CFMEET_BRIDGE_PROBE_ROLE` in
`cfmeet-admin.env` override the staff identity. Without these grants every
rotation rolls back, which is safe but means nothing renews.

**Where to see it.**

- The `cfmeet.report.connector_health` report has a `credential_renewal`
  section with these fields for each credential: side, key id, `not_after`,
  days left, band, state and last rotation.
- `/health/ready` shows the summary `credential_renewal: {state, min_days_left}`.
  It is informational and never changes readiness.
- Metrics:
  - `cfmeet_admin_bridge_credential_expiry_timestamp_seconds`
  - `cfmeet_admin_bridge_credential_days_left`
  - `cfmeet_admin_bridge_credential_state`
  - `cfmeet_admin_bridge_credential_status_readable`
- Alerts:
  - `CfmeetBridgeCredentialExpiring` (30 days or fewer left)
  - `CfmeetBridgeCredentialExpiryCritical` (7 days or fewer left)
  - `CfmeetBridgeCredentialRotationFailed`
  - `CfmeetBridgeCredentialStatusStale`
- On the host:
  - `python3 /opt/cosmicforge/hq-cfmeet-bridge-credentials/hq_cfmeet_bridge_credentials.py status`
  - the audit log, `/var/log/hq-cfmeet-bridge-credentials/audit.jsonl`
- CF Meet's `cfmeet-certificate-monitor` reads both status files and alerts at
  90, 60, 30 and 7 days left, and on any FAILED.

**When something fails.**

1. Read the audit log and the alert reason, for example `PROBE_FAIL:TRANSPORT_SECURITY:...`.
2. Fix the cause. To retry now, run `... rotate-now --kind client-cert|hmac|staff-key`. Otherwise the timer retries after 3 days.
3. If the status shows `CFMEET_BRIDGE_ROLLBACK_VERIFY_FAILED`, the restored material did not verify either. Run `... probe`. Check `docker logs cf-product-admin-staging-cfmeet-admin-1` (it shows only reason codes) and the Bridge side.
4. To return to the last good state, run `... restore /var/lib/hq-cfmeet-bridge-credentials/backups/<file>.bak --recreate`. Encrypted backups are taken daily and kept for 30 days.

HQ Mail `ops.alert` is not sent for these events: cfmeet-admin has no path to
HQ Mail. Its networks reach only the Bridge and its own database. Alerting
goes through the Prometheus rules above and CF Meet's certificate monitor.

## Rollback

- **HQ:** set `CFMEET_BRIDGE_ENABLED=false` (and `CFMEET_BRIDGE_FEED_ENABLED=false`),
  then redeploy, or run the workflow's `disable` operation.
- **CF Meet:** set `ADMIN_BRIDGE_ENABLED=false`. Revoke HQ with
  `revoke-principal` and `revoke-staff`, and check the audit chain with
  `verify-audit-chain`.
- **Relay (same-host):** CF Meet detaches `cfmeet-admin-bridge-hq-relay` from
  `cf-staging-cfmeet-bridge`. The internal network then reaches nothing.
- **Tunnel (separate hosts):** take down the WireGuard peer. HQ's egress rule
  then reaches nothing.

## Resolved with CF Meet

- The client key is EC P-256 with SHA-256 (the bridge also accepts P-384 and
  Ed25519), with EKU clientAuth and exactly one URI SAN.
- The HMAC key file is the identical base64url file on both sides. The bridge
  change ships in cfmeet #134, before any deployment.
