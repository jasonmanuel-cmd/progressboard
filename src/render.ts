import type { ProjectCard, Known, LocalGitState, PushState, VercelState } from './types.js';
import { formatAge, isCardStale, remoteShaOf, shortSha } from './cards.js';

function esc(s: string | null | undefined): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function badge(text: string, kind: 'ok' | 'warn' | 'bad' | 'muted' | 'info'): string {
  return `<span class="badge badge-${kind}">${esc(text)}</span>`;
}

function sourceAge(checkedAt: string | null | undefined): string {
  return `<span class="age" title="${esc(checkedAt || '')}">checked ${esc(formatAge(checkedAt))}</span>`;
}

function renderLocal(local: Known<LocalGitState>): string {
  if (local.status === 'unknown') {
    return `
      <div class="field">
        <div class="field-label">Local</div>
        <div class="field-value">${badge('Unknown', 'muted')} <span class="reason">${esc(local.reason)}</span></div>
        <div class="field-meta">${sourceAge(local.checkedAt)}</div>
      </div>`;
  }
  const v = local.value;
  const localBadge = v.clean ? badge('Clean', 'ok') : badge(`Dirty · ${v.changedFiles} changed file${v.changedFiles === 1 ? '' : 's'}`, 'warn');
  return `
    <div class="field">
      <div class="field-label">Working copy</div>
      <div class="field-value path" title="${esc(v.path)}">${esc(v.path)}</div>
      <div class="field-meta">${sourceAge(local.checkedAt)}</div>
    </div>
    <div class="field">
      <div class="field-label">Local</div>
      <div class="field-value">${localBadge}${v.branch ? ` <span class="muted">on ${esc(v.branch)}</span>` : ''}</div>
    </div>
    <div class="field">
      <div class="field-label">Last commit</div>
      <div class="field-value">${v.headShortSha ? `<code>${esc(v.headShortSha)}</code> ${esc(v.headMessage || '')}` : badge('No commits', 'muted')}</div>
      <div class="field-meta">${v.headTime ? esc(v.headTime) : ''}</div>
    </div>`;
}

function renderGithub(github: Known<PushState>, local: Known<LocalGitState>): string {
  if (github.status === 'unknown') {
    return `
      <div class="field">
        <div class="field-label">Pushed</div>
        <div class="field-value">${badge('Unknown', 'muted')} <span class="reason">${esc(github.reason)}</span></div>
        <div class="field-meta">${sourceAge(github.checkedAt)}</div>
      </div>`;
  }
  const v = github.value;
  let b: string;
  let detail = '';
  if (v.state === 'same') { b = badge('Same as GitHub', 'ok'); detail = 'Local HEAD matches remote branch'; }
  else if (v.state === 'ahead') { b = badge(`Ahead by ${v.ahead}`, 'warn'); detail = `Local has ${v.ahead} commit(s) not on GitHub; behind ${v.behind}. Committed, not pushed.`; }
  else if (v.state === 'behind') { b = badge(`Behind by ${v.behind}`, 'warn'); detail = `GitHub has ${v.behind} commit(s) not local; ahead ${v.ahead}.`; }
  else if (v.state === 'diverged') { b = badge('Diverged', 'bad'); detail = `Ahead ${v.ahead}, behind ${v.behind}.`; }
  else if (v.state === 'ahead-unverified') { b = badge('Ahead · unverified', 'warn'); detail = v.detail; }
  else if (v.state === 'unverified') { b = badge('Unverified', 'muted'); detail = v.detail; }
  else if (v.state === 'no-local-commit') { b = badge('No local commit', 'muted'); detail = v.detail; }
  else { b = badge('No remote', 'muted'); detail = v.detail; }

  const origin = local.status === 'ok' && local.value.originOwnerRepo ? `<span class="muted">${esc(local.value.originOwnerRepo)}</span>` : '';
  return `
    <div class="field">
      <div class="field-label">Pushed</div>
      <div class="field-value">${b} ${origin}</div>
      <div class="field-meta">${esc(detail)} · remote ${esc(shortSha(remoteShaOf(v)))} · ${sourceAge(github.checkedAt)}</div>
    </div>`;
}

function renderVercel(vercel: Known<VercelState>): string {
  if (vercel.status === 'unknown') {
    return `
      <div class="field">
        <div class="field-label">Preview / Production</div>
        <div class="field-value">${badge('Unknown', 'muted')} <span class="reason">${esc(vercel.reason)}</span></div>
        <div class="field-meta">${sourceAge(vercel.checkedAt)}</div>
      </div>`;
  }
  const v = vercel.value;
  const preview = renderDeploy('Preview', v.preview, null);
  const prodMatch = v.production ? v.productionMatchesPushed : null;
  const production = renderDeploy('Production', v.production, prodMatch);
  return `
    ${preview}
    ${production}
    <div class="field-meta vercel-age">${sourceAge(vercel.checkedAt)}</div>`;
}

function renderDeploy(label: string, d: VercelState['preview'], matchesPushed: boolean | null): string {
  if (!d) {
    return `
      <div class="field">
        <div class="field-label">${esc(label)}</div>
        <div class="field-value">${badge('No deployment', 'muted')}</div>
      </div>`;
  }
  const stateKind = d.state === 'READY' ? 'ok' : d.state === 'ERROR' ? 'bad' : 'warn';
  let matchBadge = '';
  if (label === 'Production') {
    if (matchesPushed === true) matchBadge = ' ' + badge('Matches pushed', 'ok');
    else if (matchesPushed === false) matchBadge = ' ' + badge('Behind pushed', 'bad');
    else matchBadge = ' ' + badge('Match unknown', 'muted');
  }
  const previewNote = label === 'Preview' ? ' <span class="muted">Preview is never production.</span>' : '';
  return `
    <div class="field">
      <div class="field-label">${esc(label)}</div>
      <div class="field-value">${badge(d.state, stateKind)}${matchBadge}${previewNote}</div>
      <div class="field-meta"><code>${esc(shortSha(d.commitSha))}</code> ${esc(d.commitMessage || '')}${d.url ? ` · <span class="muted">${esc(d.url)}</span>` : ''}</div>
    </div>`;
}

function renderOwnerFields(card: ProjectCard, csrfToken: string): string {
  const o = card.owner;
  return `
    <form class="owner-form" method="post" action="/projects/${esc(card.project.id)}/owner">
      <input type="hidden" name="_csrf" value="${esc(csrfToken)}" />
      <label class="owner-label">Blocker
        <textarea name="blocker" rows="2" placeholder="What's blocking this?">${esc(o.blocker)}</textarea>
      </label>
      <label class="owner-label">Next action
        <textarea name="next_action" rows="2" placeholder="What is the next action?">${esc(o.nextAction)}</textarea>
      </label>
      <label class="owner-label">Proof needed
        <textarea name="proof_needed" rows="2" placeholder="What would show it worked?">${esc(o.proofNeeded)}</textarea>
      </label>
      <div class="owner-form-footer">
        <button type="submit" class="btn btn-small">Save fields</button>
        <span class="muted">${o.updatedAt ? `saved ${esc(formatAge(o.updatedAt))}` : 'not saved yet'}</span>
      </div>
    </form>`;
}

function renderCard(card: ProjectCard, csrfToken: string): string {
  const attClass = card.attention === 'needs-attention' ? 'card-attention' : card.attention === 'parked' ? 'card-parked' : 'card-active';
  const attBadge = card.attention === 'needs-attention' ? badge('Needs attention', 'bad')
    : card.attention === 'parked' ? badge('Parked', 'muted')
    : badge('Active', 'info');
  const staleBadge = isCardStale(card) ? badge('Stale', 'warn') : '';
  const reasons = card.attentionReasons.length ? `<div class="attention-reasons">${card.attentionReasons.map(r => `<span class="reason-chip">${esc(r)}</span>`).join('')}</div>` : '';
  return `
  <article class="card ${attClass}">
    <header class="card-header">
      <div>
        <div class="card-kicker">Project</div>
        <h2 class="card-title">${esc(card.project.name)}</h2>
        <div class="card-sub">${esc([card.project.githubOwner, card.project.githubRepo].filter(Boolean).join('/') || 'No GitHub repo linked')}${card.project.vercelProjectId ? ` · vercel:${esc(card.project.vercelProjectId)}` : ' · not on Vercel'}</div>
      </div>
      <div class="card-status">
        ${attBadge}${staleBadge}
        <form method="post" action="/projects/${esc(card.project.id)}/refresh" class="refresh-form">
          <input type="hidden" name="_csrf" value="${esc(csrfToken)}" />
          <button type="submit" class="btn btn-small">Refresh</button>
        </form>
      </div>
    </header>
    ${reasons}
    <div class="card-grid">
      <section class="card-section">
        <h3 class="section-title">Evidence</h3>
        ${renderLocal(card.local)}
        ${renderGithub(card.github, card.local)}
        ${renderVercel(card.vercel)}
      </section>
      <section class="card-section">
        <h3 class="section-title">Owner</h3>
        ${renderOwnerFields(card, csrfToken)}
      </section>
    </div>
  </article>`;
}

export function renderPage(cards: ProjectCard[], csrfToken: string, opts: { fixtureMode: boolean; refreshedAt?: string; notice?: string } ): string {
  const counts = {
    attention: cards.filter(c => c.attention === 'needs-attention').length,
    active: cards.filter(c => c.attention === 'active').length,
    parked: cards.filter(c => c.attention === 'parked').length,
    stale: cards.filter(c => isCardStale(c)).length,
  };
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Progress Board v1</title>
  <link rel="stylesheet" href="/styles.css" />
</head>
<body>
  <div class="bg"></div>
  <main class="shell">
    <header class="topbar">
      <div>
        <div class="eyebrow">Progress Board v1 · Local / Read-only sources</div>
        <h1>Where does each project actually stand?</h1>
        <p class="lede">One card per project. Facts from local git, GitHub, and Vercel. Owner fields are yours. Unknown means unknown.</p>
      </div>
      <div class="topbar-actions">
        <div class="mode-pill">${opts.fixtureMode ? badge('Fixture mode', 'warn') + ' <span class="muted">no live outbound calls</span>' : badge('Live mode', 'ok') + ' <span class="muted">GET-only allowlist</span>'}</div>
        <form method="post" action="/refresh" class="refresh-form">
          <input type="hidden" name="_csrf" value="${esc(csrfToken)}" />
          <button type="submit" class="btn">Refresh all</button>
        </form>
      </div>
    </header>

    <section class="summary">
      <div class="summary-card"><div class="summary-num">${cards.length}</div><div class="summary-label">Projects</div></div>
      <div class="summary-card summary-bad"><div class="summary-num">${counts.attention}</div><div class="summary-label">Needs attention</div></div>
      <div class="summary-card summary-info"><div class="summary-num">${counts.active}</div><div class="summary-label">Active</div></div>
      <div class="summary-card summary-muted"><div class="summary-num">${counts.parked}</div><div class="summary-label">Parked</div></div>
      <div class="summary-card summary-warn"><div class="summary-num">${counts.stale}</div><div class="summary-label">Stale evidence</div></div>
      <div class="summary-card summary-wide"><div class="summary-label">Last refresh</div><div class="summary-value">${esc(opts.refreshedAt ? formatAge(opts.refreshedAt) : 'never')} <span class="muted">${esc(opts.refreshedAt || '')}</span></div></div>
    </section>

    ${opts.notice ? `<div class="notice">${esc(opts.notice)}</div>` : ''}

    <section class="cards">
      ${cards.map(c => renderCard(c, csrfToken)).join('\n')}
    </section>

    <footer class="footer">
      <div><strong>Evidence rules:</strong> changed files = local only · commit = not pushed · pushed = not deployed · ready preview is never production · production counts only when its commit matches the pushed commit · failed/missing/unlinked source = Unknown.</div>
      <div class="muted">Bound to 127.0.0.1 · no background polling · no file watcher · no LLM · tokens never sent to browser.</div>
    </footer>
  </main>
</body>
</html>`;
}
