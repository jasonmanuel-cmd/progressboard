# Progress Board v1

A single-user, read-only, local Windows-first app that shows **one card per project** answering: *where does this project actually stand, and what proves it?*

Built to the Progress Board v1 scope: facts from local Git, GitHub, and Vercel; three owner-typed fields; evidence rules enforced in code; no background polling, no file watcher, no LLM, no newscaster, no discussion board, no MCP/hooks, no sync, no autostart.

## What it shows per card

| Field | Source | Notes |
|---|---|---|
| Working copy | Local folder Jay approves | Read-only git commands |
| Local | `git status --porcelain=v2 --branch` | Clean, or dirty with changed-file count |
| Last commit | `git log -1` | Short SHA, message, time |
| Pushed | GitHub branch head + compare | Same / ahead / behind / diverged |
| Preview | Vercel deployments (target=preview) | State + commit; **preview is never production** |
| Production | Vercel deployments (target=production) | State + commit + whether it matches pushed commit |
| Blocker / Next action / Proof needed | Owner-typed | Saved to local SQLite |
| Last checked | Per source snapshot | Age shown on every reading |

## Evidence rules (enforced in code)

- Changed files = **local only**. They prove nothing shipped.
- A commit = **committed, not pushed**.
- A matching GitHub branch = **pushed, not deployed**.
- A ready preview = **a preview, never production**.
- Production counts only when the production deploy's commit matches the pushed commit.
- A failed/missing/unlinked source shows **Unknown** with the reason. Never a guess. Old reads show their age.

Cards sort by **Needs attention** (blocker set, or production behind pushed / production error), then **Active**, then **Parked**.

## Stack

- Node 24 LTS target (runs on Node 20+; developed/tested here on Node 20)
- TypeScript + Fastify
- SQLite via `better-sqlite3` in data dir (`%LOCALAPPDATA%\ProgressBoard` on Windows, `./data` by default elsewhere)
- Server-rendered HTML + one static CSS file + Refresh button
- Vitest with recorded API responses and throwaway git repos

## Security / safety guards

- Binds `127.0.0.1` only by default.
- Rejects any request whose `Host` header is not `127.0.0.1` or `localhost` (DNS rebinding guard).
- The only write is saving the three owner-typed fields to local SQLite, via same-origin POST with a per-session CSRF token.
- Outbound calls are **GET-only** and enforced by an allowlist:
  - `GET https://api.github.com/repos/{owner}/{repo}/branches/{branch}`
  - `GET https://api.github.com/repos/{owner}/{repo}/compare/{basehead}`
  - `GET https://api.vercel.com/v7/deployments?...`
  - `GET https://api.vercel.com/v13/deployments/{idOrUrl}?...`
- Every outbound call logs method + sanitized URL; tokens are never logged, never sent to browser, never committed.
- No `git fetch/pull/commit/push`; local git reader uses read-only commands only.

## Quick start (fixture mode)

Fixture mode seeds 5 demo projects and uses recorded/seeded snapshots. No live GitHub/Vercel calls.

```bash
npm install
cp .env.example .env   # PB_FIXTURE_MODE=1 by default in example
npm test
npm run dev
# open http://127.0.0.1:4317
```

## Live mode (real read-only checks)

1. Create tokens:
   - **GitHub**: fine-grained token, only the repos you want, **Contents: read**.
   - **Vercel**: token scoped to the team, with expiry. The app enforces read-only by allowlisting only the two GET endpoints.
2. Put tokens in `.env` outside the repo or environment variables. Never commit them.
3. Set `PB_FIXTURE_MODE=0`, configure `GITHUB_TOKEN`, `VERCEL_TOKEN`, `VERCEL_TEAM_ID`.
4. Map real projects (currently via seed/config in DB; a small CLI/UI mapping editor is a natural next step).
5. Run `npm run dev`, open `http://127.0.0.1:4317`, press **Refresh all**.

## Tests

```bash
npm test
```

Tests use recorded API responses and throwaway git repos. No live API calls, no real project tokens.

## Project layout

```
src/
  server.ts          # Fastify app, host guard, CSRF/session, routes
  render.ts          # Server-rendered HTML
  cards.ts           # Evidence rules, attention/sort, refresh orchestration
  db.ts              # SQLite schema, snapshots, owner fields, fixture seed
  config.ts          # Env/config, data dir
  http-allowlist.ts  # GET-only outbound allowlist + sanitized logging
  readers/
    git-local.ts     # read-only local git status/log/remote
    github.ts        # branch head + compare
    vercel.ts        # latest preview/production deployments + commit
public/
  styles.css
tests/
  fixtures/          # recorded API responses
  *.test.ts
```

## Known gaps / v1 honesty

- **Node version**: spec targets Node 24 LTS; this sandbox ran Node 20. Code is compatible, but pin Node 24 on Windows for real use.
- **No login**: acceptable only on loopback single-user. Any local process can read the page. If it ever leaves loopback, add real auth first.
- **Project mapping UI**: v1 seeds fixture projects; live mapping can be added as a simple owner-only form/CLI.
- **Vercel commit field**: detail endpoint is queried for `meta.githubCommitSha`; if missing, card shows Unknown/match-unknown rather than guessing.
- **Windows Credential Manager**: not implemented in this sandbox build; `.env` outside repo is supported. Windows credential integration is a straightforward follow-up.
- **No background polling / watcher / autostart**: deliberate v1 cuts.
- **Cross-machine**: projects on another PC show Local as Unknown. One machine first.

## Out of scope (by design)

Newscaster, discussion board, MCP, hooks, agents, sync, autostart, any LLM, agent logins/scoped identities, file watcher/raw event buffer/purge cycle. Build these only after v1 earns trust on real projects.
