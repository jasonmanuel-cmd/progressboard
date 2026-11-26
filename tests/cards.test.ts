import { describe, it, expect } from 'vitest';
import { computeAttention, compareCards, formatAge } from '../src/cards.js';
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
