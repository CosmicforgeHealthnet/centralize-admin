# Progress register

| Package | Scope | Status |
| --- | --- | --- |
| Audit | Staging at `6d54360`: 1,691 tests, 1,682 passed, 9 skipped, none failed | Done |
| 1A | No deletion, session revocation, truthful pay, department-limited administrators, safe exports | Done |
| 1B | Migrations 45 to 51, people, companies, departments, roles, grants, reviews | Done |
| 1C | Work, requests, decisions, evidence, schedules, notifications, home | Done |
| 1D | IT, legal, security, secretariat, worker, transition scripts, contract | Done |
| Verification | Q01 to Q22, load, upgrade, rollback rehearsal | Done on a disposable database |
| Release to staging | Push and CI | Done |
| Release to staging | Migration gate and deployment | Blocked: the host's migration list needs an operator with root |
| Activation | Bootstrap, reconciliation, worker, switches | Waiting for [open-decisions.md](open-decisions.md) |
