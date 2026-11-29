import type { Known, LocalGitState, OwnerFields, ProjectCard, ProjectConfig, PushState, SourceName, VercelState } from './types.js';
import { getOwnerFields, getSnapshot, listProjects, saveSnapshot } from './db.js';
import { readLocalGit, readHeadSha } from './readers/git-local.js';
import { readGitHubPush } from './readers/github.js';
import { readVercelState } from './readers/vercel.js';
import { config } from './config.js';
import { isStale, shouldRefreshStored } from './freshness.js';

export interface RefreshOptions {
  githubToken?: string;
  vercelToken?: string;
  vercelTeamId?: string;
  fixtureMode?: boolean;
  /** Force a full read even when the snapshot is fresh and local HEAD is unchanged. */
  force?: boolean;
}

export function snapshotToKnown<T>(projectId: string, source: SourceName): Known<T> {
  const snap = getSnapshot(projectId, source);
  if (!snap) {
    return { status: 'unknown', reason: 'Not checked yet', checkedAt: new Date(0).toISOString() };
  }
  if (snap.status === 'unknown') {
    return { status: 'unknown', reason: snap.reason || 'Unknown', checkedAt: snap.checked_at };
  }
  try {
    return { status: 'ok', value: JSON.parse(snap.payload_json) as T, checkedAt: snap.checked_at };
  } catch {
    return { status: 'unknown', reason: 'Snapshot payload corrupted', checkedAt: snap.checked_at };
  }
}

/** Cheap check: is a stored local snapshot both fresh and at the current HEAD? */
export function projectNeedsRefresh(project: ProjectConfig, nowMs: number = Date.now()): boolean {
  const snap = getSnapshot(project.id, 'local');
  let storedHeadSha: string | null = null;
  if (snap && snap.status === 'ok') {
    try {
      storedHeadSha = (JSON.parse(snap.payload_json) as LocalGitState).headSha ?? null;
    } catch {
      storedHeadSha = null;
    }
  }
  return shouldRefreshStored({
    currentHeadSha: readHeadSha(project.localPath),
    storedHeadSha,
    checkedAt: snap?.checked_at,
    nowMs,
  });
}

export async function refreshProject(project: ProjectConfig, opts: RefreshOptions = {}): Promise<void> {
  const fixture = opts.fixtureMode ?? config.fixtureMode;
  if (!fixture && !opts.force && !projectNeedsRefresh(project)) return;
  if (fixture) {
    // In fixture mode, don't hit real sources; snapshots are seeded. But we do allow local git read if path exists.
    await refreshProjectFixture(project, opts);
    return;
  }

  // Local git
  const local = readLocalGit(project.localPath);
  if (local.ok) saveSnapshot(project.id, 'local', 'ok', local.value, null);
  else saveSnapshot(project.id, 'local', 'unknown', {}, local.reason);

  const localHead = local.ok ? local.value.headSha : null;

  // GitHub
  const gh = await readGitHubPush({
    owner: project.githubOwner,
    repo: project.githubRepo,
    branch: project.githubBranch,
    localHeadSha: localHead,
  }, { token: opts.githubToken ?? config.githubToken });
  if (gh.ok) saveSnapshot(project.id, 'github', 'ok', gh.value, null);
  else saveSnapshot(project.id, 'github', 'unknown', {}, gh.reason);

  const pushedSha = gh.ok ? remoteShaOf(gh.value) : null;

  // Vercel
  const vz = await readVercelState({
    projectId: project.vercelProjectId,
    teamId: project.vercelTeamId ?? opts.vercelTeamId ?? config.vercelTeamId,
    pushedCommitSha: pushedSha,
  }, { token: opts.vercelToken ?? config.vercelToken });
  if (vz.ok) saveSnapshot(project.id, 'vercel', 'ok', vz.value, null);
  else saveSnapshot(project.id, 'vercel', 'unknown', {}, vz.reason);
}

async function refreshProjectFixture(project: ProjectConfig, _opts: RefreshOptions): Promise<void> {
  // Fixture mode: try real local git if the folder exists (useful in sandbox/demo), otherwise keep seeded snapshot.
  if (project.localPath) {
    const local = readLocalGit(project.localPath);
    if (local.ok) {
      saveSnapshot(project.id, 'local', 'ok', local.value, null);
    }
    // if not ok, keep existing seeded snapshot - fixture mode should still show something useful
  }
  // GitHub/Vercel: keep seeded snapshots in fixture mode. No outbound calls.
}

export async function refreshAll(opts: RefreshOptions = {}): Promise<void> {
  const projects = listProjects();
  // Parallel across projects so a 5-card refresh stays well under the 5s budget.
  // better-sqlite3 writes synchronously, so result saving stays serialized by the event loop.
  await Promise.all(projects.map(async (p) => {
    try {
      await refreshProject(p, opts);
    } catch (e) {
      const reason = `Refresh failed: ${e instanceof Error ? e.message.slice(0, 200) : String(e)}`;
      for (const source of ['local', 'github', 'vercel'] as SourceName[]) {
        saveSnapshot(p.id, source, 'unknown', {}, reason);
      }
    }
  }));
}

export function buildCard(project: ProjectConfig): ProjectCard {
  const local = snapshotToKnown<LocalGitState>(project.id, 'local');
  const github = snapshotToKnown<PushState>(project.id, 'github');
  const vercel = snapshotToKnown<VercelState>(project.id, 'vercel');
  const owner = getOwnerFields(project.id);
  const { attention, reasons } = computeAttention(project, local, github, vercel, owner);
  return { project, local, github, vercel, owner, attention, attentionReasons: reasons };
}

export function buildAllCards(): ProjectCard[] {
  return listProjects().map(buildCard).sort(compareCards);
}

/** A card is stale when any of its sources was last checked too long ago. */
export function isCardStale(card: ProjectCard, nowMs: number = Date.now()): boolean {
  return [card.local, card.github, card.vercel].some(source => isStale(source.checkedAt, nowMs));
}

export function computeAttention(
  project: ProjectConfig,
  _local: Known<LocalGitState>,
  github: Known<PushState>,
  vercel: Known<VercelState>,
  owner: OwnerFields,
): { attention: ProjectCard['attention']; reasons: string[] } {
  if (project.parked) return { attention: 'parked', reasons: ['Parked'] };
  const reasons: string[] = [];
  if (owner.blocker.trim()) reasons.push('Blocker set');

  // "production behind pushed" => production exists but does not match pushed commit
  if (vercel.status === 'ok') {
    const v = vercel.value;
    if (v.production && v.productionMatchesPushed === false) {
      reasons.push('Production behind pushed');
    }
    if (v.production && v.production.state === 'ERROR') {
      reasons.push('Production deploy error');
    }
  }
  // also surface pushed-but-not-deployed when github says ahead/same and vercel production doesn't match
  if (github.status === 'ok' && vercel.status === 'ok') {
    const g = github.value;
    const v = vercel.value;
    if ((g.state === 'same' || g.state === 'ahead' || g.state === 'diverged') && v.production && v.productionMatchesPushed === false) {
      if (!reasons.includes('Production behind pushed')) reasons.push('Production behind pushed');
    }
  }

  if (reasons.length > 0) return { attention: 'needs-attention', reasons };
  return { attention: 'active', reasons: [] };
}

export function compareCards(a: ProjectCard, b: ProjectCard): number {
  const rank = (c: ProjectCard) => c.attention === 'needs-attention' ? 0 : c.attention === 'active' ? 1 : 2;
  const ra = rank(a), rb = rank(b);
  if (ra !== rb) return ra - rb;
  return a.project.name.localeCompare(b.project.name);
}

export function formatAge(iso: string | null | undefined): string {
  if (!iso) return 'never';
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t) || t === 0) return 'never';
  const diffMs = Date.now() - t;
  const s = Math.max(0, Math.floor(diffMs / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m ago`;
  const d = Math.floor(h / 24);
  return `${d}d ${h % 24}h ago`;
}

export function shortSha(sha: string | null | undefined): string {
  if (!sha) return '—';
  return sha.slice(0, 7);
}

/** PushState variants without a remote (no-remote/no-local-commit) carry no SHA. */
export function remoteShaOf(state: PushState): string | null {
  return 'remoteSha' in state ? state.remoteSha : null;
}
