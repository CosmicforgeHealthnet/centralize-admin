# Phase 1 implementation overview

HQ is a module of the existing API: `services/central-admin-api/src/modules/hq`, served at `/api/v1/hq`. It reuses the Express app, sessions, two-factor confirmation, error format and Admin database.

## Layout

| Path | Holds |
| --- | --- |
| `src/modules/hq/index.js`, `router.js`, `registry.js` | Composition, one pipeline for every operation, and the operation list |
| `src/modules/hq/<area>/` | Corporate, governance, directory, access, lifecycle, work, evidence, requests, me, platform, it, legal, security |
| `src/modules/hq/worker/`, `src/hq-worker.js` | Queue, handlers, schedules and the worker process |
| `src/modules/hq/seed/`, `actions.js` | 40 departments, 19 roles, 13 policies, 13 request types, 195 actions |
| `src/shared/auth/hq-actor.js`, `hq-policy.js` | Who is acting, and what one grant allows |
| `src/shared/hq/` | Transaction, context, validation, paging, errors |
| `scripts/hq/` | Seed, bootstrap, reconcile, access comparison, contract, requirements, operation acceptance, runtime keys and checks |
| `.github/scripts/staging-hq-runtime.sh`, `infrastructure/hq/` | What a staging deployment sets up for HQ, and its switches |
| `.github/scripts/ca-staging-release-gate.py` | The host's check of each release and its migrations |

Every operation passes the same steps: session, input check, company and position, two-factor, authority, version, change, audit, event, response. A new operation is one `op(...)` entry; it cannot skip a step.

## Choices the specification left open

| Choice | Reason |
| --- | --- |
| A reviewed change answers 202 with a request. Applying it later does not open another review. | One decision per change |
| The chair or secretary may sign the resolution their own body passed, with the motion as its approval | Otherwise each signature needs a second vote |
| A closure is refused while work, requests, reservations or obligations are open | Nothing owed is lost |
| After an outage only the latest due occurrence of recurring work is created | People do not get a pile of stale tasks |
| Contradictory pay evidence raises a restricted issue without names or amounts | Finance sees it without exposing pay |
| An export expires after 24 hours and downloads once | Short exposure |
| A health reading older than 90 seconds is unknown | A stopped check is not a healthy one |
| HQ does not connect to the legacy Main database, even to test it | The specification forbids relying on it |
| The worker is a separate container that every deployment puts on the API's image | A worker fault cannot take the API down |

## Changes to older routes

Active without any switch:

- Account deletion answers 405 `RETENTION_PROTECTED`; the database refuses it too.
- Deactivation, role changes and password resets end live sessions.
- Administrators work only inside their own department. SUPER is unchanged.
- Payslips say paid only with matching evidence.
- HR documents are visible to their owner, or with the `hrm/documents` view right.
- Exported text can no longer start a spreadsheet formula.
- A support chat connection ends with its session.
- Invalid input on the administrator and notification pages answers 400 instead of 500, and a foreign origin 403.

## Checks

```sh
cd services/central-admin-api
npm run hq:contract        # document, router and register agree
npm run hq:seed:check      # seed data is complete
npm run hq:traceability    # every requirement names code and a test that exist
npm run test:hq            # needs a disposable local PostgreSQL
```
