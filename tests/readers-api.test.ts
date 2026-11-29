import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readGitHubPush } from '../src/readers/github.js';
import { readVercelState, normalizeDeploy } from '../src/readers/vercel.js';
import { clearOutboundLog, getOutboundLog } from '../src/http-allowlist.js';
import { clearHttpCache } from '../src/http-cache.js';

beforeEach(() => clearHttpCache());

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fx = (name: string) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8'));

function fakeFetch(map: Record<string, any>) {
  return async (url: string) => {
    const u = new URL(url);
    const key = u.origin + u.pathname;
    const body = map[key] ?? map[url];
    if (!body) return new Response('not found', { status: 404 });
    const status = body.__status || 200;
    const payload = { ...body }; delete payload.__status;
    return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
  };
}

describe('GitHub reader', () => {
  beforeEach(() => clearOutboundLog());

  it('reports same when SHAs match', async () => {
    const branch = fx('github-branch.json');
    const res = await readGitHubPush({
      owner: 'jay-builds', repo: 'coaihq', branch: 'main',
      localHeadSha: branch.commit.sha,
    }, { token: 'tok', fetchImpl: fakeFetch({ 'https://api.github.com/repos/jay-builds/coaihq/branches/main': branch }) });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.state).toBe('same');
  });

  it('reports ahead when local has commits remote does not', async () => {
    const branch = fx('github-branch.json');
    const compare = fx('github-compare-ahead.json'); // ahead_by=0 (remote ahead), behind_by=2 (local ahead)
    const res = await readGitHubPush({
      owner: 'jay-builds', repo: 'coaihq', branch: 'main',
      localHeadSha: 'localsha',
    }, { token: 'tok', fetchImpl: fakeFetch({
      'https://api.github.com/repos/jay-builds/coaihq/branches/main': branch,
      [`https://api.github.com/repos/jay-builds/coaihq/compare/localsha...${branch.commit.sha}`]: compare,
    }) });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.state).toBe('ahead');
      expect('ahead' in res.value ? res.value.ahead : -1).toBe(2);
      expect('behind' in res.value ? res.value.behind : -1).toBe(0);
    }
  });

  it('reports ahead-unverified when the local commit is not on GitHub (compare 404)', async () => {
    // A committed-but-not-pushed SHA does not exist on the server, so GitHub's
    // compare endpoint returns 404. The board must not guess "diverged".
    const branch = fx('github-branch.json');
    const res = await readGitHubPush({
      owner: 'jay-builds', repo: 'coaihq', branch: 'main',
      localHeadSha: 'unpushed-local-sha',
    }, { token: 'tok', fetchImpl: fakeFetch({
      'https://api.github.com/repos/jay-builds/coaihq/branches/main': branch,
    }) });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.state).toBe('ahead-unverified');
      expect('detail' in res.value ? res.value.detail : '').toMatch(/not found|unverified/i);
    }
  });

  it('returns Unknown when compare fails for a reason other than 404', async () => {
    const branch = fx('github-branch.json');
    const res = await readGitHubPush({
      owner: 'jay-builds', repo: 'coaihq', branch: 'main',
      localHeadSha: 'localsha',
    }, { token: 'tok', fetchImpl: async (url: string) => {
      const u = new URL(url);
      if (u.pathname.endsWith('/branches/main')) return new Response(JSON.stringify(branch), { status: 200 });
      return new Response('rate limited', { status: 403 });
    } });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toMatch(/compare/i);
  });

  it('reports behind when the remote branch has commits local does not', async () => {
    const branch = fx('github-branch.json');
    const cmp = { status: 'ahead', ahead_by: 2, behind_by: 0, total_commits: 2 };
    const res = await readGitHubPush({
      owner: 'jay-builds', repo: 'coaihq', branch: 'main', localHeadSha: 'localsha',
    }, { token: 'tok', fetchImpl: fakeFetch({
      'https://api.github.com/repos/jay-builds/coaihq/branches/main': branch,
      [`https://api.github.com/repos/jay-builds/coaihq/compare/localsha...${branch.commit.sha}`]: cmp,
    }) });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.state).toBe('behind');
  });

  it('reports unverified when compare omits the counts', async () => {
    const branch = fx('github-branch.json');
    const cmp = { status: 'diverged' };
    const res = await readGitHubPush({
      owner: 'jay-builds', repo: 'coaihq', branch: 'main', localHeadSha: 'localsha',
    }, { token: 'tok', fetchImpl: fakeFetch({
      'https://api.github.com/repos/jay-builds/coaihq/branches/main': branch,
      [`https://api.github.com/repos/jay-builds/coaihq/compare/localsha...${branch.commit.sha}`]: cmp,
    }) });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.state).toBe('unverified');
  });

  it('does not call GitHub when there is no local commit', async () => {
    let calls = 0;
    const res = await readGitHubPush({
      owner: 'o', repo: 'r', branch: 'main', localHeadSha: null,
    }, { token: 'tok', fetchImpl: async () => { calls++; return new Response('{}', { status: 200 }); } });
    expect(res.ok).toBe(true);
    expect(calls).toBe(0);
    if (res.ok) expect(res.value.state).toBe('no-local-commit');
  });

  it('returns unknown when token missing or repo unlinked', async () => {
    const noToken = await readGitHubPush({ owner: 'o', repo: 'r', branch: 'main', localHeadSha: 'abc' }, { token: '' });
    expect(noToken.ok).toBe(false);
    const noRepo = await readGitHubPush({ owner: null, repo: null, branch: 'main', localHeadSha: 'abc' }, { token: 'tok' });
    expect(noRepo.ok).toBe(false);
  });
});

describe('Vercel reader', () => {
  beforeEach(() => clearOutboundLog());

  it('normalizes deploy detail and computes production match', async () => {
    const detail = fx('vercel-deployment-detail.json');
    const list = fx('vercel-deployments-production.json');
    const fetchImpl = fakeFetch({
      'https://api.vercel.com/v7/deployments': list,
      'https://api.vercel.com/v13/deployments/dpl_prod_123': detail,
    });
    // Our fakeFetch ignores query string by pathname key; adapt by using full URL map
    const fetchByUrl = async (url: string) => {
      const u = new URL(url);
      if (u.pathname === '/v7/deployments') return new Response(JSON.stringify(list), { status: 200 });
      if (u.pathname === '/v13/deployments/dpl_prod_123') return new Response(JSON.stringify(detail), { status: 200 });
      return new Response('nf', { status: 404 });
    };

    const res = await readVercelState({ projectId: 'prj_coaihq', teamId: 'team_jay', pushedCommitSha: detail.meta.githubCommitSha }, { token: 'tok', fetchImpl: fetchByUrl });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.production?.state).toBe('READY');
      expect(res.value.production?.commitSha).toBe(detail.meta.githubCommitSha);
      expect(res.value.productionMatchesPushed).toBe(true);
    }
    const log = getOutboundLog();
    expect(log.every(l => l.method === 'GET')).toBe(true);
  });

  it('reports production behind when SHAs differ', async () => {
    const detail = fx('vercel-deployment-detail.json');
    const fetchByUrl = async (url: string) => {
      const u = new URL(url);
      if (u.pathname === '/v7/deployments') return new Response(JSON.stringify(fx('vercel-deployments-production.json')), { status: 200 });
      if (u.pathname === '/v13/deployments/dpl_prod_123') return new Response(JSON.stringify(detail), { status: 200 });
      return new Response('nf', { status: 404 });
    };
    const res = await readVercelState({ projectId: 'prj', teamId: null, pushedCommitSha: 'differentsha' }, { token: 'tok', fetchImpl: fetchByUrl });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.productionMatchesPushed).toBe(false);
  });

  it('returns Unknown when the project or token is missing', async () => {
    const noProject = await readVercelState({ projectId: null, teamId: null, pushedCommitSha: 'abc' }, { token: 'tok' });
    expect(noProject.ok).toBe(false);
    const noToken = await readVercelState({ projectId: 'prj', teamId: null, pushedCommitSha: 'abc' }, { token: '' });
    expect(noToken.ok).toBe(false);
  });

  it('renders no deployment when the list is empty', async () => {
    const res = await readVercelState({ projectId: 'prj', teamId: null, pushedCommitSha: 'abc' }, {
      token: 'tok',
      fetchImpl: async () => new Response(JSON.stringify({ deployments: [] }), { status: 200 }),
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.preview).toBeNull();
      expect(res.value.production).toBeNull();
    }
  });

  it('normalizes a deploy that only has gitSource metadata', () => {
    const d = normalizeDeploy({ id: 'x', readyState: 'BUILDING', gitSource: { sha: 'deadbeef', message: 'm' }, created: 1764057600000 });
    expect(d.commitSha).toBe('deadbeef');
    expect(d.state).toBe('BUILDING');
  });

  it('leaves production match Unknown when the pushed commit is unknown', async () => {
    // No pushed SHA (GitHub failed/unlinked) must never be read as "behind pushed".
    const detail = fx('vercel-deployment-detail.json');
    const fetchByUrl = async (url: string) => {
      const u = new URL(url);
      if (u.pathname === '/v7/deployments') return new Response(JSON.stringify(fx('vercel-deployments-production.json')), { status: 200 });
      if (u.pathname === '/v13/deployments/dpl_prod_123') return new Response(JSON.stringify(detail), { status: 200 });
      return new Response('nf', { status: 404 });
    };
    const res = await readVercelState({ projectId: 'prj', teamId: null, pushedCommitSha: null }, { token: 'tok', fetchImpl: fetchByUrl });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.productionMatchesPushed).toBeNull();
  });

  it('normalizeDeploy pulls commit from meta.githubCommitSha', () => {
    const d = normalizeDeploy({ id: 'x', readyState: 'READY', meta: { githubCommitSha: 'abc1234', githubCommitMessage: 'msg' }, createdAt: 1764057600000 });
    expect(d.commitSha).toBe('abc1234');
    expect(d.state).toBe('READY');
  });
});

describe('immutable response caching', () => {
  it('reuses a cached GitHub compare response for the same SHA pair', async () => {
    const branch = fx('github-branch.json');
    const compare = fx('github-compare-ahead.json');
    let compareCalls = 0;
    let branchCalls = 0;
    const fetchImpl = async (url: string) => {
      const u = new URL(url);
      if (u.pathname.endsWith('/branches/main')) {
        branchCalls++;
        return new Response(JSON.stringify(branch), { status: 200 });
      }
      if (u.pathname.includes('/compare/')) {
        compareCalls++;
        return new Response(JSON.stringify(compare), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    };
    const args = { owner: 'jay-builds', repo: 'coaihq', branch: 'main', localHeadSha: 'localsha' };
    const first = await readGitHubPush(args, { token: 'tok', fetchImpl });
    const second = await readGitHubPush(args, { token: 'tok', fetchImpl });
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(compareCalls).toBe(1);
    expect(branchCalls).toBe(2);
  });

  it('reuses a cached Vercel deployment detail by deployment id', async () => {
    const list = fx('vercel-deployments-production.json');
    const detail = fx('vercel-deployment-detail.json');
    let listCalls = 0;
    let detailCalls = 0;
    const fetchImpl = async (url: string) => {
      const u = new URL(url);
      if (u.pathname === '/v7/deployments') {
        listCalls++;
        return new Response(JSON.stringify(list), { status: 200 });
      }
      if (u.pathname === '/v13/deployments/dpl_prod_123') {
        detailCalls++;
        return new Response(JSON.stringify(detail), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    };
    const args = { projectId: 'prj', teamId: null, pushedCommitSha: detail.meta.githubCommitSha };
    const first = await readVercelState(args, { token: 'tok', fetchImpl });
    const second = await readVercelState(args, { token: 'tok', fetchImpl });
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(detailCalls).toBe(1);
    expect(listCalls).toBe(4);
  });
});
