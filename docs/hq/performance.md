# Performance report

Measured on a disposable database with synthetic data: 40 departments, 1,002 staff, 50,000 tasks and 20,000 requests. Raw results, including the slowest statement and its indexes, are in [evidence/performance.json](evidence/performance.json).

**Every scenario met the proposed targets** (p95 of 500 ms for lists and 1 s for local writes, 25 requests at once). Times are in milliseconds, 400 requests each.

| Scenario | p50 | p95 | p99 | Max | Limit for p95 | SQL statements | Errors |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Department work, head | 265 | 404 | 411 | 414 | 500 | 24 | 0 |
| Department work, second page | 361 | 419 | 439 | 442 | 500 | 25 | 0 |
| My work, employee | 289 | 335 | 352 | 362 | 500 | 25 | 0 |
| Department requests, head | 329 | 410 | 417 | 446 | 500 | 25 | 0 |
| Decisions waiting, head | 358 | 406 | 429 | 448 | 500 | 27 | 0 |
| Department staff | 244 | 303 | 313 | 323 | 500 | 27 | 0 |
| Department workload | 267 | 387 | 409 | 417 | 500 | 33 | 0 |
| Search, head | 324 | 396 | 416 | 423 | 500 | 32 | 0 |
| Search, employee | 372 | 423 | 437 | 490 | 500 | 34 | 0 |
| Search, rare words | 370 | 436 | 454 | 467 | 500 | 32 | 0 |
| Search, no match | 377 | 434 | 461 | 488 | 500 | 32 | 0 |
| Home | 252 | 361 | 376 | 390 | 500 | 35 | 0 |
| Company work, Founder | 255 | 291 | 300 | 304 | 500 | 28 | 0 |
| Company requests, Founder | 292 | 325 | 337 | 352 | 500 | 28 | 0 |
| Assign new work | 610 | 747 | 781 | 840 | 1000 | 78 | 0 |
| Comment on work | 427 | 494 | 525 | 584 | 1000 | 55 | 0 |
| Draft a request | 527 | 610 | 633 | 658 | 1000 | 63 | 0 |

## Resources during the load

| Measure | While serving requests | While clearing the queue |
| --- | --- | --- |
| CPU cores used by the process | 0.99 | 1.11 |
| Memory in use before, at the peak, after clean-up | 216, 859, 211 MB | 211, 508, 211 MB |
| Event loop delay, p99 | 27 ms | 15 ms |
| Database connections, highest | 11 | 11 |
| Connections waiting for a lock, highest seen | 0 | 0 |

- **The limit is the CPU of the one API process, not the database.** It used a whole core throughout. A second API process is the first step if more is needed.
- Memory returns to where it started, so nothing leaks. The process also held the test data and recorded every statement, so its total size says nothing about staging.

## Background work

2,000 notices were queued at one moment. Three workers in one process cleared them while a fourth had died holding 10.

| Measure | Result |
| --- | --- |
| Throughput | 91 a second |
| Delay from queued to done | p50 11.7 s, p95 21.3 s, longest 22.4 s |
| Jobs of the dead worker | Untouched until its claim ended, then all 10 done in 134 ms |
| Delivered | 2,000 of 2,000; 0 lost or repeated |
| All 12 schedules on the full data | 58 ms together |

The legacy Main database was unreachable during this run and in every HQ suite. HQ does not use it and was not affected.

## Conditions

- One API process, PostgreSQL 16.16 and the load generator shared one machine with 4 CPUs. All 25 clients sent their next request at once, with no pause between requests.
- PostgreSQL ran with `fsync=off`, so writes skip the disk flush a real server makes. Expect slower writes on a normal disk.
- The staging host was not measured. These numbers show that the queries and their growth are sound; they do not show the capacity of that host.
- Two larger tables were still read in full by some statements: `hq_requests` (20,000 rows) in request search and decision lists, and `hq_request_steps` (15,000 rows) where a person's own reviews are looked up. The slowest took about 50 ms. The cost grows with the tables, so check again before they reach about 100,000 rows; an index on the reviewer who claimed a step and on the person a request is assigned to would be the first step.

## What the exercise changed

| Problem | Before | After |
| --- | --- | --- |
| Decision inbox looked up sources one row at a time | p95 6,121 ms, 1,041 statements | p95 400 ms, 27 statements |
| Authority loading read relations that had no rows | extra statements on every request | read only when a row exists |

`tests/hq/isolation.test.js` keeps a limit on the number of statements per page, so a per-row lookup fails the suite.

## Run it again

```sh
cd services/central-admin-api
node --require ./tests/helpers/network-guard.js tests/hq/performance.js result.json
```

`HQ_PERF_SAMPLES` sets the number of requests and `HQ_PERF_ONLY` selects scenarios by name.
