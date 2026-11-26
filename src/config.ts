import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

function readDotEnv(filePath: string): void {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

// Tokens live OUTSIDE the repo: by default in the data dir (%LOCALAPPDATA%\ProgressBoard
// on Windows), or at an explicit PB_ENV_FILE path. Never load a .env from CWD/repo root.
function resolveEnvFile(): string {
  if (process.env.PB_ENV_FILE) return path.resolve(process.env.PB_ENV_FILE);
  const base = process.env.PB_DATA_DIR
    ? path.resolve(process.env.PB_DATA_DIR)
    : defaultDataDir();
  return path.join(base, '.env');
}
readDotEnv(resolveEnvFile());

export const config = {
  host: process.env.PB_HOST || '127.0.0.1',
  port: Number(process.env.PB_PORT || 4317),
  fixtureMode: process.env.PB_FIXTURE_MODE === '1' || process.env.PB_FIXTURE_MODE === 'true',
  dataDir: process.env.PB_DATA_DIR || defaultDataDir(),
  githubToken: process.env.GITHUB_TOKEN || '',
  vercelToken: process.env.VERCEL_TOKEN || '',
  vercelTeamId: process.env.VERCEL_TEAM_ID || '',
  sessionCookieName: 'pb_session',
};

function defaultDataDir(): string {
  if (process.platform === 'win32') {
    const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(base, 'ProgressBoard');
  }
  return path.resolve(process.cwd(), 'data');
}

export function ensureDataDir(): string {
  fs.mkdirSync(config.dataDir, { recursive: true });
  return config.dataDir;
}

export function dbPath(): string {
  return path.join(ensureDataDir(), 'progress-board.db');
}
