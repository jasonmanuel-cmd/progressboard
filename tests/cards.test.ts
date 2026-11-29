import { describe, it, expect } from 'vitest';
import { computeAttention, compareCards, formatAge, isCardStale, remoteShaOf, shortSha } from '../src/cards.js';
import type { Known, LocalGitState, OwnerFields, ProjectCard, ProjectConfig, PushState, VercelState } from '../src/types.js';

function project(overrides: Partial<ProjectConfig> = {}): ProjectConfig {
  return {
    id: 'p1', name: 'P1', localPath: '/tmp/p1', githubOwner: 'o', githubRepo: 'r', githubBranch: 'main',
    vercelProjectId: 'prj', vercelTeamId: 'team', parked: false, ...overrides,
  };
}
function owner(overrides: Partial<OwnerFields> = {}): OwnerFields {
  return { blocker: '', nextAction: '', proofNeeded: '', updatedAt: null, ...overrides };
}
function ok<T>(value: T): Known<T> { return { status: 'ok', value, checkedAt: new Date().toISOString() }; }
function unk<T>(reason: string): Known<T> { return { status: 'unknown', reason, checkedAt: new Date().toISOString() }; }

const localOk = ok<LocalGitState>({ path: '/p', clean: true, changedFiles: 0, branch: 'main', headSha: 'aaa', headShortSha: 'aaa', headMessage: 'm', headTime: null, originUrl: null, originOwnerRepo: 'o/r' });
const ghSame = ok<PushState>({ state: 'same', ahead: 0, behind: 0, remoteSha: 'aaa' });
const vercelMatch = ok<VercelState>({ preview: null, production: { id: 'd', url: 'u', state: 'READY', commitSha: 'aaa', commitMessage: 'm', createdAt: null }, productionMatchesPushed: true });

describe('evidence rules / attention', () => {
  it('marks needs-attention when blocker set', () => {
    const r = computeAttention(project(), localOk, ghSame, vercelMatch, owner({ blocker: 'broken' }));
    expect(r.attention).toBe('needs-attention');
    expect(r.reasons).toContain('Blocker set');
  });

  it('marks needs-attention when production behind pushed', () => {
    const vercelBehind = ok<VercelState>({ preview: null, production: { id: 'd', url: 'u', state: 'READY', commitSha: 'old', commitMessage: 'm', createdAt: null }, productionMatchesPushed: false });
    const r = computeAttention(project(), localOk, ghSame, vercelBehind, owner());
    expect(r.attention).toBe('needs-attention');
    expect(r.reasons).toContain('Production behind pushed');
  });

  it('marks parked projects as parked', () => {
    const r = computeAttention(project({ parked: true }), localOk, ghSame, vercelMatch, owner());
    expect(r.attention).toBe('parked');
  });

  it('treats unknown sources as not a reason to guess; active when no blocker/mismatch', () => {
    const r = computeAttention(project(), unk('nope'), unk('nope'), unk('nope'), owner());
    expect(r.attention).toBe('active'); // unknown != needs-attention by itself per spec sort rule
  });

  it('flags a production deploy error and does not double-report a mismatch', () => {
    const ghAhead = ok<PushState>({ state: 'ahead', ahead: 1, behind: 0, remoteSha: 'aaa' });
    const vercelBad = ok<VercelState>({
      preview: null,
      production: { id: 'd', url: 'u', state: 'ERROR', commitSha: 'old', commitMessage: 'm', createdAt: null },
      productionMatchesPushed: false,
    });
    const r = computeAttention(project(), localOk, ghAhead, vercelBad, owner());
    expect(r.attention).toBe('needs-attention');
    expect(r.reasons.filter(x => x === 'Production behind pushed')).toHaveLength(1);
    expect(r.reasons).toContain('Production deploy error');
  });

  it('does not claim "Production behind pushed" when the pushed SHA is unknown', () => {
    const vercelUnknownMatch = ok<VercelState>({
      preview: null,
      production: { id: 'd', url: 'u', state: 'READY', commitSha: 'abc', commitMessage: 'm', createdAt: null },
      productionMatchesPushed: null,
    });
    const r = computeAttention(project(), localOk, unk<PushState>('GitHub token missing'), vercelUnknownMatch, owner());
    expect(r.attention).toBe('active');
    expect(r.reasons).not.toContain('Production behind pushed');
  });
});

describe('card sorting', () => {
  it('sorts needs-attention, then active, then parked; name within', () => {
    const mk = (name: string, attention: ProjectCard['attention']): ProjectCard => ({
      project: project({ id: name, name }), local: localOk, github: ghSame, vercel: vercelMatch, owner: owner(),
      attention, attentionReasons: [],
    });
    const cards = [mk('Zulu', 'parked'), mk('Beta', 'active'), mk('Alpha', 'needs-attention'), mk('Alpha2', 'active')];
    cards.sort(compareCards);
    expect(cards.map(c => `${c.attention}:${c.project.name}`)).toEqual([
      'needs-attention:Alpha', 'active:Alpha2', 'active:Beta', 'parked:Zulu'
    ]);
  });
});

describe('formatAge', () => {
  it('renders never for missing/epoch', () => {
    expect(formatAge(null)).toBe('never');
    expect(formatAge(new Date(0).toISOString())).toBe('never');
  });
});

describe('sha helpers', () => {
  it('returns null when a PushState has no remote SHA', () => {
    expect(remoteShaOf({ state: 'no-remote', detail: 'n/a' })).toBeNull();
    expect(remoteShaOf({ state: 'ahead', ahead: 1, behind: 0, remoteSha: 'abcdef123' })).toBe('abcdef123');
  });

  it('renders a placeholder for missing SHAs', () => {
    expect(shortSha(null)).toBe('—');
    expect(shortSha('abcdef123456')).toBe('abcdef1');
  });
});


describe('stale evidence', () => {
  const NOW = Date.parse('2026-11-28T12:00:00.000Z');
  const fresh = new Date(NOW - 5 * 60_000).toISOString();
  const old = new Date(NOW - 3 * 60 * 60_000).toISOString();

  function cardWith(times: { local?: string; github?: string; vercel?: string }): any {
    const mk = (checkedAt: string): any => ({ status: 'ok', value: {}, checkedAt });
    return {
      project: project(),
      local: mk(times.local ?? fresh),
      github: mk(times.github ?? fresh),
      vercel: mk(times.vercel ?? fresh),
      owner: owner(),
      attention: 'active',
      attentionReasons: [],
    };
  }

  it('is not stale when every source was checked recently', () => {
    expect(isCardStale(cardWith({}), NOW)).toBe(false);
  });

  it('is stale when the newest source check is old', () => {
    expect(isCardStale(cardWith({ local: old, github: old, vercel: old }), NOW)).toBe(true);
  });

  it('is stale when any one source is old', () => {
    expect(isCardStale(cardWith({ local: fresh, github: old, vercel: fresh }), NOW)).toBe(true);
  });
});
