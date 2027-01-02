# Security and authorization report

## How a decision is made

1. A valid session and, for sensitive actions, a two-factor confirmation at most five minutes old.
2. The account resolves to one person through a verified link. Two accounts of one person count once.
3. One grant must cover the whole request: action, company, department, unit, product, site, market, environment, fields and time. Parts of different grants are never combined.
4. The same limit is compiled into the SQL of every list, search, count, export, notification and worker job.
5. Changes re-read the authority inside the transaction. A grant revoked while a command runs cannot be used.

A hidden record answers 404, like one that does not exist. A visible record with a forbidden action answers 403.

| Who | What they may do |
| --- | --- |
| Founder | See every department in their own group. This needs the recorded bootstrap appointment; an email, tier or account age never gives it. No access to another group, to matter files without membership, or to approval of their own requests. |
| CMO or head of department | Manage their own department inside their grant. Cannot widen their own access or pass on borrowed authority. |
| Employee | Own work, own pay and leave, and a minimal directory |
| Another department | Only a reviewed share with a fixed record, fields, actions and end time |
| Older SUPER or ADMIN tier | Gives no HQ authority |

## Verification

| Check | Evidence | Result |
| --- | --- | --- |
| 40 departments, heads and employees see only their own | `isolation` | Pass |
| Every operation without a session | `isolation`, all 243 | Refused |
| Every operation with unknown fields, missing key or missing version | `isolation` | Refused |
| Every operation outside an employee's rights | `isolation` | Refused |
| Sensitive operations without recent two-factor | `isolation` | Refused |
| Two accounts, contractor, delegate, requester and beneficiary as reviewer | `integrity`, `journey-requests` | Refused |
| Direct database changes to audit, ballots, decisions and signed versions | `migration` | Refused by PostgreSQL |
| Deactivation through each older route | `legacy` | Sessions, tokens and HQ authority end at once |
| HQ opening a product database, bridge or the legacy database | `static` | None |
| Secret scan, network guard, production dependency audit | repository tools | See [completion-report.md](completion-report.md) |

## Defects found and fixed during the work

| Defect | Effect | Fix |
| --- | --- | --- |
| Group-wide authority on companies had no group limit | A Founder could list companies of an unrelated group | Companies are limited to the actor's group; covered by `acceptance` |
| Older account deletion removed tasks, payroll and documents | Loss of history | Refused by the API and by the database |
| A deactivated account kept its session | Access after exit | Sessions and tokens end in the same transaction |
| A payslip said paid from the recorded status alone | False payment claim | Paid only with matching verified evidence |
| An administrator could change accounts of other departments | Access across departments | Limited to their own department |
| Exported names could hold spreadsheet formulas | Code could run on opening | Neutralized |
| A company could close while obligations were open | Lost obligations | Closure refused until settled |
| A refusal was answered before its audit entry was saved | A crash in between could lose the entry | The entry is saved first |

## Limits of this report

It was produced by the team that wrote the code, using automated tests. No independent penetration test was done. Evidence storage and virus scanning were tested with local substitutes, not with the staging services.
