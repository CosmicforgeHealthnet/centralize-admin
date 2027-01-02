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
| Every operation without a session | `catalogue`, 243 of 243 | 401 |
| Every operation that takes input, with unknown, missing or wrongly typed fields | `catalogue`, 147, 143 and 143 operations | 400 |
| Every change to an existing record, without its version and with an old one | `catalogue`, 90 and 90 operations | 428, 412 |
| Every operation that needs a duty, as an employee without it | `catalogue`, 152 of 152 | 403, nothing changed |
| Every role on every operation outside its published actions | `isolation`, 2,344 of 2,344 combinations | 403 |
| Every sensitive operation without recent two-factor | `catalogue`, 97 of 97 | 403, nothing changed |
| Every record operation on an absent record, and on another company's, department's and product's record | `catalogue`, 126, 119, 119 and 119 operations | 404, or 403 where everyone may read it |
| A SUPER tier with every older right, compared with a plain employee, on every operation | `boundaries` | No difference |
| Older staff routes with enforcement on | `legacy-routes`, 84 of 84 | 403 |
| Cookie session with a foreign origin, or a missing or wrong CSRF token | `boundaries` | 403 |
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
| A person who does not exist was answered differently on people and assignment routes | It could be used to test IDs | 404, as elsewhere |
| A requester could split spending by writing different grouping keys | A spending limit could be passed | Linked by supplier, beneficiary and requester, whatever is written |
| A repeated command that waited for the first answered with an older view | Two different answers to one command | The repeat reads the state again after waiting |
| Platform faults had no owner and no operator could see them | Nobody would react | One issue per served company, with an owner |
| E-mail choice and quiet hours were saved but never used | A setting without effect | Applied, or the page says it is not available |
| A late service request and an ended policy exception told nobody | Missed deadlines | Escalated and announced once |
| The support chat connection checked the wrong key and never checked again | Valid sessions could be refused, and an open connection outlived its session | The API's own session rule, repeated while the connection is open |
| Invalid input on two older pages and a request from a foreign origin answered 500 | Looked like a fault | 400 and 403 |
| HQ accepted bodies up to 64 KB | The specification says 10 KB | 10 KB |

## The release path

| Rule | How it is kept |
| --- | --- |
| GitHub has no root and no database access on staging | A request counts only for this repository, `staging`, this workflow and this commit | Short-lived identity token, verified on the host. CI checks the rules against a token GitHub really issued. |, through a socket that one account may open |
| A request counts only for this repository, `staging`, this workflow and this commit | Short-lived identity token, verified on the host |
| SQL is never trusted because it arrived | It must equal the files of the commit, keep the accepted history and only add to the schema |
| Nothing is marked as applied by hand | Backup, rehearsal, one application, schema comparison, then the receipt |
| Keys never leave the host | Made by the release image inside a volume; only fingerprints are printed |

Tested by `.github/scripts/tests`: `staging-release-gate-test.py`, `staging-release-gate-replica.sh`, `staging-lifecycle-test.sh` and `staging-deploy-replica.sh`.

## Limits of this report

It was produced by the team that wrote the code, using automated tests. No independent penetration test was done. Evidence storage and scanning were tested with a real volume and a real ClamAV, and with an emulator for S3 and KMS.
