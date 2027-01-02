# Acceptance evidence, Q01 to Q22

Tests run the real API and worker against real PostgreSQL 16 with synthetic people. Nothing is mocked inside HQ. Names in quotes are steps in `services/central-admin-api/tests/hq/<file>.test.js`. Totals are in [completion-report.md](completion-report.md).

**These results come from disposable databases.** The same journeys also run in every staging deployment; the [completion report](completion-report.md) says whether that has happened yet.

| ID | Requirement | Evidence | Result |
| --- | --- | --- | --- |
| Q01 | Identity fixture | `tests/hq/company.js` and `world.js`: companies, all 40 departments, staff, contractor, CMO, Founder, alternate, linked accounts | Pass |
| Q02 | Fresh schema | migration "the result is identical to a fresh installation" | Pass |
| Q03 | Upgrade from 44 files | migration "the files apply in order, quickly, and change no older row" | Pass |
| Q04 | Replay and resume | transition "an interrupted run resumes with the same run and no duplicates"; "a second full run changes nothing"; "a record edited meanwhile is queued again, once"; "the access comparison reports every gain and needs a reviewer for each" | Pass |
| Q05 | Compatibility | migration "before the migrations the API keeps working and HQ refuses clearly"; `rollback.js` with the real previous release, 8 of 8 | Pass |
| Q06 | Guards | transition "the wrong target is refused before anything is read"; migration "a failing migration leaves nothing behind"; static "HQ never opens a product database or bridge itself"; existing manifest and migration CI tests | Pass |
| Q07 | Department wall | isolation "each head and each employee sees only their own department"; "a direct link to another department answers as if it did not exist"; "every readable record type is refused to an unrelated employee"; journey-cmo "17 Finance cannot reach the work anywhere" | Pass |
| Q08 | Founder | isolation "the designated Founder sees every department"; acceptance "an unrelated company group is invisible, even to the Founder"; journey-requests "nobody decides their own request" | Pass after a fix: companies of another group were listed |
| Q09 | Direct leadership | journey-cmo "07 the CMO creates an Email Marketing unit" to "15 it is resubmitted and approved"; journey-access "a department lead cannot widen access or grant themselves anything"; "a deputy acts within a delegation that ends at once" | Pass |
| Q10 | Time limits | rules "a grant works from its first instant and stops at its last"; "the appointment behind a grant ends it at the same instant"; "month ends and holidays move to a real day"; integrity "a grant revoked while a command runs: the two never both win silently" | Pass |
| Q11 | Data controls | legacy "a tier alone does not open another person's documents"; journey-operations "evidence is stored privately and downloaded with a one-use ticket"; journey-cmo "20 the reviewer sees only the approved fields" | Pass |
| Q12 | Independent review | integrity "one human with two accounts is one person"; "a contractor and a delegate cannot decide"; acceptance "with no independent reviewer a request is blocked and nothing is skipped"; journey-requests "a rejection can be revised or appealed to someone new" | Pass |
| Q13 | Product boundary | rules "a right in one place and a right in another never add up"; "a limit on something the record does not have is a refusal, not everything"; "the wrong environment, an unknown rule and a denial refuse"; catalogue "product duties reach no other product's record"; existing product gateway suites | Pass |
| Q14 | Account end | legacy "deactivation through every route ends sessions and HQ authority at once"; "a Mail outage leaves a durable retry, not open access"; journey-cmo "23 every form of access is gone" | Pass |
| Q15 | Corporate | acceptance "without a quorum nothing is resolved, and a recusal counts as one"; "a signature must be for the exact revision, separate and by the right person"; "a branch cannot close while something is still owed"; journey-governance "an obligation is filed, rejected, filed again and accepted" | Pass after a fix: closure ignored open obligations |
| Q16 | Department | integrity "two people cannot win the same single seat"; journey-operations "a transfer, an end and a successor keep work moving"; "a plan is drafted, submitted and approved"; journey-requests "a department offers a service and handles what arrives" | Pass |
| Q17 | Work | rules "recurring work keeps its local time when the clocks change"; integrity "dependencies cannot loop and time cannot overlap"; "finished work reopens with its history, and the older task follows"; journey-operations "recurring work is created once per due date" | Pass |
| Q18 | Requests | acceptance "every request template can be drafted, submitted and reaches a real reviewer"; "a stage that needs two people waits for both"; integrity "a changed request needs a new decision"; journey-requests "a failed owner outcome can be retried only after proof" | Pass |
| Q19 | Truth | legacy "a payslip says paid only with matching proof, everywhere"; acceptance "an approved publication or product action is never reported as done by HQ"; recovery "the heartbeat shows a working, a stale and a stopped worker" | Pass |
| Q20 | Recovery | recovery "a crash after claiming is taken over by another worker, once"; "a repeated delivery has no second effect"; "an outage is retried with growing delays and then stops visibly"; acceptance "a growing queue is reported, drains completely and repeats nothing"; "an export loses its file when access changes or time runs out" | Pass |
| Q21 | Specialists | journey-specialists "a device moves through accepted custody"; "verified recovery resets two-factor and ends every session"; "a case is contained, independently reviewed, restored and closed"; journey-governance "a legal matter stays with its members and clears exact terms" | Pass |
| Q22 | Contract | `npm run hq:contract` compares 243 operations in the document, router and register; all steps of `catalogue.test.js`, each with the exact number of operations it must cover; [operation-acceptance.md](operation-acceptance.md) has the result per operation. CI fails on any gap, and a new operation is included by itself. Every successful response in every suite is compared with the document. | Pass |
| Load | 40 departments, 1,002 staff, 50,000 tasks, 20,000 requests, 25 at once | [performance.md](performance.md) | Within targets on the test machine |

## The mandatory business journey

`journey-cmo.test.js` runs the 24 steps in one continuous story through the HTTP API, with the database and worker behind it. Each step is a separate named test, from "01 the corporate entity exists and is active" to "24 all history, approvals and audit evidence remain". Step 06 runs before step 05, because a department must be open before its chief can be appointed.
