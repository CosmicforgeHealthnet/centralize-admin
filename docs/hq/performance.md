# Performance report

Measured on a disposable database with synthetic data: 40 departments, 1,002 staff, 50,000 tasks and 20,000 requests. Raw results, including the slowest statement and its indexes, are in [evidence/performance.json](evidence/performance.json).

**Every scenario met the proposed targets** (p95 of 500 ms for lists and 1 s for local writes, 25 requests at once). Times are in milliseconds, 400 requests each.

| Scenario | p50 | p95 | p99 | Max | Limit for p95 | SQL statements | Errors |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Department work, head | 272 | 336 | 402 | 404 | 500 | 24 | 0 |
| Department work, second page | 317 | 356 | 372 | 382 | 500 | 24 | 0 |
| My work, employee | 252 | 295 | 302 | 311 | 500 | 25 | 0 |
| Department requests, head | 311 | 354 | 374 | 381 | 500 | 25 | 0 |
| Decisions waiting, head | 363 | 400 | 414 | 423 | 500 | 27 | 0 |
| Department staff | 234 | 287 | 297 | 298 | 500 | 27 | 0 |
| Department workload | 322 | 377 | 400 | 408 | 500 | 33 | 0 |
| Search, head | 355 | 410 | 447 | 466 | 500 | 32 | 0 |
| Search, employee | 358 | 410 | 437 | 489 | 500 | 33 | 0 |
| Search, rare words | 359 | 426 | 448 | 473 | 500 | 33 | 0 |
| Search, no match | 326 | 372 | 388 | 404 | 500 | 32 | 0 |
| Home | 259 | 300 | 309 | 316 | 500 | 34 | 0 |
| Company work, Founder | 273 | 300 | 309 | 322 | 500 | 27 | 0 |
| Company requests, Founder | 313 | 359 | 374 | 377 | 500 | 28 | 0 |
| Assign new work | 650 | 846 | 942 | 974 | 1000 | 77 | 0 |
| Comment on work | 505 | 604 | 642 | 672 | 1000 | 55 | 0 |
| Draft a request | 563 | 691 | 742 | 782 | 1000 | 62 | 0 |

## Conditions

- One API process, PostgreSQL 16.16 and the load generator shared one machine with 4 CPUs. All 25 clients sent their next request at once, with no pause between requests.
- PostgreSQL ran with `fsync=off`, so writes skip the disk flush a real server makes. Expect slower writes on a normal disk.
- The staging host was not measured. These numbers show that the queries and their growth are sound; they do not show the capacity of that host.
- PostgreSQL still chose a full scan in some statements. Most are on small tables (offices, role versions, shares, appointments). Two are not: `hq_requests` (20,000 rows) and `hq_request_steps` (15,000 rows), in decision, search or request lists. They stayed within the limit here, but their cost grows with the table. Check them again before these tables reach about 100,000 rows.

## What the exercise changed

| Problem | Before | After |
| --- | --- | --- |
| Decision inbox looked up sources one row at a time | p95 6,121 ms, 1,041 statements | p95 400 ms, 27 statements |
| Authority loading read relations that had no rows | extra statements on every request | read only when a row exists |

`tests/hq/isolation.test.js` keeps a limit on the number of statements per page, so a per-row lookup fails the suite.

## Run it again

```sh
cd services/central-admin-api
node --require ./tests/helpers/network-guard.js tests/hq/performance.js > result.json
```

`HQ_PERF_SAMPLES` sets the number of requests and `HQ_PERF_ONLY` selects scenarios by name.
