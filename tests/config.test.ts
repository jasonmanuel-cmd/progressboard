import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

describe('config: tokens come from outside the repo', () => {
  let dataDir: string;

  beforeEach(() => {
    vi.resetModules();
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-env-'));
    for (const key of ['PB_ENV_FILE', 'PB_DATA_DIR', 'PB_PORT', 'GITHUB_TOKEN', 'VERCEL_TOKEN']) {
      delete process.env[key];
    }
    process.env.PB_DATA_DIR = dataDir;
  });

  afterEach(() => {
    for (const key of ['PB_ENV_FILE', 'PB_DATA_DIR', 'PB_PORT', 'GITHUB_TOKEN', 'VERCEL_TOKEN']) {
      delete process.env[key];
    }
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('reads a .env from the data dir, not the repository root', async () => {
    fs.writeFileSync(path.join(dataDir, '.env'), 'PB_PORT=4999\nGITHUB_TOKEN=from-data-dir\n');
    const { config } = await import('../src/config.js');
    expect(config.port).toBe(4999);
    expect(config.githubToken).toBe('from-data-dir');
  });

  it('honours an explicit PB_ENV_FILE path', async () => {
    const envFile = path.join(dataDir, 'custom.env');
    fs.writeFileSync(envFile, 'PB_PORT=5111\n');
    process.env.PB_ENV_FILE = envFile;
    const { config } = await import('../src/config.js');
    expect(config.port).toBe(5111);
  });

  it('keeps real environment variables authoritative over .env', async () => {
    fs.writeFileSync(path.join(dataDir, '.env'), 'PB_PORT=5222\n');
    process.env.PB_PORT = '5333';
    const { config } = await import('../src/config.js');
    expect(config.port).toBe(5333);
  });
});
