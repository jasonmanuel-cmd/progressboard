# Progress Board v1 — Gap Analysis & Build Notes

## Verdict

The original 11-page Community Center blueprint is strong but too large for a first cut. The Progress Board v1 scope keeps the best idea — **evidence-based project truth** — and cuts everything that does not earn trust yet.

This repo implements that v1 slice. On 2026-11-25 the audit findings below were fixed; the remaining work is real-world verification, not construction.

## What the v1 gets right

- **Evidence rules enforced in code.** Local ≠ committed ≠ pushed ≠ preview ≠ production. Unknown stays unknown.
- **Read-only by construction.** Read-only git commands; GET-only outbound allowlist with timeout; no writes to GitHub/Vercel.
- **Single-user, loopback-only.** Strict Host-header guard; owner fields require same-origin POST + per-session CSRF token.
- **No background complexity.** No watcher, raw buffer, purge cycle, polling daemon or LLM. Refresh is explicit and parallel.
- **Tested with recorded fixtures.** No live API calls in tests; throwaway git repos for local reader tests.

## Audit findings — resolved 2026-11-25

| Finding | Fix | Evidence |
|---|---|---|
| Folder was not a git repo; "review the final commit" impossible | `git init` + baseline commit; TDD checkpoint commits | `git log --oneline` |
| `npm test` failed (no dependencies on this machine) | `npm ci`; 49 tests now run here | `npm test` |
| Node 24 not pinned | `.nvmrc` = 24, `engines.node >=24 <25`; verified on v24.22.3 | `package.json` |
| Unknown pushed SHA became "Production behind pushed" | `productionMatchesPushed` is `null` unless both SHAs exist | `tests/readers-api.test.ts` |
| Unpushed local commit mislabeled "diverged" | 404 compare → `ahead-unverified`; other failures → Unknown | `tests/readers-api.test.ts` |
| Outbound fetch had no timeout | `AbortSignal.timeout` in `allowedFetch`, default 5000ms, configurable | `tests/http-allowlist.test.ts` |
| Sequential refresh risked the 5s budget | `Promise.all` across projects with per-project failure isolation | `src/cards.ts` |
| `.env` loaded from repo CWD | Env now loads from data dir or `PB_ENV_FILE`; README corrected | `tests/config.test.ts` |
| No way to map real projects | `npm run pb -- projects add/list/park/remove` | `tests/cli.test.ts` |
| No backup path | `npm run pb -- backup` using SQLite backup API | `tests/cli.test.ts` |
| Host guard accepted `localhost:<anything>` | Strict host + numeric port validation | `tests/server.test.ts` |

## Still open (human verification — step 3)

| Gap | Why it matters | Owner action |
|---|---|---|
| Choose the machine | Scope says pick one; repo currently sits on Blunts' machine | Decide and record it; Jason's folders show Local Unknown |
| Vercel team token | Projects sit under a team; token must be team-scoped | Create token with expiry, confirm scope |
| Which repos | The 5 suggested projects are a guess | Confirm owners/repos/Vercel IDs with the CLI |
| Unconfirmed API fields | `target=preview`, `meta.githubCommitSha`, compare counts | Check against live responses; keep Unknown fallback |
| Not on Vercel | SmallClaimsPro deploys from Netlify | v1 shows "No deployment"; no Netlify reader by design |
| Real hand-check | Fixtures are not proof | Map 5 real projects, verify each card against GitHub/Vercel |
| Fresh-session review | Must review the final commit, not a sandbox copy | Run Claude Code in a fresh session on HEAD |
| Windows Credential Manager | `.env` outside repo is supported, not DPAPI | Decide if Credential Manager is required before live use |

## Gaps deferred from the original 11-page blueprint (intentional)

Newscaster / 2-hour bulletins; discussion board and owner-decision workflow; MCP / SessionStart hooks / Hermes; two-machine sync; file watcher / raw event buffer / atomic purge; any LLM summarization; agent logins / scoped identities; Windows autostart / Task Scheduler; 10k-event rehearsal.

## Verification performed on this machine

- `npm ci` — dependencies installed (npm reported 7 advisories; see below).
- `npm test` — **49/49 passing** across 7 files.
- `npm run test:coverage` — statements/lines **85.8%**, functions **88.7%**, branches **71.3%**.
- `npm run build` — `tsc --noEmit` clean.
- `git log` — baseline, RED and GREEN checkpoint commits on `main`.

## Not verified here

- Real Node 24 Windows runtime with live tokens (Node 24.22.3 is present, but no live calls were made).
- Windows Credential Manager / DPAPI.
- Live GitHub/Vercel API field shapes against Jay's real projects.
- DNS rebinding behavior in a real browser beyond Host-header tests.
- Task Scheduler / autostart (out of scope for v1).

## Dependency note

`npm ci` reported 7 advisories (3 moderate, 2 high, 2 critical) in transitive packages. No fix was applied because `npm audit fix --force` changes major versions. Review before exposing the app beyond loopback.
