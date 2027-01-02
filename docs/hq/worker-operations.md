# HQ worker and operations

The worker is a separate process, `npm run hq:worker` (`src/hq-worker.js`). It uses the API's image and Admin database. It is off until `HQ_WORKER=true`.

On staging every deployment starts it on the same image as the API, as container `admin-server-staging-hq-worker`, and waits for proof that it works: a fresh heartbeat of this release, its dependencies, and one file written, read and removed in the evidence store. Without that proof the worker goes back to its earlier image and the deployment fails.

## What it does

| Queue | Work |
| --- | --- |
| `executions` | Runs an approved action once and reads its result back |
| `exits` | Offboarding steps, including the Mail hand-over |
| `projections` | Keeps the older task pages in step with HQ work |
| `evidence` | Scans uploaded files |
| `notices`, `announcements` | In-app notices, and e-mail notices for people who chose them, outside their quiet hours |
| `exports` | Builds approved exports |

Schedules: recurring work, overdue work, obligations, access reviews, waiting decisions, late service responses, ended policy exceptions, appointment and access expiry, contradictory pay evidence, export clean-up and reading back the status of owner-managed requests.

## Guarantees

- A change and its event commit in one transaction, so an accepted change always has its event.
- A claim lasts 120 seconds and is renewed while work runs. If a worker dies, another takes over.
- An effect, its deduplication record and its completion commit together. Redelivery has no second effect.
- Failures retry after 1, 5, 15, 60 and 240 minutes, then stop as `DEAD` and raise an issue.
- Events of one record run in order. A stopped event does not block the others.
- After an outage only the latest due occurrence of recurring work is created.
- Access that has expired is refused by the API at once. It does not wait for the worker.
- On SIGTERM the worker stops claiming, finishes current work and exits within its time limit.

## Health

`GET /readiness` shows each component with its last check. A reading older than 90 seconds is `UNKNOWN`, not healthy.

The API itself watches the worker. Five minutes without a heartbeat raises one critical issue, owned by a person who may handle issues, in every served company.

| State | Meaning | Action |
| --- | --- | --- |
| `WORKER` unknown, `NO_HEARTBEAT` | No live worker | Check `HQ_WORKER`, then the container |
| `QUEUE` degraded, `BACKLOG` | Work is over 5 minutes late | Check the worker log; start a second worker if it is busy |
| `QUEUE` degraded, `DEAD_LETTERS` | Retries ran out | `GET /jobs`, fix the cause, then `POST /jobs/{id}/retry` |
| `EVIDENCE_STORE` or `EVIDENCE_SCANNER` disabled | Not configured | See [configuration.md](configuration.md) |
| `MAIN_DB` unknown, `NOT_OBSERVED` | HQ never connects to the legacy database, so it does not judge it | None |

## Everyday operations

| Task | How |
| --- | --- |
| See stopped jobs | `GET /jobs?state=DEAD` (Platform operator) |
| Retry a stopped job | `POST /jobs/{id}/retry`, with a reason and two-factor confirmation |
| Follow an accepted change | `GET /operations/{id}` from the 202 answer |
| Work on raised issues | `GET /exceptions`, then assign and resolve |
| Pause all background work | Set `HQ_WORKER=false` in `infrastructure/hq/staging-runtime.env` and push. The queue is kept. |
| Stop all changes | Set `HQ_WRITES=false` in the same file and push. Reads continue. |

Several workers may run together. Logs carry codes, counts and opaque IDs, never names, message text or file contents.

## Files and keys on staging

| Docker volume | Holds | Mounted in |
| --- | --- | --- |
| `admin-server-staging-hq-evidence` | Encrypted evidence files | API and worker |
| `admin-server-staging-hq-keys` | Keyrings, readable by their owner only | API and worker, read-only |
| `admin-server-staging-hq-backups` | One copy of the encrypted files per day, seven kept | Neither |

- The release image makes missing keys on the host. Only fingerprints are printed. An existing key is never replaced.
- Files are encrypted before they are stored and stay quarantined until the scanner that Mail already uses reports them clean. If that scanner is not running, files stay quarantined and readiness says so.
- **The copies are on the same host and do not hold the keys.** Copying both off the host, separately, is open item E4. Losing the key volume makes every stored file unreadable.
- To change a key, add a new ID to the keyring, make it the active one, and keep the old one.
