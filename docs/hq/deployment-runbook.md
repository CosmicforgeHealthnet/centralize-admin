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

## 2. Let the host accept the new migrations

The host keeps its own root-owned list of allowed migrations. It must equal the manifest in the new image. When they differ, the workflow restores the previous image and keeps the evidence. **Do not weaken this gate.**

The workflow action `install-staging-migration-gate` **cannot** do this for a commit that adds migrations. It first requires a successful `staging.yml` run on the same commit, and that run fails until the gate is updated. `migrate-apply` cannot help either, because it reads the files from the running image, which is still the old one. Migration 44 reached staging without any workflow run of the gate action, so its gate was updated on the host.

An operator with root on the staging host does this:

1. Take the exact `staging` commit and check that its `manifest.json` has the SHA-256 `77ba8d25f326d65554f4ab940afe969fa47c3402f0b9016b3595077a34105ee3`.
2. Put these four files from that commit in one new private directory: `ca-manual-migration-window.py`, `ca-verification-reconcile.py` and `ca-mail-staging-ops.sh` from `.github/scripts`, and `manifest.json` from `services/central-admin-api/prisma/manual-migrations`.
3. In that directory run `bash install-staging-migration-gate.sh staging`, using the script from the same commit. It changes the host's list only, not the database.
4. In GitHub, re-run the failed job of the latest `staging.yml` run.

The deployment then makes a backup, rehearses files 45 to 51 on a restored copy, applies them, checks them and issues the receipt. If any step fails, it restores the previous image.

Until this is done, every API push to `staging` is refused and rolled back, with a short restart of the staging API. That includes changes that have nothing to do with HQ.

## 3. Confirm the release

Do not rely on `/health` alone.

| Check | Expect |
| --- | --- |
| Workflow run for the commit | Every job succeeded, including deploy |
| Running image | `admin-backend:staging-<full commit SHA>` |
| Migration receipt | 51 files, with the manifest digest of the image |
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

## 5. Install the worker, once

1. Copy `infrastructure/hq/docker-compose.staging.yml` to `/var/www/admin-server-staging-hq/docker-compose.yml`.
2. Beside it, create `.env` with `HQ_WORKER_NETWORK` set to the app's Docker network.
3. Start it with the image the API runs, in `HQ_WORKER_IMAGE`.

Later deployments keep the worker on the API's image. If evidence files are enabled, mount the same volume at the same path in both containers.

## 6. Switch on, in this order

1. `HQ_COHORT_ENTITIES` with the one test company
2. `HQ_READS=true`, then check readiness and the home page
3. `HQ_WORKER=true`, then wait for a fresh heartbeat
4. `HQ_WRITES=true`, then run the CMO and offboarding journeys with test people
5. `HQ_ENFORCEMENT=true`, after the access comparison is accepted
6. Widen one department at a time

## Roll back

1. Set `HQ_WRITES=false` and `HQ_WORKER=false`. Reads continue and the queue is kept.
2. If the image itself is at fault, re-run the last good deployment. Keep every table.
3. The previous release was tested on the new schema; see [migrations.md](migrations.md#rollback-rehearsal).
4. Before resuming, check `GET /jobs`, `GET /exceptions` and any operation still running.

**Never** roll back to an image by dropping tables, restoring an older database or editing grants. The database keeps refusing account deletion under the older image, and access that HQ ended is not restored. The older image does not know HQ's extra limits, so keep HQ-only responsibilities out of its pages until you roll forward. When that is not acceptable, repair forward instead.
