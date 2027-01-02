# Phase 1 completion report

**Verdict: `PHASE_1_BACKEND_COMPLETE_AND_STAGING_VERIFIED`**

The backend is built, tested, deployed to staging and verified there on 2 January 2027. HQ on staging is open only to one synthetic company. No real person has HQ authority; that waits for the business decisions in [open-decisions.md](open-decisions.md). One technical item stays open: evidence files have no copy outside the staging host (E4).

## Scope

| Item | Count |
| --- | --- |
| Operations in the specification, implemented and documented | 243 of 243 |
| Placeholders, stubs or 501 answers | 0 |
| Requirements with code and a test ([traceability.md](traceability.md)) | 133 of 133 |
| Operations with a proven successful use ([operation-acceptance.md](operation-acceptance.md)) | 243 of 243 |
| Applicable checks without proof (session, role, two-factor, missing record, other company or department, versions, repeats) | 0 |
| Older HR and account routes checked for limits | 96, of which 84 are limited |
| New tables, constraints, indexes, triggers | 96, 514, 554, 91 |
| Migrations before and after | 44, 51 |

## Tests

On disposable databases, with real PostgreSQL, Nginx and ClamAV, and an emulator for S3 and KMS.

| Run | Result |
| --- | --- |
| Whole API suite in GitHub Actions, deployed commit `12cb2c0` ([run 53346527038](https://github.com/CosmicforgeHealthnet/centralize-admin/actions/runs/53346527038)) | **1,928 tests, 1,928 passed, 0 failed, 0 skipped** |
| HQ journeys through the built image, in a copy of the staging layout | All passed, including the CMO journey through the running API |
| Release gate on a populated 44-file database | Passed: [migrations.md](migrations.md) lists the cases |
| Previous release on the new schema | 8 of 8 |
| Mail operations, release state, staging connection and capability tests | Passed |
| Load, queue and worker failure | Every target met ([performance.md](performance.md)) |
| Manifest, migration safety, secret scan, network guard, production dependency audit | Passed, no known vulnerability |

- CI now fails when any test is skipped. The nine tests skipped before this work all run there.
- No test was removed, weakened or skipped.

## Regression of existing functions

The API suite covers sign-in, two-factor, sessions, dashboard, Mail, Marketing, Email Marketing, Social Operations, HR, payroll, documents, events, teams, projects, tasks, HealthNet, Karryam, product administration and verification. Separate suites cover product integration and deployment. All pass. Intended changes:

| Change | Why |
| --- | --- |
| Accounts are not deleted | History must stay |
| A payslip says paid only with proof | Truthful status |
| Administrators reach their own department only | Department wall |
| Invalid input on two older pages answers 400, and a foreign origin 403 | Both answered 500 |
| The support chat connection ends with its session | It was never checked again |

Defects found and fixed are listed in [security.md](security.md#defects-found-and-fixed-during-the-work).

## Staging

| Item | Verified on the real host |
| --- | --- |
| Release gate | Installed by [run 53348371569](https://github.com/CosmicforgeHealthnet/centralize-admin/actions/runs/53348371569). It listens, refused a deliberately invalid request, and the earlier gate is stopped and disabled |
| Deployment | [Run 53346527038](https://github.com/CosmicforgeHealthnet/centralize-admin/actions/runs/53346527038), attempt 2, every job passed |
| Commit | `12cb2c00e3ddbfaf410ce5ae7a71571e1d386a30` |
| Running image: API, Mail worker and HQ worker | `admin-backend@sha256:98037a730f0b491229db199c884a4d32958af67bc29640f1849ac3fb33c16a70` |
| Backup | 20 MB, restored into a scratch database with equal row counts in 221 tables; checksum and contents read again afterwards |
| Migrations | 45 to 51 rehearsed on the restored copy, then applied once. 25 of 25 receipts for 27 to 51 match ([run 53350139241](https://github.com/CosmicforgeHealthnet/centralize-admin/actions/runs/53350139241)); files 1 to 26 predate the receipt table |
| Schema | 96 new tables. The release's own comparison of 184 tables found no difference. No invalid index |
| Earlier data | All 221 earlier tables are present with at least their earlier rows |
| HQ worker | Running without a restart, current heartbeat, queue processed |
| Evidence store | Writable volume, encryption keys present, upload, scan and download passed in the journeys |
| Antivirus | The ClamAV test file was detected and a clean file accepted ([run 53350398992](https://github.com/CosmicforgeHealthnet/centralize-admin/actions/runs/53350398992)) |
| Journeys through the released image, on a copy of the staging database | 91 tests, 91 passed, 0 skipped |
| CMO journey through the running staging API | All 24 steps passed |
| Synthetic accounts | All closed, no open session |
| Existing sections | All 228 older read routes tried ([run 53355301765](https://github.com/CosmicforgeHealthnet/centralize-admin/actions/runs/53355301765)): none open to a visitor, none failing for a new reason. 66 need the legacy Main DEV database and fail while it does not answer (E5); 3 are switched off |
| HQ without an HQ role | 68 of 68 HQ read routes refused a synthetic top-level administrator |
| Mail | Schema, encryption, storage, scanner, provider and worker ready; no message was sent |
| Production and `main` | Not touched |

Not done on the real host, on purpose: a rollback and a full database restore into service. Both passed on a replica of the staging layout, and the gate restored the real backup into a scratch database.

### Later migrations

An additive migration deploys by itself. The replica test does this after one installation of the gate, with no change on the host, and the installed gate has the same files. The first new migration after 51 will be the first real case.

## Earlier results

Runs 53297537470 and 53301003334 tested and built the commits `820fa9b` and `2aae7b6` and were refused at the migration check: the earlier gate knew one fixed list of 44 migrations, which could only change after a successful deployment. The first try with the new gate was refused too, because GitHub had added permanent IDs to the identity it signs; the gate now accepts exactly both forms. The previous report called the engineering complete while some access tests accepted partial coverage and five tests were skipped. That was wrong; both are corrected here.

## Open

| Kind | Items |
| --- | --- |
| Internal | None known |
| Staging host | E4, a copy of the evidence and keys off the host; E5, the legacy Main DEV database |
| Business | B1 to B8 |
| Frontend | Everything in [frontend-handoff.md](frontend-handoff.md). No screen was changed. |
| Not part of this work | An independent security review, and load on the staging host |
