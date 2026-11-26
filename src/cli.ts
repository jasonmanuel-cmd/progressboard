import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { closeDb, getDb, getProject, listProjects, upsertProject } from './db.js';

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

function usage(out: Out): void {
  out(`Progress Board v1 — local project mapping and backup

  npm run pb -- projects list
  npm run pb -- projects add --name "My Project" [--local "C:\\path"] [--owner OWNER] [--repo REPO] [--branch main] [--vercel-id PRJ] [--team TEAM] [--parked true]
  npm run pb -- projects remove <id>
  npm run pb -- projects park <id> [true|false]
  npm run pb -- backup [destination.db]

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
