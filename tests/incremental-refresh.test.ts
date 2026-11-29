import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

function git(args: string[], cwd: string) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

type Cards = typeof import('../src/cards.js');
type Db = typeof import('../src/db.js');

describe('incremental refresh', () => {
  let repoDir: string;
  let dataDir: string;
  let head: string;
  let cards: Cards;
  let db: Db;

  beforeEach(async () => {
    vi.resetModules();
    repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-incr-repo-'));
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-incr-data-'));
    git(['init', '-b', 'main'], repoDir);
    git(['config', 'user.email', 'test@example.com'], repoDir);
    git(['config', 'user.name', 'Test'], repoDir);
    fs.writeFileSync(path.join(repoDir, 'f.txt'), 'one\n');
    git(['add', 'f.txt'], repoDir);
    git(['commit', '-m', 'first'], repoDir);
    head = git(['rev-parse', 'HEAD'], repoDir);
    process.env.PB_DATA_DIR = dataDir;
    delete process.env.PB_FIXTURE_MODE;
    cards = await import('../src/cards.js');
    db = await import('../src/db.js');
  });

  afterEach(() => {
    db.closeDb();
    delete process.env.PB_DATA_DIR;
    fs.rmSync(repoDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  function project() {
    return db.upsertProject({
      name: 'P', localPath: repoDir, githubOwner: null, githubRepo: null, githubBranch: 'main',
      vercelProjectId: null, vercelTeamId: null, parked: false,
    });
  }

  it('skips a fresh snapshot when the local HEAD is unchanged', () => {
    const p = project();
    db.saveSnapshot(p.id, 'local', 'ok', { headSha: head, path: repoDir, clean: true, changedFiles: 0, branch: 'main' }, null);
    expect(cards.projectNeedsRefresh(p)).toBe(false);
  });

  it('refreshes when the local HEAD changed', () => {
    const p = project();
    db.saveSnapshot(p.id, 'local', 'ok', { headSha: head, path: repoDir, clean: true, changedFiles: 0, branch: 'main' }, null);
    fs.writeFileSync(path.join(repoDir, 'f.txt'), 'two\n');
    git(['add', 'f.txt'], repoDir);
    git(['commit', '-m', 'second'], repoDir);
    expect(git(['rev-parse', 'HEAD'], repoDir)).not.toBe(head);
    expect(cards.projectNeedsRefresh(p)).toBe(true);
  });
});
