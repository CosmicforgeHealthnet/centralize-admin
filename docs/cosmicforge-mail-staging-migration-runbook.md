# CosmicForge Mail - Staging Migration Runbook

Migration artifact: `services/central-admin-api/prisma/manual-migrations/20261024_add_cosmicforge_mail_m1_m6.sql`
(manifest order 27, checksum in `manifest.json`).
Rollback artifact: `docs/sql/cosmicforge-mail-m1-m6-rollback.sql` (manual only).

The migration was amended twice before any application: post-review remediation added
`OUTCOME_UNKNOWN` statuses and `mail_message_recipients.provider_message_id`, and pre-merge
hardening replaced plaintext `snippet` / `search_text` / note `body` columns with
`encrypted_snippet`, `metadata_search_text` and `encrypted_body` (GIN index
`IDX_mail_messages_metadata_search_fts`). Amending in place is safe only because no environment
has applied it (see the pre-flight ledger check below); if the ledger row exists anywhere, stop
and ship a follow-up migration instead. Always use the checksum in `manifest.json` from the
reviewed commit.

The migration is **additive**: 33 new enums, 36 new tables, indexes, CHECK
constraints, 3 partial unique indexes, a GIN full-text index, and 2 trigger
functions (append-only evidence, legal-hold delete guard). It does not alter,
drop or rewrite any existing table, column or type. It was verified with
`npm run db:replay:verify` (committed baseline + all 27 manual migrations ->
`prisma migrate diff` reports **no drift** against `prisma/schema.prisma`).

Nothing in CI, the staging deploy job or the application applies this
migration automatically. CI's `prisma db push` runs only against its own
disposable PostgreSQL service container.

## 1. Prerequisites

- [ ] PR reviewed and merged to `staging`; staging image deployed with all Mail flags **off**
      (`MAIL_ENABLED=false` is the default - an unmigrated database is harmless while off).
- [ ] Change window agreed with the Admin DB owner. HealthNet / Karryam product databases are not touched.
- [ ] Operator has `psql` access to the staging Admin database as the schema owner role.
- [ ] `npm run db:manifest:verify` passes on the deployed commit.
- [ ] `npm run db:admin:guard` confirms the intended staging Admin target (never a product DB).

## 2. Backup

```bash
export ADMIN_DB_URL='postgresql://...staging admin...'   # never commit
pg_dump --format=custom --no-owner --file "admin-staging-pre-mail-$(date +%Y%m%d%H%M).dump" "$ADMIN_DB_URL"
pg_restore --list admin-staging-pre-mail-*.dump | head   # confirm the archive is readable
```

Store the dump in the approved backup location; do not copy it to laptops.

## 3. Pre-flight checks

```sql
-- Must return 0 rows (no name collisions).
SELECT table_name FROM information_schema.tables
 WHERE table_schema = 'public' AND (table_name LIKE 'mail\_%' OR table_name LIKE 'marketing\_email\_%')
   AND table_name <> 'marketing_email_templates';
-- Must return 0 rows.
SELECT 1 FROM social_manual_migrations WHERE file = '20261024_add_cosmicforge_mail_m1_m6.sql';
```

## 4. Apply (single transaction)

```bash
cd services/central-admin-api
sha256sum prisma/manual-migrations/20261024_add_cosmicforge_mail_m1_m6.sql   # compare with manifest.json (LF-normalised)
psql "$ADMIN_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
  -f prisma/manual-migrations/20261024_add_cosmicforge_mail_m1_m6.sql
psql "$ADMIN_DB_URL" -v ON_ERROR_STOP=1 -c \
  "INSERT INTO social_manual_migrations (file, sha256) VALUES ('20261024_add_cosmicforge_mail_m1_m6.sql', '<sha256 from manifest.json>');"
```

## 5. Verification

```bash
DATABASE_URL="$ADMIN_DB_URL" npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code
# exit 0 = no drift
```

```sql
SELECT count(*) FROM information_schema.tables WHERE table_schema='public'
  AND (table_name LIKE 'mail\_%' OR table_name IN ('marketing_email_contacts','marketing_email_consents',
  'marketing_email_suppressions','marketing_email_audiences','marketing_email_audience_contacts',
  'marketing_email_segments','marketing_email_studio_templates','marketing_email_template_versions',
  'marketing_email_campaigns','marketing_email_campaign_snapshots','marketing_email_campaign_approvals'));   -- 36
SELECT tgname FROM pg_trigger WHERE tgname LIKE 'TRG_mail%' OR tgname LIKE 'TRG_marketing_%';               -- 5 triggers
SELECT indexname FROM pg_indexes WHERE indexname IN ('UQ_mail_memberships_active_member',
  'UQ_mail_sender_grants_active','UQ_marketing_email_suppressions_active','IDX_mail_messages_metadata_search_fts');  -- 4
```

Then restart the staging API (flags still off) and confirm existing login, HR,
Support, Marketing and Social Operations smoke checks still pass.

## 6. Rollback

Preferred (no Mail data worth keeping yet): run the reviewed rollback script.

```bash
psql "$ADMIN_DB_URL" -v ON_ERROR_STOP=1 -f docs/sql/cosmicforge-mail-m1-m6-rollback.sql
```

It drops only the Mail objects created by this migration and removes the
ledger row. Existing tables are untouched (verified against a disposable
replay database: staging schema -> migration (36 tables, 5 triggers, 4 indexes, zero drift)
-> rollback (0 Mail tables, 0 Mail types) -> `prisma migrate diff` against the staging schema
reports no difference).

If Mail data must be preserved, do **not** run the rollback: set
`MAIL_ENABLED=false` (the API returns 503 for every Mail route and the worker
exits) and keep the tables. Full restore from the section 2 dump is the last
resort and loses every Admin write made after the backup.

## 7. Enabling Mail on staging (separate approvals)

Enable in this order, one flag per change, each with its own approval:

1. `MAIL_ENABLED=true` with `MAIL_STORAGE_PROVIDER=filesystem` + `MAIL_STORAGE_LOCAL_DIR` on an
   encrypted private volume, `MAIL_ENCRYPTION_KEYS` from the secret store, and a scanner
   (`MAIL_SCANNER_PROVIDER=clamd`). Without storage/keys/scanner Mail fails closed.
2. Create organizations, register an allowlisted **test** domain (`MAIL_DOMAIN_ALLOWLIST`),
   enter its Resend domain id and run "verify" (read-only; no DNS changes are made by the app).
3. `MAIL_WORKER_ENABLED=true` on exactly one worker container (`npm run mail:worker`).
4. `MAIL_SENDING_ENABLED=true` with `RESEND_API_KEY` for the test domain only.
5. `MAIL_RECEIVING_ENABLED=true` with `RESEND_WEBHOOK_SECRET`, after the Resend receiving route
   for the **test** domain is configured by the domain owner.
6. `MAIL_MARKETING_ENABLED=true` (authoring + approvals only; no dispatch exists in M6).

Production MX/DNS, `marketing@karryam.com`, existing SMTP/Gmail/cPanel senders and
HealthNet clinical email are explicitly out of scope.

> **Superseded for Karryam (2026-10-27):** the approved target is now one Resend domain, `karryam.com`
> (root sending + root MX receiving), with `info@`, `support@`, `marketing@` and `partnership@` as CA shared
> mailboxes and `no-reply@karryam.com` reserved for the KarryGo Notification Service. Follow
> `docs/cosmicforge-mail-karryam-resend-activation.md` for that setup; the DB steps above are unchanged.

## Addendum: migrations 28-33 (Stage A, M7-M10)

Apply in manifest order, after 27, in the same approved change window and only after a verified backup.

> **Correction (2026-10-28):** `npm run db:admin:prepare` does **not** apply these files. It applies only its
> hard-coded list of 13 Social Operations / Marketing / Advertising files (`APPROVED_ADMIN_DATABASE_MIGRATIONS`
> in `scripts/social-operations/prepare-admin-database.js`). No tool in the repository applies orders 27-37;
> they are applied with the section 4 procedure (`psql --single-transaction`, then one ledger row per file
> with the `manifest.json` checksum), one file at a time, in order.
>
> **Staging's ledger is empty (0/37 rows)**, so it cannot say which earlier files are in place. Its schema was
> built with `prisma db push`, which creates the objects without ledger rows. Before 27 is applied, read the
> `migration-state.json` artifact of the read-only **CA DB cutover preflight** workflow: it lists, per manifest
> order, whether the objects that file creates exist in the live database (names only). Orders 27-37 must be
> `absent` and 1-26 `present` / `no_sentinel`. A `partial` result is a real gap (typically a partial unique index
> Prisma cannot express) and is checked with `npm run db:schema:assert` on a restored copy before anything is
> applied. Ledger rows for 1-26 are written only after `prisma migrate diff` against a restored copy reports no
> drift; never record a file as applied on name evidence alone. All files are additive. Rollback:
`docs/sql/cosmicforge-mail-m7-m10-rollback.sql` (rehearsed by `npm run mail:rollback:drill`).

| Order | File | sha256 (manifest) |
|---|---|---|
| 27 | `20261024_add_cosmicforge_mail_m1_m6.sql` | `a3b7d61f61fb815affb4f617481d878472d099ed48db43d60f2e52e9022ec9f0` |
| 28 | `20261025_add_admin_sessions_mfa.sql` | `e8d1b5537677367aed24c2a09191bb95568cde2ad14d6b4d62c6fa083adbf883` |
| 29 | `20261026_mail_step_up_session_binding.sql` | `5bfc3b52d1eb6d4dd957d139045f1bddecb00f818c2d856997c30be8cdf56fbf` |
| 30 | `20261027_mail_m7_broadcasts_automation.sql` | `88c17ea2ca3f835f2eeb5ee4213da76a0751ccd373cedc20238f51a36232e65f` |
| 31 | `20261028_mail_m8_product_integration.sql` | `c526d300c48ed6e406b6cd4ea6532e32f738c81ebdd4fa1da68bcddb11abff94` |
| 32 | `20261029_mail_m9_operations.sql` | `a3bf88806a0a74bc2d06ddce972fa56f6cf2c0c6580270e9d4bf91c402686447` |
| 33 | `20261030_mail_m10_rollout.sql` | `1bc07e19b8fe54837c0b2c5ff1199c7dc2841bfa4e5be37fdeb9f305ab7a1753` |
| 34 | `20261031_account_setup_tokens.sql` | `364fa19c3b9bdd6844dcfe068a4f63e6952d8a6d631b354f0416317b9bf9a613` |
| 35 | `20261101_mail_spec_gap_closure.sql` | `efc3c863c21ba0413a9d239ea53de50cf2837c3ba456caa622776ed65818f5b4` |
| 36 | `20261102_mail_user_preferences.sql` | `f99c79176acf7a3f36e154d742ff487943e485413d88472a20731be1848ab3ea` |
| 37 | `20261103_mail_final_gap_closure.sql` | `70952bf8a685cfe04e230b522fa103f343cdacd36c97c25b1dba5f04f350d8e6` |

Migration 34 (account setup links, P0 security fix) is not Mail-specific: it
replaces emailed temporary passwords for lab approval, HR invitations and
HR-approved resets. Until it is applied, invitations are created without an
email (`inviteDelivery: PENDING_MIGRATION`), lab approvals report
`setupLink: PENDING_MIGRATION`, and HR reset approval answers 503; no password
is ever emailed. Rollback: `docs/sql/account-setup-tokens-rollback.sql`.

Migration 35 (Mail gap closure) adds new tables only: body-search index,
encrypted header/raw-MIME archive pointers, forwarding rules, shared rate-limit
buckets and campaign reply attribution. Code deployed before it keeps core
Mail working: those features answer 503 `MAIL_FEATURE_NOT_READY`, search is
metadata-only, rate limits use the process-local window and nothing is
archived or forwarded (tested by `tests/mail-pre-gap-migration.test.js`).
Rollback: `docs/sql/cosmicforge-mail-gap-closure-rollback.sql` (run it before
the M7-M10 rollback; the rollback drill does this).

Migration 36 (Mail user preferences, spec 15 "Profiles") adds one new table,
`mail_user_preferences` (preferred sender identity, Mail notification opt-out;
FKs to `admin_users` RESTRICT and `mail_addresses` SET NULL). Code deployed
before it keeps all Mail and gap-closure features working: `GET
/me/preferences` answers the defaults (`available: false`, notifications on,
no preferred sender), `PUT /me/preferences` answers 503
`MAIL_FEATURE_NOT_READY`, compose uses the first sender identity and no
notification is suppressed (tested by
`tests/mail-pre-preferences-migration.test.js`). Rollback:
`docs/sql/cosmicforge-mail-user-preferences-rollback.sql` (run it first; the
rollback drill does this).

Migration 37 (final gap closure, acceptance report section F) adds eleven new
tables and no columns on existing tables: `marketing_template_policies`,
`marketing_template_version_policies` (append-only), `marketing_contact_provider_states`,
`marketing_provider_resubscriptions`, `mail_provider_pricing`,
`mail_provider_quota_observations`, `marketing_dispatch_costs`,
`marketing_automation_replays`, `mail_storage_deletions`,
`mail_quarantine_decisions` (append-only) and `mail_message_provider_ids`.
Code deployed before it keeps every earlier feature: each new feature answers
503 `MAIL_FEATURE_NOT_READY` or keeps its pre-37 behaviour (templates are
MARKETING, no cost estimates, deletions attempted inline). Rollback:
`docs/sql/cosmicforge-mail-final-gap-closure-rollback.sql` (run it first; the
rollback drill does this).

Pre-checks: `npm run db:replay:verify` (drift none) and `npm run mail:rollback:drill` on a disposable copy.
Post-checks: every file present in the ledger; `npm run db:schema:assert`; Mail flags unchanged (all OFF).

## Later manual migrations (order 38 onward)

`migrate-preflight` and `migrate-apply` no longer stop at order 37. The
workflow bundles `services/central-admin-api/prisma/manual-migrations/manifest.json`
from the exact commit it runs, and `.github/scripts/ca-manual-migration-window.py`
turns it into the window 27..N (contiguous orders, safe names, 64-hex
checksums, 27-37 still pinned to their reviewed checksums).

- `migrate_through` (optional workflow input): last order to include. Blank
  means the last manifest order on staging and 37 on production.
- Preflight lists the window and the pending orders, requires every recorded
  window file to be a prefix with the manifest checksum, and checks that no
  table/type created by a pending file exists yet.
- Apply is unchanged in shape: fresh backup + restore check, rehearsal of the
  pending files on the restored copy, then one transaction per file with its
  ledger row, verification of the whole window, app restart and Mail-flag check.

Example (staging, order 39 `20261205_product_action_requests.sql`): run
`CA Mail staging operations (manual)` on `staging` with operation
`migrate-preflight`, target `staging`, `migrate_through` 39 and an empty
confirm; when it passes, run `migrate-apply` with the same inputs and confirm
`APPLY_STAGING_MAIL_CHANGES`. The running staging image must already contain
the files (deployed by the staging release), or preflight refuses.

### Existing staging verification tables

Leave `reconcile_verification` off for a new installation. After the staging
DB owner reviews the diagnostic, the opt-in flag on the existing preflight
and apply operations permits a complete collision for orders 39 and/or 40.
Preflight identifies candidates only. Partial inbox tables, unrelated collisions
and a broken ledger prefix still fail. Confirm the full pending range, including
any earlier unrelated changes, before running apply.

Apply restores the backup and checks the pinned DDL in temporary tables on
the restored copy first. It repeats the checks under table locks on staging.
The comparison covers ordered columns, types, defaults, nullability, constraints,
FK targets, index definitions and predicates, audit enum members and trigger
state. Any mismatch stops the transaction. A match adds a separate dated
receipt in public.ca_verified_baselines with run ID and manifest hash. The
original ledger and business rows are untouched by this comparison. The
staging runner consults both evidence sources on later runs. Normal migrations
still use the original ledger. Never use reconciliation to adopt a partially
applied schema or to infer that a data migration ran.
