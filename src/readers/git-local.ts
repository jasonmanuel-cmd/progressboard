import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { LocalGitState } from '../types.js';

export interface GitLocalResult {
  ok: true;
  value: LocalGitState;
}

export interface GitLocalError {
  ok: false;
  reason: string;
}

export type GitLocalRead = GitLocalResult | GitLocalError;

function git(args: string[], cwd: string): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 10_000,
    windowsHide: true,
  }).trim();
}

export function readLocalGit(localPath: string | null): GitLocalRead {
  if (!localPath) return { ok: false, reason: 'Local folder not linked' };
  const resolved = path.resolve(localPath);
  if (!fs.existsSync(resolved)) return { ok: false, reason: `Local folder not found: ${resolved}` };
  if (!fs.statSync(resolved).isDirectory()) return { ok: false, reason: `Local path is not a directory: ${resolved}` };

  // Ensure it's a git repo
  try {
    git(['rev-parse', '--is-inside-work-tree'], resolved);
  } catch (e) {
    return { ok: false, reason: `Not a git repository: ${resolved}` };
  }

  try {
    const statusRaw = git(['status', '--porcelain=v2', '--branch'], resolved);
    const logRaw = git(['log', '-1', '--format=%H%n%h%n%s%n%cI'], resolved);
    let originUrl: string | null = null;
    try {
      originUrl = git(['remote', 'get-url', 'origin'], resolved) || null;
    } catch {
      originUrl = null;
    }

    const parsedStatus = parsePorcelainV2(statusRaw);
    const [headSha = null, headShortSha = null, headMessage = null, headTime = null] = logRaw ? logRaw.split(/\r?\n/) : [];

    return {
      ok: true,
      value: {
        path: resolved,
        clean: parsedStatus.changedFiles === 0,
        changedFiles: parsedStatus.changedFiles,
        branch: parsedStatus.branch,
        headSha: headSha || null,
        headShortSha: headShortSha || null,
        headMessage: headMessage || null,
        headTime: headTime || null,
        originUrl,
        originOwnerRepo: originUrl ? parseOwnerRepo(originUrl) : null,
      },
    };
  } catch (e) {
    return { ok: false, reason: `Git read failed: ${errMsg(e)}` };
  }
}

/** Cheap change detector for incremental refresh: just the local HEAD sha. */
export function readHeadSha(localPath: string | null): string | null {
  if (!localPath) return null;
  const resolved = path.resolve(localPath);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) return null;
  try {
    return git(['rev-parse', 'HEAD'], resolved) || null;
  } catch {
    return null;
  }
}

export function parsePorcelainV2(raw: string): { branch: string | null; changedFiles: number } {
  let branch: string | null = null;
  let changedFiles = 0;
  for (const line of raw.split(/\r?\n/)) {
    if (!line) continue;
    if (line.startsWith('# branch.head ')) {
      const b = line.slice('# branch.head '.length).trim();
      branch = b === '(detached)' ? null : b;
    } else if (line.startsWith('#')) {
      continue;
    } else {
      // 1 <XY> ..., 2 <XY> ..., u <xy> ..., ? <path>, ! <path>
      changedFiles++;
    }
  }
  return { branch, changedFiles };
}

export function parseOwnerRepo(remoteUrl: string): string | null {
  // handles https://github.com/owner/repo.git, git@github.com:owner/repo.git, ssh://git@github.com/owner/repo.git
  const s = remoteUrl.trim();
  let m = s.match(/github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/i);
  if (m) return m[1];
  return null;
}

function errMsg(e: unknown): string {
  if (e instanceof Error) return e.message.split('\n')[0].slice(0, 200);
  return String(e).slice(0, 200);
}
