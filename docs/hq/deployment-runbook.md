# Staging deployment and rollback runbook

A push to `staging` tests, builds and deploys the exact commit. No extra approval was added. Production is not touched.

## 1. Before the push

```sh
git fetch origin staging
git log --oneline HEAD..origin/staging     # must be empty after merging
cd services/central-admin-api
npm run db:manifest:verify && npm run migrations:safety
npm run hq:contract && npm run hq:seed:check
npm test
```

## 2. How migrations reach staging

Routine migrations need nobody on the host. For every pushed release:

1. CI checks the manifest, lints each new file and tests it on real PostgreSQL. It then builds the image for that commit.
2. The deploy job signs its request with a short-lived GitHub identity token for this repository, the `staging` branch, this workflow and this commit.
3. The release gate on the host, which runs as root, verifies the token and the image. It takes the files from that image and compares each one with the commit.
4. The gate allows a new file only if it comes after the accepted history, leaves every earlier file unchanged, and only **adds** to the schema. Anything else is refused.
5. The gate makes and checks a backup, rehearses on a restored copy, applies each file once, compares the schema and writes a receipt. Only then does the new image start.
6. If a step fails, the earlier image stays or returns and the failure is reported. The gate does not restore the database over new data.
7. The release must then prove its HQ worker and pass every business journey. If it does not, the API, the Mail worker and the HQ worker return to the previous release together, and the run fails.

GitHub gets no root access and no database access. The socket takes one signed request, from the deploy account only.

### One time: install the release gate

Done on 2 January 2027. It is needed again only when the gate's own files change or a migration is allowed by exception. It changes no database, container or application.

| | |
| --- | --- |
| Where | GitHub, Actions, **CA Mail staging operations (manual)**, Run workflow, branch `staging` |
| `operation` | `install-staging-migration-gate` |
| `target` | `staging` |
| `confirm` | `INSTALL_STAGING_MIGRATION_GATE` |
| Before it runs | The release's tests and image must have succeeded on the same commit. The deployment itself may have failed. |
| After it | Re-run the failed job of the latest `staging.yml` run, or push the next commit |
| Check | The workflow log ends with `Installed staging release gate`, and a deliberately invalid request is refused |

Without GitHub, root on the host can run `bash install-staging-migration-gate.sh staging` in a private directory that holds these files of the exact commit, all from `.github/scripts`: `install-staging-migration-gate.sh`, `ca-staging-release-gate.py`, `ca-manual-migration-window.py`, `ca-verification-reconcile.py`, `ca-mail-staging-ops.sh` and `staging-reviewed-migrations.json`.

### Later, by exception only

A migration that changes or removes something is refused. Review it, add its checksum to `.github/scripts/staging-reviewed-migrations.json`, and run the same installation again.

## 3. Confirm the release

Do not rely on `/health` alone. For a report from the host itself, run **CA Mail staging operations (manual)** with `staging-evidence` and target `staging`: exact images, gate receipt, backup, tables, earlier rows and every section of the API. It changes nothing but one synthetic account, which it closes. Run it when no other deployment is in progress; a container that restarts meanwhile fails the report.

| Check | Expect |
| --- | --- |
| Workflow run for the commit | Every job succeeded, including deploy |
| Running image | `admin-backend:staging-<full commit SHA>` |
| Migration receipt | 51 files, with the manifest digest of the image; the schema check agrees |
| HQ worker | `HQ runtime: worker runs ... verified` in the deploy log |
| Journeys | The `acceptance` job passed: every journey through the released image on a copy, and the CMO journey through the running API |
| Login query and CORS check | Passed in the deploy log |
| `GET /api/v1/hq/me/home` without a session | 401; a 404 means an older image |

## 4. Prepare HQ

Every script is a dry run until `--apply`. Each names its database and refuses another one.

```sh
npm run hq:seed -- --database=NAME --environment=STAGING
npm run hq:bootstrap -- --input=bootstrap.json
npm run hq:reconcile -- --input=reconcile.json
npm run hq:access:compare -- --database=NAME --environment=STAGING
```

The bootstrap input needs decision B1 in [open-decisions.md](open-decisions.md). Never guess it. The comparison fails until a named person has reviewed every gain.

## 5. What the deployment sets up by itself

`.github/scripts/staging-hq-runtime.sh` runs inside every staging deployment, as the deploy account. It creates the volumes and keys once, applies `infrastructure/hq/staging-runtime.env` to the API and the worker, starts the worker on the API's image and proves that it works. See [worker-operations.md](worker-operations.md#files-and-keys-on-staging).

## 6. Who is served

Reads, changes and the worker are on for staging, but **only for one synthetic company** (`HQ_COHORT_ENTITIES`). Its people are made up, cannot receive mail, and are closed after each acceptance run. `HQ_ENFORCEMENT` is off, so older HR permissions work as before.

To open HQ for the real company:

1. Run the recorded bootstrap with the approved people (decision B1). The real company and the synthetic one never mix.
2. Add the real company's ID to `HQ_COHORT_ENTITIES` and push.
3. Reconcile staff and accept the access comparison.
4. Set `HQ_ENFORCEMENT=true` and push.
5. Open one department at a time.

## Roll back

1. Set `HQ_WRITES=false` and `HQ_WORKER=false` in `infrastructure/hq/staging-runtime.env` and push. Reads continue and the queue is kept.
2. If the code is at fault, revert the commits on `staging`, but keep every migration file, and push. The gate refuses an older commit or a release without an accepted migration, so re-running an old deployment does not work. Keep every table.
3. The previous release was tested on the new schema; see [migrations.md](migrations.md#rollback-rehearsal).
4. Before resuming, check `GET /jobs`, `GET /exceptions` and any operation still running.

**Never** roll back to an image by dropping tables, restoring an older database or editing grants. The database keeps refusing account deletion under the older image, and access that HQ ended is not restored. The older image does not know HQ's extra limits, so keep HQ-only responsibilities out of its pages until you roll forward. When that is not acceptable, repair forward instead.
