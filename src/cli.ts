import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { closeDb, getDb, getProject, getSnapshot, listProjects, upsertProject } from './db.js';
import { isStale } from './freshness.js';
import type { SourceName } from './types.js';

type Flag = string | boolean;
type Out = (message: string) => void;

function parseFlags(args: string[]): Record<string, Flag> {
  const out: Record<string, Flag> = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith('--')) continue;
    const eq = arg.indexOf('=');
    if (eq > 0) {
      out[arg.slice(2, eq)] = arg.slice(eq + 1);
      continue;
    }
    const key = arg.slice(2);
    const next = args[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      out[key] = next;
      i++;
    } else {
      out[key] = true;
    }
  }
  return out;
}

function str(v: Flag | undefined): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

export type DoctorCheck = {
  name: string;
  ok: boolean;
  blocking: boolean;
  detail: string;
};

export type DoctorReport = {
  mode: 'fixture' | 'live';
  ready: boolean;
  dataDir: string;
  issues: string[];
  checks: DoctorCheck[];
  projects: Array<{
    id: string;
    localPathExists: boolean | null;
    githubMapped: boolean;
    vercelMapped: boolean;
    stale: boolean;
  }>;
};

function projectIsStale(projectId: string): boolean {
  const snapshots = (['local', 'github', 'vercel'] as SourceName[]).map(source => getSnapshot(projectId, source));
  if (snapshots.every(s => !s)) return false;
  return snapshots.some(s => isStale(s?.checked_at));
}

/** Live-mode readiness report. Never includes token values. */
export function doctorReport(): DoctorReport {
  const projects = listProjects();
  const checks: DoctorCheck[] = [];
  const add = (name: string, ok: boolean, blocking: boolean, detail: string) => checks.push({ name, ok, blocking, detail });

  const fixture = config.fixtureMode;
  add('live-mode', !fixture, true, fixture ? 'fixture mode is on; set PB_FIXTURE_MODE=0' : 'live mode');
  add('github-token', !!config.githubToken, true, config.githubToken ? 'present' : 'missing: set GITHUB_TOKEN in the data-dir .env');
  add('vercel-token', !!config.vercelToken, true, config.vercelToken ? 'present' : 'missing: set VERCEL_TOKEN in the data-dir .env');
  add('projects-mapped', projects.length > 0, true, projects.length ? `${projects.length} project(s) mapped` : 'no projects mapped; use npm run pb -- projects add');

  const missingGithub = projects.filter(p => !p.parked && (!p.githubOwner || !p.githubRepo));
  add('github-mapping', missingGithub.length === 0, true, missingGithub.length
    ? `missing GitHub owner/repo: ${missingGithub.map(p => p.id).join(', ')}`
    : 'all active projects have GitHub owner/repo');

  const missingVercel = projects.filter(p => !p.parked && !p.vercelProjectId);
  add('vercel-mapping', missingVercel.length === 0, false, missingVercel.length
    ? `no Vercel project id: ${missingVercel.map(p => p.id).join(', ')}`
    : 'all active projects have a Vercel project id');

  const missingPaths = projects.filter(p => p.localPath && !fs.existsSync(p.localPath));
  add('local-paths', missingPaths.length === 0, false, missingPaths.length
    ? `local path not found: ${missingPaths.map(p => p.id).join(', ')}`
    : 'all configured local paths exist');

  const stale = projects.filter(p => projectIsStale(p.id));
  add('snapshot-freshness', stale.length === 0, false, stale.length
    ? `stale snapshots: ${stale.map(p => p.id).join(', ')}`
    : 'no stale snapshots');

  const issues = checks.filter(c => !c.ok && c.blocking).map(c => c.detail);
  return {
    mode: fixture ? 'fixture' : 'live',
    ready: issues.length === 0,
    dataDir: config.dataDir,
    issues,
    checks,
    projects: projects.map(p => ({
      id: p.id,
      localPathExists: p.localPath ? fs.existsSync(p.localPath) : null,
      githubMapped: !!(p.githubOwner && p.githubRepo),
      vercelMapped: !!p.vercelProjectId,
      stale: projectIsStale(p.id),
    })),
  };
}

function usage(out: Out): void {
  out(`Progress Board v1 — local project mapping and backup

  npm run pb -- projects list
  npm run pb -- projects add --name "My Project" [--local "C:\\path"] [--owner OWNER] [--repo REPO] [--branch main] [--vercel-id PRJ] [--team TEAM] [--parked true]
  npm run pb -- projects remove <id>
  npm run pb -- projects park <id> [true|false]
  npm run pb -- backup [destination.db]
  npm run pb -- doctor

Data dir: ${config.dataDir}`);
}

export async function runCli(args: string[], out: Out = console.log): Promise<void> {
  const [cmd, sub, ...rest] = args;

  if (cmd === 'projects' && sub === 'list') {
    out(JSON.stringify(listProjects(), null, 2));
    return;
  }

  if (cmd === 'projects' && sub === 'add') {
    const flags = parseFlags(rest);
    const name = str(flags.name);
    if (!name) throw new Error('--name is required');
    const project = upsertProject({
      name,
      localPath: str(flags.local),
      githubOwner: str(flags.owner),
      githubRepo: str(flags.repo),
      githubBranch: str(flags.branch) ?? 'main',
      vercelProjectId: str(flags['vercel-id']),
      vercelTeamId: str(flags.team),
      parked: flags.parked === true || flags.parked === 'true',
    });
    out(JSON.stringify(project, null, 2));
    return;
  }

  if (cmd === 'projects' && sub === 'remove') {
    const id = rest[0];
    if (!id) throw new Error('usage: projects remove <id>');
    if (!getProject(id)) throw new Error(`No project with id ${id}`);
    getDb().prepare('DELETE FROM projects WHERE id = ?').run(id);
    out(`Removed ${id}`);
    return;
  }

  if (cmd === 'projects' && sub === 'park') {
    const id = rest[0];
    const parked = rest[1] === undefined ? true : rest[1] === 'true';
    if (!id) throw new Error('usage: projects park <id> [true|false]');
    if (!getProject(id)) throw new Error(`No project with id ${id}`);
    getDb().prepare('UPDATE projects SET parked = ?, updated_at = ? WHERE id = ?')
      .run(parked ? 1 : 0, new Date().toISOString(), id);
    out(`${id}: parked=${parked}`);
    return;
  }

  if (cmd === 'doctor') {
    out(JSON.stringify(doctorReport(), null, 2));
    return;
  }

  if (cmd === 'backup') {
    const dest = rest[0] || path.join(config.dataDir, 'backups', `progress-board-${Date.now()}.db`);
    fs.mkdirSync(path.dirname(path.resolve(dest)), { recursive: true });
    await getDb().backup(path.resolve(dest));
    out(`Backup written to ${path.resolve(dest)}`);
    return;
  }

  usage(out);
}

async function main(): Promise<void> {
  try {
    await runCli(process.argv.slice(2));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  } finally {
    closeDb();
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
