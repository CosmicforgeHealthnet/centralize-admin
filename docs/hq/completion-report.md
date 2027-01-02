# Phase 1 completion report

**Verdict: `PHASE_1_BACKEND_ENGINEERING_COMPLETE_EXTERNAL_INFRASTRUCTURE_PENDING`**

The backend and its release path are built and tested. Staging still runs the earlier release, because its host needs one installation as root before it can accept these migrations (E1 in [open-decisions.md](open-decisions.md)). Nothing below about the real staging host is claimed as verified until that is done.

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

## Tests before this release

On disposable databases, with real PostgreSQL, Nginx and ClamAV, and an emulator for S3 and KMS.

| Run | Result |
| --- | --- |
| Whole API suite | 1,928 tests. The first run had 1 failure and 4 skips; see below. |
| HQ journeys through the built image, in a copy of the staging layout | All passed, including the CMO journey through the running API |
| Release gate on a populated 44-file database | Passed: [migrations.md](migrations.md) lists the cases |
| Previous release on the new schema | 8 of 8 |
| Mail operations, release state, staging connection and capability tests | Passed |
| Load, queue and worker failure | Every target met ([performance.md](performance.md)) |
| Manifest, migration safety, secret scan, network guard, production dependency audit | Passed, no known vulnerability |

- The failure was a guard on the older e-mail code, which HQ had changed. HQ no longer changes it, and the guard passes unedited.
- Three skips needed Nginx; they passed after it was installed. One needs IPv6, which the test machine lacks; GitHub has it. CI now fails when any test is skipped.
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

| Item | State |
| --- | --- |
| Why earlier deployments failed | The host compared each release with one fixed list of 44 migrations. That list could only be changed after a successful deployment, which needed the change first. |
| Correction | A gate that verifies each release from its signed GitHub identity, its exact image and the accepted history. Later additive migrations need nobody on the host. |
| Running release | The earlier one, `6d54360`. A refused release no longer touches it. |
| Migrations 45 to 51 | Not applied yet |
| HQ worker, evidence volume, keys and switches | Set up by the deployment itself after the gate accepts the release |
| Production and `main` | Not touched |

## Earlier results

Runs 53297537470 and 53301003334 tested and built the commits `820fa9b` and `2aae7b6` and were refused at the migration check, for the reason above. The previous report called the engineering complete while some access tests accepted partial coverage and five tests were skipped. That was wrong; both are corrected here.

## Open

| Kind | Items |
| --- | --- |
| Internal | None known |
| Staging host | E1, then the first real release and its acceptance; E4, a copy of the evidence off the host |
| Business | B1 to B8 |
| Frontend | Everything in [frontend-handoff.md](frontend-handoff.md). No screen was changed. |
| Not part of this work | An independent security review, and load on the staging host |
