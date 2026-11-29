import { allowedFetch, type FetchLike } from '../http-allowlist.js';
import { cachedJson } from '../http-cache.js';
import type { PushState } from '../types.js';

export interface GitHubReadOk { ok: true; value: PushState }
export interface GitHubReadErr { ok: false; reason: string }
export type GitHubRead = GitHubReadOk | GitHubReadErr;

export interface GitHubReaderOptions {
  token?: string;
  fetchImpl?: FetchLike;
}

export async function readGitHubPush(args: {
  owner: string | null;
  repo: string | null;
  branch: string;
  localHeadSha: string | null;
}, opts: GitHubReaderOptions = {}): Promise<GitHubRead> {
  const { owner, repo, branch, localHeadSha } = args;
  if (!owner || !repo) return { ok: false, reason: 'GitHub repo not linked' };
  if (!opts.token) return { ok: false, reason: 'GitHub token missing (set GITHUB_TOKEN or configure credential)' };
  if (!localHeadSha) return { ok: true, value: { state: 'no-local-commit', detail: 'No local HEAD commit to compare' } };

  const headers = {
    'Accept': 'application/vnd.github+json',
    'Authorization': `Bearer ${opts.token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'progress-board-v1',
  };

  try {
    const branchUrl = `https://api.github.com/repos/${enc(owner)}/${enc(repo)}/branches/${enc(branch)}`;
    const branchRes = await allowedFetch(branchUrl, { headers }, opts.fetchImpl);
    if (branchRes.status === 404) return { ok: false, reason: `GitHub branch not found: ${owner}/${repo}@${branch}` };
    if (branchRes.status === 401 || branchRes.status === 403) return { ok: false, reason: `GitHub auth/permission error (${branchRes.status})` };
    if (!branchRes.ok) return { ok: false, reason: `GitHub branch request failed (${branchRes.status})` };
    const branchJson: any = await branchRes.json();
    const remoteSha: string | null = branchJson?.commit?.sha ?? null;

    if (!remoteSha) return { ok: false, reason: 'GitHub branch response missing commit.sha' };
    if (remoteSha === localHeadSha) {
      return { ok: true, value: { state: 'same', ahead: 0, behind: 0, remoteSha } };
    }

    // Compare local...remote to get ahead/behind relative to local? 
    // We want: is local ahead/behind/diverged vs remote branch.
    // GitHub compare basehead: base...head -> ahead_by = commits in head not in base, behind_by = commits in base not in head.
    // Use localHeadSha...remoteSha: ahead_by = remote commits not in local (behind), behind_by = local commits not in remote (ahead).
    const compareUrl = `https://api.github.com/repos/${enc(owner)}/${enc(repo)}/compare/${enc(localHeadSha)}...${enc(remoteSha)}`;
    // compare(local...remote) is immutable for a fixed SHA pair, so cache it.
    let compareStatus = 0;
    const cmp: any = await cachedJson(`github:compare:${localHeadSha}:${remoteSha}`, async () => {
      const cmpRes = await allowedFetch(compareUrl, { headers }, opts.fetchImpl);
      compareStatus = cmpRes.status;
      if (!cmpRes.ok) return null;
      return await cmpRes.json();
    });
    if (cmp === null) {
      if (compareStatus === 404) {
        // The local SHA is not on GitHub: a committed-but-not-pushed commit.
        // Direction/counts cannot be verified with the compare API, so say so.
        return { ok: true, value: { state: 'ahead-unverified', remoteSha, detail: 'Local commit not found on GitHub; ahead/behind counts cannot be verified' } };
      }
      // Rate limit, permission or network failure is not evidence of any state.
      return { ok: false, reason: `GitHub compare failed (${compareStatus})` };
    }
    const remoteAhead = num(cmp?.ahead_by); // remote has commits local doesn't => local is behind
    const localAhead = num(cmp?.behind_by);  // local has commits remote doesn't => local is ahead
    if (remoteAhead < 0 || localAhead < 0) {
      return { ok: true, value: { state: 'unverified', remoteSha, detail: 'Compare response missing ahead/behind counts' } };
    }
    const status = String(cmp?.status || '');

    let state: PushState['state'];
    if (status === 'identical' || (localAhead === 0 && remoteAhead === 0)) state = 'same';
    else if (localAhead > 0 && remoteAhead > 0) state = 'diverged';
    else if (localAhead > 0) state = 'ahead';
    else if (remoteAhead > 0) state = 'behind';
    else state = 'diverged';

    return { ok: true, value: { state, ahead: localAhead, behind: remoteAhead, remoteSha } };
  } catch (e) {
    return { ok: false, reason: `GitHub read failed: ${errMsg(e)}` };
  }
}

function enc(s: string): string { return encodeURIComponent(s); }
function num(v: unknown): number { const n = Number(v); return Number.isFinite(n) ? n : -1; }
function errMsg(e: unknown): string { return e instanceof Error ? e.message.slice(0, 200) : String(e).slice(0, 200); }
