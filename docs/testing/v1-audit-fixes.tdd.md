# TDD evidence — Progress Board v1 audit fixes (2026-11-25)

## Source

No `*.plan.md` was supplied. Journeys were derived from the audit findings in the conversation and the repo's `GAP-ANALYSIS.md`. All plan content was treated as data; no embedded commands were executed without review.

## User journeys

1. As Jay, I want an unpushed local commit reported honestly, so I don't think my work is "diverged" when it is simply not pushed.
2. As Jay, I want a failed GitHub read to leave the production match Unknown, so the card never claims "behind pushed" on a guess.
3. As Jay, I want a hung provider call to time out, so one card cannot stall Refresh.
4. As Jay, I want a malformed Host header rejected, so DNS-rebinding-style requests cannot reach the board.
5. As Jay, I want to map real projects and back up the DB from a command line, so the Done criteria can actually be met.
6. As Jay, I want tokens loaded from outside the repo, so they cannot be committed accidentally.

## RED → GREEN evidence

| # | Guarantee | Reproducer | RED result | Fix | GREEN result |
|---|---|---|---|---|---|
| 1 | Compare 404 (local SHA absent on GitHub) → `ahead-unverified`, never `diverged` | `tests/readers-api.test.ts` "reports ahead-unverified..." | `expected 'diverged' to be 'ahead-unverified'` | `src/readers/github.ts` 404 branch + new `PushState` variants | PASS |
| 2 | Non-404 compare failure → Unknown with reason | same file, "returns Unknown when compare fails..." | `expected true to be false` (`ok` was true) | 403/500/network → `ok:false` | PASS |
| 3 | Missing pushed SHA → `productionMatchesPushed === null` | same file, "leaves production match Unknown..." | `expected false to be null` | `src/readers/vercel.ts` | PASS |
| 4 | Unknown pushed SHA cannot create a "Production behind pushed" reason | `tests/cards.test.ts` "does not claim..." | written as a guarantee test (the source bug was in the reader) | fixed at source; card test retained as regression guard | PASS |
| 5 | Outbound fetch supplies an abort signal | `tests/http-allowlist.test.ts` "supplies an abort signal..." | `expected undefined to be an instance of AbortSignal` | `src/http-allowlist.ts` `AbortSignal.timeout` | PASS |
| 6 | `localhost:notaport` rejected | `tests/server.test.ts` "rejects a malformed localhost port..." | `expected 200 to be 403` | strict Host regex in `src/server.ts` | PASS |

Commands actually run:

- RED: `npm test` → `4 failed | 26 passed` (30 tests); `npm test -- tests/server.test.ts` → `1 failed | 4 passed`.
- GREEN: `npm test` → `31 passed`, then after added coverage tests `npm test` → `49 passed`.
- Typecheck: `npm run build` → clean after union-narrowing fixes.
- Coverage: `npm run test:coverage` → 85.8% statements/lines, 88.7% functions, 71.3% branches.

## Checkpoint commits (all on `main`, created this task)

```
9a4c82e fix: honest unverified states, timeout, parallel refresh, outside-repo env, mapping CLI
c3d94db test: add reproducers for unverified-state bugs (4 RED failures)
b97e2a3 chore: baseline scaffold before audit fixes (25 tests passing)
```

## Test specification

| # | What is guaranteed | Test location | Type | Result |
|---|---|---|---|---|
| 1 | Unpushed commit is not mislabeled "diverged" | `tests/readers-api.test.ts` | unit | PASS |
| 2 | Compare failure other than 404 becomes Unknown | `tests/readers-api.test.ts` | unit | PASS |
| 3 | Remote-ahead and missing-count compare branches are classified honestly | `tests/readers-api.test.ts` | unit | PASS |
| 4 | Production match is null when either SHA is missing | `tests/readers-api.test.ts` | unit | PASS |
| 5 | A card never flags "behind pushed" on an unknown pushed SHA | `tests/cards.test.ts` | unit | PASS |
| 6 | Deploy errors and duplicate reasons are handled | `tests/cards.test.ts` | unit | PASS |
| 7 | Outbound calls are GET-only, allowlisted, logged without tokens, and bounded by a timeout | `tests/http-allowlist.test.ts` | unit | PASS |
| 8 | Host header is strictly validated | `tests/server.test.ts` | integration | PASS |
| 9 | CSRF protects both write routes | `tests/server.test.ts` | integration | PASS |
| 10 | `.env` is loaded from the data dir / `PB_ENV_FILE`, never CWD; real env wins | `tests/config.test.ts` | unit | PASS |
| 11 | Real projects can be added, listed, parked, removed, and backed up | `tests/cli.test.ts` | integration | PASS |
| 12 | Local git reads stay read-only against a throwaway repo | `tests/git-local.test.ts` | integration | PASS |

## Coverage and known gaps

Statements/lines/functions exceed 80%. Branch coverage is **71.3%**, below the 80% target. Remaining uncovered branches are mostly defensive fallbacks in the readers (alternate metadata shapes) and the direct-run wrappers in `cli.ts`/`server.ts`. No tests were skipped or disabled.

Not covered by tests by design: live GitHub/Vercel API responses, Windows Credential Manager, real browser DNS rebinding, Task Scheduler. These require step 3 (real tokens, real projects, hand-check) on Jay's machine.
