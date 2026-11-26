import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

describe('project mapping CLI', () => {
  let dataDir: string;
  let runCli: (args: string[], out?: (m: string) => void) => Promise<void>;
  let closeDb: () => void;
  const lines: string[] = [];
  const out = (m: string) => lines.push(m);

  beforeEach(async () => {
    vi.resetModules();
    lines.length = 0;
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-cli-'));
    process.env.PB_DATA_DIR = dataDir;
    process.env.PB_FIXTURE_MODE = '0';
    ({ runCli } = await import('../src/cli.js'));
    ({ closeDb } = await import('../src/db.js'));
  });

  afterEach(() => {
    closeDb();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('adds a real project and lists it', async () => {
    await runCli(['projects', 'add', '--name', 'Real Project', '--owner', 'jay', '--repo', 'real-repo'], out);
    await runCli(['projects', 'list'], out);
    const listed = JSON.parse(lines[lines.length - 1]);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ name: 'Real Project', githubOwner: 'jay', githubRepo: 'real-repo', githubBranch: 'main' });
  });

  it('requires a name when adding', async () => {
    await expect(runCli(['projects', 'add', '--repo', 'x'], out)).rejects.toThrow(/--name/);
  });

  it('parks and unparks a project', async () => {
    await runCli(['projects', 'add', '--name', 'Parkable'], out);
    const id = JSON.parse(lines[lines.length - 1]).id;
    await runCli(['projects', 'park', id], out);
    await runCli(['projects', 'list'], out);
    expect(JSON.parse(lines[lines.length - 1])[0].parked).toBe(true);
    await runCli(['projects', 'park', id, 'false'], out);
    await runCli(['projects', 'list'], out);
    expect(JSON.parse(lines[lines.length - 1])[0].parked).toBe(false);
  });

  it('removes a project', async () => {
    await runCli(['projects', 'add', '--name', 'Removable'], out);
    const id = JSON.parse(lines[lines.length - 1]).id;
    await runCli(['projects', 'remove', id], out);
    await runCli(['projects', 'list'], out);
    expect(JSON.parse(lines[lines.length - 1])).toHaveLength(0);
  });

  it('writes a SQLite backup to the data dir', async () => {
    await runCli(['projects', 'add', '--name', 'Backed Up'], out);
    lines.length = 0;
    await runCli(['backup'], out);
    const dest = lines[0].replace('Backup written to ', '');
    expect(fs.existsSync(dest)).toBe(true);
    expect(fs.statSync(dest).size).toBeGreaterThan(0);
  });

  it('prints usage for an unknown command', async () => {
    await runCli(['nope'], out);
    expect(lines.join('\n')).toMatch(/Progress Board v1/);
  });
});
