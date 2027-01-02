# Legacy department reconciliation report

The 13 older department values are suggestions, never appointments. `npm run hq:reconcile` lists every account with a proposal; only a named reviewer's decision links one.

| Older value | Suggested | Also consider | Rule |
| --- | --- | --- | --- |
| `FINANCE` | D15 | D16, D17, D18, D21 | Separate treasury, planning, tax and payroll by verified duties. Signing powers are never inferred. |
| `DEVELOPMENT` | D07 | D08, D09, D10, D11 | Architecture, reliability, quality and IT need relevant evidence. |
| `CUSTOMER_CARE` | D28 | - | Name the exact queues. No unrelated customer or product access. |
| `MARKETING` | D23 | D24 | Keep only authorized brands and channels. Brand needs its own mandate. |
| `SOCIAL_MEDIA` | D23 | D24 | Social unit or publishing responsibility after review. Sender and channel limits stay. |
| `EXECUTIVE` | A person decides | D01 | Review the named office and legal entity. Never an automatic Founder assignment. |
| `MANAGEMENT` | A person decides | - | Map from actual duties and an effective appointment. Ambiguous records stay in review. |
| `HR` | D19 | D20, D21, D22 | Recruiting, payroll and learning need distinct duties and field access. |
| `VERIFICATION` | D37 | - | Confirm product, case family, market, tenant and reviewer scope separately. |
| `RTC` | A person decides | D27, D28, D09 | Keep the product capability separate. Map to the actual function. |
| `TELEMEDICINE` | A person decides | D27, D28, D09 | Keep the product capability separate. Clinical content rights are never inferred. |
| `OPERATIONS` | D27 | D29, D30, D31, D32, D33 | Check site, function and remit first. |
| `CF_MEET_OPERATIONS` | D27 | D28 | Needs an independently approved CF Meet assignment. Existing product checks stay. |

Department codes are in [department-mapping.md](department-mapping.md).

## Rules

- Accounts, tasks and their IDs are never changed. Names, email addresses and tiers are never used to match people.
- An account with no department, an inactive account and a value marked "A person decides" stay `UNRESOLVED`.
- Linking an account creates a person and a membership. It gives no office, role or permission.
- A task is imported only when the department its assignee held on the task's date is proven. Otherwise it stays unresolved and keeps working in the older pages.

## Result so far

| Database | Result |
| --- | --- |
| Synthetic, all 13 values (`tests/hq/transition.test.js`) | Pass: dry run changes nothing; an interrupted run resumes without duplicates; a second run changes nothing; an edited record is queued again once; no authority is created |
| Real staging accounts | **Not run.** It needs the approved bootstrap input and reviewers in [open-decisions.md](open-decisions.md). There are no counts for real staff yet. |

The real run writes its counts to `hq_transition_runs`, readable at `GET /migration-runs`.
