# Migrations and verification report

Seven additive files follow the 44 that existed at `6d54360`. They live in `services/central-admin-api/prisma/manual-migrations` and are listed, with their SHA-256, in `manifest.json` (51 files).

| No. | File | Tables | Adds |
| --- | --- | --- | --- |
| 45 | `20270102_01_hq_foundation.sql` | 13 | Identity, entity, audit, receipt, outbox and operation tables |
| 46 | `20270102_02_hq_organization.sql` | 31 | Corporate register, governance, records, organization graph, calendars and legal matters |
| 47 | `20270102_03_hq_authority.sql` | 9 | Action catalogue, immutable roles, typed scopes, grants, delegations, reviews and shares |
| 48 | `20270102_04_hq_work.sql` | 17 | Work extension, schedules, private evidence, holds, views, notices and exports |
| 49 | `20270102_05_hq_requests.sql` | 10 | Request types, policies, versions, steps, decisions, executions and reservations |
| 50 | `20270102_06_hq_control.sql` | 16 | Settings, health, exceptions, offboarding, pay evidence, IT and security records |
| 51 | `20270102_07_hq_integrity.sql` | 0 | Integrity rules that Prisma cannot express: states, partial unique indexes, append-only evidence and deletion protection |

Together: 96 tables, 514 constraints, 554 indexes and 91 triggers.

- No existing table, column, row or enum is changed or removed. One trigger is added to an existing table: `admin_users` rows with history can no longer be deleted.
- Each file is one transaction. A failure leaves nothing behind.
- HQ stays closed until every table **and** file 51 are present.

## Verification

Run on disposable PostgreSQL 16 by `tests/hq/migration.test.js` and the existing migration tools.

| Check | Result |
| --- | --- |
| Upgrade of a populated 44-file database with tasks, payroll, orphan payslips, documents, leave, grants and product requests | Pass; row counts and content hashes of older tables unchanged |
| Time per file on that database | 28 to 86 ms |
| Schema after upgrade compared with a fresh install | Identical |
| `prisma migrate diff` against `schema.prisma` | No difference |
| Applying a file twice | Refused; nothing changes |
| A file that fails half-way | Nothing remains |
| New API before the migrations | Older features work; HQ answers 503 |
| Worker before the migrations | Waits; does not fail |
| Previous API release (`6d54360`) on the new schema | Pass, see [Rollback rehearsal](#rollback-rehearsal) |
| Manifest order, digest and Admin database target | `db:manifest:verify`, `db:replay:verify`, `db:admin:guard` and the migration CI tests pass |
| Wrong database, environment or changed order | Refused before anything is read |
| The release gate with all 51 files, from a populated 44-file database: backup, rehearsal, one application each, comparison, receipt | Pass (`staging-release-gate-replica.sh`) |
| The gate with a changed earlier file, a file that drops something, a foreign or expired token, or another commit | Refused, and the running release stays |
| The next additive migration through the gate, without a new installation | Pass |
| A release interrupted between two files | The next run applies only what is missing |
| After activation the running release compares receipts, checksums and tables with its own files | `scripts/release/verify-schema.js`, part of every staging deployment |

## Rollback rehearsal

`tests/hq/rollback.js` starts the real previous release against an upgraded database that already holds HQ records. All eight checks passed:

1. Accounts, tasks, profile and payslip pages work.
2. Work created in HQ appears there as an ordinary task.
3. A session ended by the new release stays ended.
4. HQ routes do not exist there.
5. Account deletion is refused by the database (HTTP 409).
6. Reactivating a login there restores no HQ authority.
7. Grants, audit entries and work items are unchanged.
8. The new release continues with the same records and queue.

A release rollback keeps the tables. `docs/sql/hq-organization-rollback.sql` removes them only from a database that never accepted an HQ record, and refuses otherwise.
