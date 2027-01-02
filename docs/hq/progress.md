# Progress register

| Package | Scope | Status |
| --- | --- | --- |
| Audit | Staging at `6d54360`: 1,691 tests, 1,682 passed, 9 skipped, none failed | Done |
| 1A | No deletion, session revocation, truthful pay, department-limited administrators, safe exports | Done |
| 1B | Migrations 45 to 51, people, companies, departments, roles, grants, reviews | Done |
| 1C | Work, requests, decisions, evidence, schedules, notifications, home | Done |
| 1D | IT, legal, security, secretariat, worker, transition scripts, contract | Done |
| Closure: tests | Every operation against every rule that applies to it, older routes, no skipped test | Done |
| Closure: requirements | 133 requirements, each with code and a test ([traceability.md](traceability.md)) | Done |
| Closure: release path | Release gate, schema check, HQ worker, keys, evidence volume, acceptance in the staging workflow | Done and rehearsed on a copy of the staging layout |
| Closure: load | Load, resources, queue, worker failure ([performance.md](performance.md)) | Done on the test machine |
| Staging | One installation of the release gate, as root (E1) | Done |
| Staging | Migrations, release, worker and acceptance on the real host | Done: commit `12cb2c0`, see [completion-report.md](completion-report.md#staging) |
| Real use | Founder, companies, leaders and staff | Waiting for [open-decisions.md](open-decisions.md) |
