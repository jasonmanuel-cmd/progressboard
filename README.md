# Progress Board v1

A single-user, read-only, local Windows-first app that shows **one card per project** answering: *where does this project actually stand, and what proves it?*

Facts from local Git, GitHub and Vercel; three owner-typed fields; evidence rules enforced in code. No background polling, no watcher, no LLM, no newscaster, no discussion board, no MCP/hooks, no sync, no autostart.

## What it shows per card

| Field | Source | Notes |
|---|---|---|
| Working copy | Local folder Jay approves | Read-only git commands |
| Local | `git status --porcelain=v2 --branch` | Clean, or dirty with changed-file count |
| Last commit | `git log -1` | Short SHA, message, time |
| Pushed | GitHub branch head + compare | Same / ahead / behind / diverged / ahead-unverified / unverified |
| Preview | Vercel deployments (target=preview) | State + commit; **preview is never production** |
| Production | Vercel deployments (target=production) | State + commit + whether it matches the pushed commit |
| Blocker / Next action / Proof needed | Owner-typed | Saved to local SQLite |
| Last checked | Per-source snapshot | Age shown on every reading |

## Evidence rules (enforced in code)

- Changed files = **local only**. They prove nothing shipped.
- A commit = **committed, not pushed**.
- A matching GitHub branch = **pushed, not deployed**.
- A ready preview = **a preview, never production**.
- Production counts only when the production deploy's commit matches the pushed commit.
- A failed/missing/unlinked source shows **Unknown** with the reason. Old reads show their age.
- If the pushed SHA is unknown, the production match is **Unknown** — never "behind pushed".
- An unpushed local commit cannot be compared on GitHub: shown as **Ahead · unverified**, never "diverged".
- A non-404 compare failure (rate limit, permission, network) is **Unknown**, not a state guess.

Cards sort by **Needs attention** (blocker set, or production behind pushed / production error), then **Active**, then **Parked**.

## Requirements

- **Node 24 LTS** (pinned by `.nvmrc` and `package.json` `engines`; verified on `v24.22.3`).
- Git on PATH. Windows: normal non-admin PowerShell.

## Tokens — outside the repo

Tokens are read **only** from the data directory or an explicit path. The app never loads a `.env` from the repository root.

- Default: `%LOCALAPPDATA%\ProgressBoard\.env` on Windows (`./data/.env` elsewhere).
- Explicit: set `PB_ENV_FILE` to any absolute path.
- Real environment variables always win over `.env`.
- GitHub: fine-grained token, chosen repos, **Contents: read only**.
- Vercel: token scoped to Jay's team, with an expiry. The app enforces read-only by allowlisting GET paths.
- Never commit, print, send to the browser, or log a token.

## Quick start (fixture mode)

```bash
npm ci
New-Item -ItemType Directory -Force "$env:LOCALAPPDATA\ProgressBoard" | Out-Null
Copy-Item .env.example "$env:LOCALAPPDATA\ProgressBoard\.env"   # or set PB_ENV_FILE
npm test
npm run dev
# open http://127.0.0.1:4317
```

Fixture mode seeds 5 demo projects and makes no live outbound calls.

## Live mode

1. Create the two tokens (see above). Put them in the data-dir `.env` or environment variables.
2. Set `PB_FIXTURE_MODE=0`, `GITHUB_TOKEN`, `VERCEL_TOKEN`, `VERCEL_TEAM_ID`.
3. Map real projects with the CLI (no UI mapping form in v1):

```bash
npm run pb -- projects list
npm run pb -- projects add --name "Elite Auto Spa" --local "C:\path\to\repo" --owner OWNER --repo REPO --branch main --vercel-id PRJ --team TEAM
npm run pb -- projects park <id> [true|false]
npm run pb -- projects remove <id>
npm run pb -- backup [destination.db]
npm run pb -- doctor
```

4. Run `npm run pb -- doctor` for a JSON readiness report (token presence, project mapping, local paths, snapshot freshness). It never prints token values.
5. Run `npm run dev`, open `http://127.0.0.1:4317`, press **Refresh all**, and hand-check each card against GitHub and Vercel.

`PB_FETCH_TIMEOUT_MS` (default `5000`) bounds each outbound call. Refresh runs projects in parallel.

Refresh is incremental: a project is skipped when its stored snapshot is under 30 minutes old and the local HEAD SHA has not changed. GitHub `compare/<local>...<remote>` results and Vercel deployment details are cached in-process by immutable key (SHA pair / deployment id), so repeat refreshes avoid most provider calls. Use the per-card **Refresh** button to force a single project without waiting for the others. Cards with any source check over 30 minutes old get a **Stale** badge and are counted in **Stale evidence**.

## Security / safety guards

- Binds `127.0.0.1` only.
- Rejects any `Host` header that is not `127.0.0.1[:port]` or `localhost[:port]` with a numeric port (DNS rebinding guard).
- Only writes are owner fields and local SQLite mapping/backup, via same-origin POST with a per-session CSRF token (`SameSite=Strict`), or the explicit local CLI.
- Outbound calls are **GET-only** behind a strict host+path allowlist, with an abort timeout.
- Call logs contain method + sanitized URL only; no token values.
- No `git fetch/pull/commit/push`; local git reader uses read-only commands only.
- HTML is served `Cache-Control: no-store` with a `Content-Security-Policy` allowing only same-origin styles/forms and no framing.

## Tests and verification

```bash
npm test              # 80 tests, recorded responses + throwaway repos, no live APIs
npm run test:coverage # statements/lines 89.1%, functions 92.4%, branches 70.9%
npm run build         # tsc --noEmit
```

Tests use recorded API responses and throwaway git repos. No live API calls, no real project tokens.

Project layout:

```
src/
  server.ts          # Fastify app, host guard, CSRF/session, routes
  render.ts          # Server-rendered HTML
  cards.ts           # Evidence rules, attention/sort, parallel refresh
  db.ts              # SQLite schema, snapshots, owner fields, fixture seed
  config.ts          # Env/config (outside-repo .env), data dir
  cli.ts             # Project mapping + backup commands
  http-allowlist.ts  # GET-only allowlist, timeout, sanitized logging
  freshness.ts       # 30-minute staleness and incremental-refresh decision
  http-cache.ts      # in-process cache for immutable provider responses
  readers/           # git-local, github, vercel
public/styles.css
tests/               # 11 test files + recorded fixtures
docs/testing/        # TDD evidence report
```

## Known gaps / v1 honesty

- **No login**: acceptable only on loopback, single-user. Any local process can read the page. Add real auth before any non-loopback exposure.
- **Live API fields still need real verification** (`target=preview`, `meta.githubCommitSha`, compare counts). Unknown fallbacks are implemented.
- **Windows Credential Manager** is not implemented; `.env` outside the repo is supported.
- **Cross-machine**: projects on another PC show Local as Unknown. One machine first.
- **Branch coverage 70.9%** — statements/lines/functions exceed 85%; reader edge branches remain partly untested.
- **Step 3 is still yours**: real tokens, 5 real projects, hand-check, and a fresh-session review of the final commit.

## Out of scope (by design)

Newscaster, discussion board, MCP, hooks, agents, sync, autostart, any LLM, agent logins/scoped identities, file watcher/raw event buffer/purge cycle.
