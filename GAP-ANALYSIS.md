# Progress Board v1 — Gap Analysis & Build Notes

## Verdict

The original 11-page Community Center blueprint is **strong and buildable**, but too large to land as one first cut. The Progress Board v1 scope you added is the right move: it keeps the best idea in the blueprint — **evidence-based project truth** — and cuts everything that doesn’t earn trust yet.

This repo implements that v1 slice as a working local app with tests.

## What the v1 gets right

- **Evidence rules enforced in code.** Local ≠ committed ≠ pushed ≠ preview ≠ production. Unknown stays unknown.
- **Read-only by construction.** Local git uses read-only commands; outbound HTTP is GET-only behind an allowlist; no writes to GitHub/Vercel.
- **Single-user, loopback-only.** Host-header guard blocks DNS rebinding; owner fields require same-origin POST + per-session CSRF token.
- **No background complexity.** No watcher, no raw buffer, no purge cycle, no polling daemon, no LLM. Refresh is explicit.
- **Tested with recorded fixtures.** No live API calls in tests; throwaway git repos for local reader tests.

## Gaps / risks to close before real Windows use

| Gap | Why it matters | Recommended fix |
|---|---|---|
| Node 24 pin | Spec targets Node 24 LTS; sandbox ran Node 20. | Install/pin Node 24 LTS on Windows; add `.nvmrc`/engines check. |
| Windows Credential Manager | Tokens in `.env` are dev-only; spec prefers Credential Manager. | Add a small Windows credential adapter (DPAPI/Credential Manager) behind the same config interface. |
| Project mapping UI/CLI | v1 seeds fixture projects; real use needs owner-approved mapping. | Add a simple owner-only “Add/Edit project” form or `node dist/cli.js projects add ...`. |
| Vercel API field confirmation | Spec calls out `target` preview value and `meta.githubCommitSha` location. | Verify against live Vercel responses during real run; keep Unknown fallback (already implemented). |
| GitHub compare semantics | Ahead/behind depends on compare direction; easy to invert. | Confirmed by tests with recorded fixtures; recheck against real repo during hand-check. |
| Local process trust boundary | Loopback + no login means any local process can read the page. | Acceptable for v1; add real auth before any non-loopback exposure. |
| SQLite durability/backup | Spec mentions backup/restore discipline. | Add `backup` command using SQLite backup API; keep DB in LocalAppData. |
| Multi-machine folders | Projects on other PC show Local Unknown. | Correct for v1; later add per-machine agents or explicit export/import. |

## Gaps deferred from the original 11-page blueprint (intentional)

These are **not v1 bugs**; they are the right cuts:

- Newscaster / 2-hour bulletins
- Discussion board / owner decisions workflow beyond the 3 fields
- MCP server / SessionStart hooks / Hermes
- Two-machine sync
- File watcher / raw event buffer / atomic purge cycle
- Any LLM summarization
- Agent logins / scoped identities
- Windows autostart / Task Scheduler
- 10k-event rehearsal

## Suggested path after v1 earns trust

1. **Real Windows hand-check.** Map 5 real projects, verify every card against GitHub/Vercel by hand, log outbound GETs.
2. **Credential Manager + project mapping UI.** Make live mode safe and easy.
3. **Test receipts.** Add structured test-receipt ingestion (the blueprint’s “proof needed” becomes provable).
4. **Deterministic bulletin.** Only after cards are trusted; derive from snapshots, no LLM required.
5. **Discussion/decisions.** Add owner decisions as first-class records before any agent-to-agent forum.
6. **MCP read-only brief.** Expose `project_brief` read-only first; no shell/deploy/write tools.

## What I verified here

- `vitest run`: **25/25 tests passing** (allowlist, git-local, GitHub/Vercel recorded readers, evidence/attention/sort, server host guard + CSRF).
- Fixture smoke run: server binds loopback, renders 5 project cards, shows Needs attention / Active / Parked states.
- Outbound allowlist blocks non-GET and non-allowlisted paths; logs sanitize URLs and never include token values.

## What I did not verify (environment limit)

- Real Windows Node 24 LTS install/runtime.
- Windows Credential Manager / DPAPI.
- Live GitHub/Vercel API behavior against Jay’s real repos/projects/tokens.
- DNS rebinding behavior in a real browser beyond Host-header guard unit/integration checks.
- Task Scheduler/autostart (out of scope for v1).
