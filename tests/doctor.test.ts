import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

type Report = {
  mode: string;
  ready: boolean;
  issues: string[];
  checks: Array<{ name: string; ok: boolean; blocking: boolean; detail: string }>;
  projects: Array<{ id: string; localPathExists: boolean | null; githubMapped: boolean; vercelMapped: boolean }>;
};

describe('doctor command', () => {
  let dataDir: string;
  let lines: string[];
  let runCli: (args: string[], out?: (m: string) => void) => Promise<void>;
  let closeDb: (() => void) | undefined;
  const out = (m: string) => lines.push(m);

  async function load(): Promise<void> {
    vi.resetModules();
    ({ runCli } = await import('../src/cli.js'));
    ({ closeDb } = await import('../src/db.js'));
  }

  beforeEach(() => {
    lines = [];
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-doctor-'));
    process.env.PB_DATA_DIR = dataDir;
    process.env.PB_FIXTURE_MODE = '0';
    delete process.env.GITHUB_TOKEN;
    delete process.env.VERCEL_TOKEN;
  });

  afterEach(() => {
    closeDb?.();
    closeDb = undefined;
    for (const k of ['PB_DATA_DIR', 'PB_FIXTURE_MODE', 'GITHUB_TOKEN', 'VERCEL_TOKEN']) delete process.env[k];
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  async function doctor(): Promise<Report> {
    await runCli(['doctor'], out);
    return JSON.parse(lines[lines.length - 1]);
  }

  it('reports live-ready for a fully mapped project with fresh snapshots', async () => {
    process.env.GITHUB_TOKEN = 'gh-token';
    process.env.VERCEL_TOKEN = 'v-token';
    await load();
    const { upsertProject, saveSnapshot } = await import('../src/db.js');
    const p = upsertProject({
      name: 'Ready', localPath: dataDir, githubOwner: 'jay', githubRepo: 'ready',
      githubBranch: 'main', vercelProjectId: 'prj_ready', vercelTeamId: null, parked: false,
    });
    const now = new Date().toISOString();
    saveSnapshot(p.id, 'local', 'ok', { headSha: 'abc', path: dataDir, clean: true, changedFiles: 0, branch: 'main' }, null);
    saveSnapshot(p.id, 'github', 'ok', { state: 'same', remoteSha: 'abc' }, null);
    saveSnapshot(p.id, 'vercel', 'ok', { production: null, preview: null, productionMatchesPushed: null }, null);
    // saveSnapshot stamps its own time; doctor only checks freshness, which is now.
    expect(now).toBeTruthy();

    const report = await doctor();
    expect(report.mode).toBe('live');
    expect(report.ready).toBe(true);
    expect(report.issues).toEqual([]);
    expect(report.projects).toHaveLength(1);
    expect(report.projects[0]).toMatchObject({ localPathExists: true, githubMapped: true, vercelMapped: true });
  });

  it('reports why live mode is not ready in fixture mode with no tokens', async () => {
    process.env.PB_FIXTURE_MODE = '1';
    await load();
    const report = await doctor();
    expect(report.mode).toBe('fixture');
    expect(report.ready).toBe(false);
    const issues = report.issues.join(' ');
    expect(issues).toMatch(/fixture mode/i);
    expect(issues).toMatch(/GITHUB_TOKEN/);
    expect(issues).toMatch(/VERCEL_TOKEN/);
  });

  it('never prints token values', async () => {
    process.env.GITHUB_TOKEN = 'super-secret-gh-value';
    process.env.VERCEL_TOKEN = 'super-secret-vc-value';
    await load();
    await doctor();
    const printed = lines.join('\n');
    expect(printed).not.toContain('super-secret-gh-value');
    expect(printed).not.toContain('super-secret-vc-value');
  });
});
