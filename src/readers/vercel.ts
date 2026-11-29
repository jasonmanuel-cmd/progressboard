import { allowedFetch, type FetchLike } from '../http-allowlist.js';
import { cachedJson } from '../http-cache.js';
import type { DeployState, VercelState } from '../types.js';

export interface VercelReadOk { ok: true; value: VercelState }
export interface VercelReadErr { ok: false; reason: string }
export type VercelRead = VercelReadOk | VercelReadErr;

export interface VercelReaderOptions {
  token?: string;
  fetchImpl?: FetchLike;
}

export async function readVercelState(args: {
  projectId: string | null;
  teamId: string | null;
  pushedCommitSha: string | null;
}, opts: VercelReaderOptions = {}): Promise<VercelRead> {
  const { projectId, teamId, pushedCommitSha } = args;
  if (!projectId) return { ok: false, reason: 'Not on Vercel (no Vercel project linked)' };
  if (!opts.token) return { ok: false, reason: 'Vercel token missing (set VERCEL_TOKEN or configure credential)' };

  const headers = {
    'Authorization': `Bearer ${opts.token}`,
    'User-Agent': 'progress-board-v1',
  };

  try {
    const [preview, production] = await Promise.all([
      fetchLatestDeploy({ projectId, teamId, target: 'preview', headers, fetchImpl: opts.fetchImpl }),
      fetchLatestDeploy({ projectId, teamId, target: 'production', headers, fetchImpl: opts.fetchImpl }),
    ]);

    if (!preview.ok) return { ok: false, reason: preview.reason };
    if (!production.ok) return { ok: false, reason: production.reason };

    const prodSha = production.value?.commitSha || null;
    const pushed = pushedCommitSha || null;
    // A missing pushed SHA (GitHub Unknown) is not evidence that production is behind.
    // Never turn an unknown into a confident mismatch.
    const productionMatchesPushed = prodSha && pushed ? prodSha === pushed : null;

    return {
      ok: true,
      value: {
        preview: preview.value,
        production: production.value,
        productionMatchesPushed: production.value ? productionMatchesPushed : null,
      },
    };
  } catch (e) {
    return { ok: false, reason: `Vercel read failed: ${errMsg(e)}` };
  }
}

async function fetchLatestDeploy(args: {
  projectId: string;
  teamId: string | null;
  target: 'preview' | 'production';
  headers: Record<string, string>;
  fetchImpl?: FetchLike;
}): Promise<{ ok: true; value: DeployState | null } | { ok: false; reason: string }> {
  const { projectId, teamId, target, headers, fetchImpl } = args;
  const qs = new URLSearchParams({ projectId, target, limit: '1', state: 'READY,ERROR,BUILDING,QUEUED,CANCELED,INITIALIZING' });
  // v7 deployments takes `target` as production/preview; also allow teamId
  if (teamId) qs.set('teamId', teamId);
  const listUrl = `https://api.vercel.com/v7/deployments?${qs.toString()}`;
  const res = await allowedFetch(listUrl, { headers }, fetchImpl);
  if (res.status === 401 || res.status === 403) return { ok: false, reason: `Vercel auth/permission error (${res.status})` };
  if (!res.ok) return { ok: false, reason: `Vercel deployments request failed (${res.status})` };
  const json: any = await res.json();
  const deployments: any[] = Array.isArray(json?.deployments) ? json.deployments : [];
  if (deployments.length === 0) return { ok: true, value: null };
  const d = deployments[0];
  const id = d?.uid || d?.id || null;
  if (!id) return { ok: true, value: normalizeDeploy(d) };

  // Fetch detail for commit sha (meta.githubCommitSha) - spec says confirm during build; fall back gracefully.
  const detailQs = teamId ? `?teamId=${encodeURIComponent(teamId)}` : '';
  const detailUrl = `https://api.vercel.com/v13/deployments/${encodeURIComponent(id)}${detailQs}`;
  // A deployment id is immutable; cache its detail across refreshes.
  const detail: any = await cachedJson(`vercel:deploy:${id}`, async () => {
    const detailRes = await allowedFetch(detailUrl, { headers }, fetchImpl);
    if (!detailRes.ok) return null;
    return await detailRes.json();
  });
  if (!detail) {
    // fall back to list data
    return { ok: true, value: normalizeDeploy(d) };
  }
  return { ok: true, value: normalizeDeploy(detail, d) };
}

export function normalizeDeploy(detail: any, fallback?: any): DeployState {
  const d = detail || fallback || {};
  const meta = d?.meta || d?.gitSource || {};
  const commitSha =
    d?.meta?.githubCommitSha ||
    d?.meta?.gitlabCommitSha ||
    d?.meta?.bitbucketCommitSha ||
    d?.gitSource?.sha ||
    d?.commit?.sha ||
    fallback?.meta?.githubCommitSha ||
    null;
  const commitMessage =
    d?.meta?.githubCommitMessage ||
    d?.gitSource?.message ||
    d?.commit?.message ||
    fallback?.meta?.githubCommitMessage ||
    null;
  const created = d?.createdAt || d?.created || d?.ready || fallback?.createdAt;
  return {
    id: d?.id || d?.uid || fallback?.uid || null,
    url: d?.url || d?.alias?.[0] || fallback?.url || null,
    state: String(d?.readyState || d?.state || fallback?.state || 'UNKNOWN').toUpperCase(),
    commitSha: commitSha ? String(commitSha) : null,
    commitMessage: commitMessage ? String(commitMessage) : null,
    createdAt: created ? new Date(Number(created) || created).toISOString() : null,
  };
}

function errMsg(e: unknown): string { return e instanceof Error ? e.message.slice(0, 200) : String(e).slice(0, 200); }
