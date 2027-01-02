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
| B8 | Which mailbox sends HQ notices through Mail, and whether e-mail notices are wanted at all | Mail owner | Notices appear in the app only (`HQ_NOTICE_EMAIL` is off) |

## Work on the staging host

| ID | Dependency | Who can do it | Until then |
| --- | --- | --- | --- |
| E4 | Storage outside the host for the evidence files and, separately, for the key volume. The staging secret `CA_STAGING_MAIL_BACKUP_ENV` (repository address, password and access keys) was never set, and the existing Mail backup does not include HQ evidence | The owner of the storage account supplies it; then the HQ volumes must be added to the backup | One copy a day is kept on the same host, seven in all; losing the host loses the files |
| E5 | The legacy Main DEV database was already failing before this work | Its owner | Older dashboard figures stay degraded; HQ does not use it |

## Phase boundaries

Payroll execution, payments, transfers, product activation and marketing sending are not part of Phase 1. Approval in HQ does not perform them. Leave, publication and product actions stay with their existing owners, and HQ reads the result back.
