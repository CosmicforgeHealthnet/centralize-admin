# Phase 1 completion report

**Verdict: `PHASE_1_BACKEND_ENGINEERING_COMPLETE_STAGING_VERIFICATION_PENDING`**

The backend is built and passes its tests on disposable databases. It is not yet proven on the staging server, and nothing in HQ is switched on.

## Accounting

| Item | Count |
| --- | --- |
| Operations in the specification | 243 |
| Operations implemented, documented and mounted | 243 |
| Placeholders, stubs or 501 answers | 0 |
| New tables, constraints, indexes, triggers | 96, 514, 554, 91 |
| Migrations before and after | 44, 51 |
| Department templates | 40 |
| Roles, actions, policies, request types | 19, 195, 13, 13 |
| Requirement rows in [traceability.md](traceability.md) | 35, all implemented |
| Acceptance groups in [acceptance-evidence.md](acceptance-evidence.md) | 22 of 22 pass on a disposable database |

## Tests

| Run | Total | Passed | Failed | Skipped |
| --- | --- | --- | --- | --- |
| Before the work, at `6d54360` | 1,691 | 1,682 | 0 | 9 |
| After the work, whole API suite | 1,878 | 1,869 | 0 | 9 |

- The same 9 tests were skipped before this work. Three need a database built from the migration files; they were then run on one and passed. The other six need Nginx, ClamAV, S3 with KMS or IPv6, which the test machine lacks. They were not run.
- No test was removed, weakened or skipped. Three kinds of existing test were updated on purpose: pinned migration counts and lists (44 to 51), the HR access test double (it gained the session tables that deactivation now uses), and the Mail rollback drill (it gained a rollback for the seven new files).
- Load: every scenario within target on the test machine ([performance.md](performance.md)).
- Previous release on the new schema: 8 of 8 checks ([migrations.md](migrations.md#rollback-rehearsal)).
- Manifest, migration safety, secret scan, network guard, Prisma validation and format: pass. Production dependency audit: no vulnerabilities.

## Staging

Commit `820fa9be19b7f71651cfa9f5b0aab9d54faf8dd0`, pushed on 2 January 2027.

| Check | Result |
| --- | --- |
| Backend tests in GitHub Actions | 1,878 tests, 1,873 passed, 0 failed, 5 skipped |
| Other push workflows (frontend, layout, product admin, infrastructure, Mail operations checks) | Passed |
| Image | `admin-backend:staging-820fa9be19b7f71651cfa9f5b0aab9d54faf8dd0`, digest `sha256:7897464934a1c34787dca6f831965b5a2ac8587e6233123b867a1c8e983d4cc1` |
| Deployment | **Refused.** "No verified staging migration receipt for this release". The workflow restored the previous image. |
| Staging now | `/health` answers 200; `/api/v1/hq` answers 404, so the earlier release is running |
| Migrations 45 to 51 on the staging database | Not applied |
| Production and `main` | Not touched |

Run: <https://github.com/CosmicforgeHealthnet/centralize-admin/actions/runs/53297537470>. The fix is step 2 of the [runbook](deployment-runbook.md) and needs root on the host.

## Not done, and why

| Item | Reason |
| --- | --- |
| Migrations on the staging database | The host accepts only the list of migrations an operator installed (E1) |
| HQ switched on, worker running, real Founder and departments | Needs the decisions and host work in [open-decisions.md](open-decisions.md) |
| Real staff reconciliation | Needs reviewers (B3). No real account was read or changed. |
| Evidence storage and virus scanning on staging | Needs a volume, key and scanner (E4) |
| Load on the staging host | Needs the release first |
| Independent security review | Not part of this work |
