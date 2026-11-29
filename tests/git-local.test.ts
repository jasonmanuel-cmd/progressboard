import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { readLocalGit, readHeadSha, parsePorcelainV2, parseOwnerRepo } from '../src/readers/git-local.js';

function git(args: string[], cwd: string) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

describe('git-local reader', () => {
  it('parses porcelain v2 branch and changed file count', () => {
    const raw = '# branch.head main\n# branch.oid abc\n1 .M N... 100644 100644 100644 abc def file.txt\n? new.txt\n';
    const p = parsePorcelainV2(raw);
    expect(p.branch).toBe('main');
    expect(p.changedFiles).toBe(2);
  });

  it('parses owner/repo from remote URLs', () => {
    expect(parseOwnerRepo('https://github.com/jay-builds/elite-spa-main.git')).toBe('jay-builds/elite-spa-main');
    expect(parseOwnerRepo('git@github.com:jay-builds/coaihq.git')).toBe('jay-builds/coaihq');
    expect(parseOwnerRepo('https://gitlab.com/x/y.git')).toBeNull();
  });

  it('reads a throwaway repo and reports clean/dirty and commit', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-git-'));
    git(['init', '-b', 'main'], dir);
    git(['config', 'user.email', 'test@example.com'], dir);
    git(['config', 'user.name', 'Test'], dir);
    fs.writeFileSync(path.join(dir, 'README.md'), 'hello\n');
    git(['add', 'README.md'], dir);
    git(['commit', '-m', 'Initial commit'], dir);
    git(['remote', 'add', 'origin', 'https://github.com/jay-builds/demo.git'], dir);

    const clean = readLocalGit(dir);
    expect(clean.ok).toBe(true);
    if (clean.ok) {
      expect(clean.value.clean).toBe(true);
      expect(clean.value.changedFiles).toBe(0);
      expect(clean.value.branch).toBe('main');
      expect(clean.value.headShortSha).toMatch(/^[0-9a-f]{7}$/);
      expect(clean.value.headMessage).toBe('Initial commit');
      expect(clean.value.originOwnerRepo).toBe('jay-builds/demo');
    }

    fs.writeFileSync(path.join(dir, 'README.md'), 'changed\n');
    const dirty = readLocalGit(dir);
    expect(dirty.ok).toBe(true);
    if (dirty.ok) {
      expect(dirty.value.clean).toBe(false);
      expect(dirty.value.changedFiles).toBe(1);
    }
  });

  it('returns Unknown for missing/unlinked paths', () => {
    expect(readLocalGit(null).ok).toBe(false);
    const missing = readLocalGit('/no/such/path/hopefully');
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.reason).toMatch(/not found|not linked/i);
  });
});


describe('readHeadSha', () => {
  it('returns the full HEAD sha for a repo', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-head-'));
    git(['init', '-b', 'main'], dir);
    git(['config', 'user.email', 'test@example.com'], dir);
    git(['config', 'user.name', 'Test'], dir);
    fs.writeFileSync(path.join(dir, 'f.txt'), 'x\n');
    git(['add', 'f.txt'], dir);
    git(['commit', '-m', 'Initial'], dir);
    const sha = readHeadSha(dir);
    expect(sha).toMatch(/^[0-9a-f]{40}$/);
    expect(sha).toBe(git(['rev-parse', 'HEAD'], dir));
  });

  it('returns null for a missing or unlinked path', () => {
    expect(readHeadSha(null)).toBeNull();
    expect(readHeadSha('/no/such/path/hopefully')).toBeNull();
  });
});
