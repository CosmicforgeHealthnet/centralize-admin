# External dependencies and business decisions

None of these could be settled in code. Until each is done, the related part stays closed and says so.

## Decisions for the business

| ID | Decision | Owner | Until then |
| --- | --- | --- | --- |
| B1 | The root company, the Founder's account ID, an independent alternate and two reviewers who are not the Founder | Board or owners | Nobody has company-wide authority; HQ has no company |
| B2 | Which departments open, who leads each, and how each reports | Founder, after B1 | All 40 departments stay `PLANNED` |
| B3 | The right department for each uncertain staff record | HR with each head | They stay `UNRESOLVED` and keep their older access |
| B4 | Spending categories, limits, currency and conflict rules | Finance and the board | Requests to spend cannot be approved |
| B5 | Which source proves a payment | Finance | Pay shows as recorded or unknown, never paid |
| B6 | Signatories, legal boundaries and obligation owners for each company | Company secretary and Legal | No mandate exists |
| B7 | Review intervals, the longest emergency term, retention periods and sponsors for service identities | Security and Legal | The defaults in the seeded policies apply |

## Work on the staging host

| ID | Dependency | Who can do it | Until then |
| --- | --- | --- | --- |
| E1 | The host's migration policy must list the 51-file manifest | Operator with root on the staging host ([runbook, step 2](deployment-runbook.md)) | The gate refuses every new API image and restores the previous one. This happened on 2 January 2027. |
| E2 | HQ switches in the staging env file | Operator | HQ answers 503 |
| E3 | HQ worker container | Operator, once | No background work |
| E4 | Evidence volume, encryption key and ClamAV | Operator | Uploads answer 503, or files stay quarantined |
| E5 | The legacy Main DEV database was already failing before this work | Its owner | Older dashboard figures stay degraded; HQ does not use it |

## Phase boundaries

Payroll execution, payments, transfers, product activation and marketing sending are not part of Phase 1. Approval in HQ does not perform them. Leave, publication and product actions stay with their existing owners, and HQ reads the result back.
