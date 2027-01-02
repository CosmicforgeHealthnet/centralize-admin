# Environment configuration

Names and meaning only. Values belong in the staging env file or secret manager and never in the repository. `services/central-admin-api/.env.example` holds the same list.

## Switches

A switch is on only when its value is exactly `true`. Missing or misspelled means off.

| Variable | Default | On | Off |
| --- | --- | --- | --- |
| `HQ_READS` | off | HQ reads are served | every HQ route answers 503 `POLICY_UNAVAILABLE` |
| `HQ_WRITES` | off | HQ changes are accepted; needs `HQ_READS` | changes answer 503, reads still work |
| `HQ_WORKER` | off | the separate worker processes the queue and schedules | the worker process idles |
| `HQ_ENFORCEMENT` | off | HQ limits apply on top of the older HR permissions for people managed in HQ | older HR permissions apply as before |
| `HQ_COHORT_ENTITIES` | empty | only the listed company IDs are served | every registered company is served |

These fixes on older routes do not depend on any switch: no account deletion, sessions end on deactivation, payslips say paid only with proof, department-limited administrators and safe CSV.

## Identity of the environment

| Variable | Default | Meaning |
| --- | --- | --- |
| `HQ_ENVIRONMENT` | `STAGING` | `STAGING` or `PRODUCTION`. A grant for the other environment never matches. Anything else counts as staging. |
| `HQ_BUILD_SHA`, `GIT_SHA` | empty | Commit shown in readiness and the worker heartbeat. The staging workflow sets it for the worker. |
| `DATABASE_URL` | required | The Admin database. HQ has no other connection and must not be given one. |

## Private evidence files

| Variable | Secret | Meaning |
| --- | --- | --- |
| `HQ_EVIDENCE_STORAGE_DIR` | no | Absolute directory on a mounted, backed-up volume. The API and the worker must both mount it at the same path. |
| `HQ_EVIDENCE_ENCRYPTION_KEYS` | **yes** | Keyring, `h1:<base64 of 32 bytes>`, comma-separated. Keep old keys while files use them. |
| `HQ_EVIDENCE_ENCRYPTION_ACTIVE_KEY` | no | ID of the key for new files, such as `h1`. |
| `HQ_EVIDENCE_CLAMD_HOST`, `HQ_EVIDENCE_CLAMD_PORT` | no | ClamAV daemon. Port defaults to 3310. |

Without the directory or keys, uploads answer 503. Without the scanner, files stay quarantined and cannot be downloaded. Neither case is reported as success.

## Worker container

| Variable | Where | Meaning |
| --- | --- | --- |
| `HQ_WORKER_NETWORK` | `.env` beside the worker's compose file | Docker network of the staging app |
| `HQ_WORKER_IMAGE` | set by the workflow | The image the API runs |

## Tests only

| Variable | Meaning |
| --- | --- |
| `HQ_TEST_DATABASE_URL` | Disposable local PostgreSQL for `tests/hq` |
| `HQ_SHAPES_DIR` | Records response shapes for the OpenAPI document |
| `HQ_PERF_SAMPLES`, `HQ_PERF_ONLY`, `HQ_PERF_SQL` | Load exercise |
