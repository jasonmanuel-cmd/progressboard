import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { dbPath } from './config.js';
import type { OwnerFields, ProjectConfig, SnapshotRow, SourceName } from './types.js';

let _db: Database.Database | null = null;

export function getDb(): Database.Database {
  if (_db) return _db;
  const file = dbPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  _db = new Database(file);
  _db.pragma('journal_mode = WAL');
  _db.pragma('busy_timeout = 5000');
  _db.pragma('foreign_keys = ON');
  migrate(_db);
  return _db;
}

export function closeDb(): void {
  if (_db) {
    _db.close();
    _db = null;
  }
}

function migrate(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      local_path TEXT,
      github_owner TEXT,
      github_repo TEXT,
      github_branch TEXT NOT NULL DEFAULT 'main',
      vercel_project_id TEXT,
      vercel_team_id TEXT,
      parked INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS owner_fields (
      project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      blocker TEXT NOT NULL DEFAULT '',
      next_action TEXT NOT NULL DEFAULT '',
      proof_needed TEXT NOT NULL DEFAULT '',
      updated_at TEXT
    );

    CREATE TABLE IF NOT EXISTS snapshots (
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      source TEXT NOT NULL CHECK (source IN ('local','github','vercel')),
      status TEXT NOT NULL CHECK (status IN ('ok','unknown')),
      payload_json TEXT NOT NULL DEFAULT '{}',
      reason TEXT,
      checked_at TEXT NOT NULL,
      PRIMARY KEY (project_id, source)
    );
  `);
}

export function listProjects(): ProjectConfig[] {
  const db = getDb();
  const rows = db.prepare(`SELECT * FROM projects ORDER BY name ASC`).all() as any[];
  return rows.map(rowToProject);
}

export function getProject(id: string): ProjectConfig | null {
  const db = getDb();
  const row = db.prepare(`SELECT * FROM projects WHERE id = ?`).get(id) as any;
  return row ? rowToProject(row) : null;
}

export function upsertProject(p: Omit<ProjectConfig, 'id'> & { id?: string }): ProjectConfig {
  const db = getDb();
  const now = new Date().toISOString();
  const id = p.id || slugify(p.name);
  const existing = getProject(id);
  if (existing) {
    db.prepare(`
      UPDATE projects SET name=?, local_path=?, github_owner=?, github_repo=?, github_branch=?,
        vercel_project_id=?, vercel_team_id=?, parked=?, updated_at=?
      WHERE id=?
    `).run(
      p.name, p.localPath, p.githubOwner, p.githubRepo, p.githubBranch || 'main',
      p.vercelProjectId, p.vercelTeamId, p.parked ? 1 : 0, now, id
    );
  } else {
    db.prepare(`
      INSERT INTO projects (id,name,local_path,github_owner,github_repo,github_branch,vercel_project_id,vercel_team_id,parked,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)
    `).run(
      id, p.name, p.localPath, p.githubOwner, p.githubRepo, p.githubBranch || 'main',
      p.vercelProjectId, p.vercelTeamId, p.parked ? 1 : 0, now, now
    );
    db.prepare(`INSERT OR IGNORE INTO owner_fields (project_id, blocker, next_action, proof_needed, updated_at) VALUES (?, '', '', '', NULL)`).run(id);
  }
  return getProject(id)!;
}

export function getOwnerFields(projectId: string): OwnerFields {
  const db = getDb();
  const row = db.prepare(`SELECT * FROM owner_fields WHERE project_id = ?`).get(projectId) as any;
  if (!row) return { blocker: '', nextAction: '', proofNeeded: '', updatedAt: null };
  return {
    blocker: row.blocker || '',
    nextAction: row.next_action || '',
    proofNeeded: row.proof_needed || '',
    updatedAt: row.updated_at || null,
  };
}

export function setOwnerFields(projectId: string, fields: { blocker: string; nextAction: string; proofNeeded: string }): OwnerFields {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO owner_fields (project_id, blocker, next_action, proof_needed, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(project_id) DO UPDATE SET blocker=excluded.blocker, next_action=excluded.next_action, proof_needed=excluded.proof_needed, updated_at=excluded.updated_at
  `).run(projectId, fields.blocker, fields.nextAction, fields.proofNeeded, now);
  return getOwnerFields(projectId);
}

export function saveSnapshot(projectId: string, source: SourceName, status: 'ok' | 'unknown', payload: unknown, reason: string | null): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO snapshots (project_id, source, status, payload_json, reason, checked_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(project_id, source) DO UPDATE SET status=excluded.status, payload_json=excluded.payload_json, reason=excluded.reason, checked_at=excluded.checked_at
  `).run(projectId, source, status, JSON.stringify(payload ?? {}), reason, now);
}

export function getSnapshot(projectId: string, source: SourceName): SnapshotRow | null {
  const db = getDb();
  const row = db.prepare(`SELECT * FROM snapshots WHERE project_id=? AND source=?`).get(projectId, source) as any;
  if (!row) return null;
  return {
    project_id: row.project_id,
    source: row.source,
    status: row.status,
    payload_json: row.payload_json,
    reason: row.reason,
    checked_at: row.checked_at,
  };
}

export function seedFixtureProjects(dataDir: string): void {
  const existing = listProjects();
  if (existing.length > 0) return;
  const now = new Date().toISOString();
  const fixtureRoot = path.join(dataDir, 'fixture-repos');
  fs.mkdirSync(fixtureRoot, { recursive: true });

  const projects: Array<Omit<ProjectConfig, 'id'> & { id: string; owner: { blocker: string; nextAction: string; proofNeeded: string } }> = [
    {
      id: 'elite-auto-spa', name: 'Elite Auto Spa', localPath: path.join(fixtureRoot, 'elite-auto-spa'),
      githubOwner: 'jay-builds', githubRepo: 'elite-spa-main', githubBranch: 'main',
      vercelProjectId: 'prj_elite', vercelTeamId: 'team_jay', parked: false,
      owner: { blocker: 'Find today\'s working copy and compare with GitHub', nextAction: 'Open folder → inspect status → compare → test booking', proofNeeded: 'Working path + diff summary + passing booking test receipt' }
    },
    {
      id: 'coaihq', name: 'coaihq', localPath: path.join(fixtureRoot, 'coaihq'),
      githubOwner: 'jay-builds', githubRepo: 'coaihq', githubBranch: 'main',
      vercelProjectId: 'prj_coaihq', vercelTeamId: 'team_jay', parked: false,
      owner: { blocker: '', nextAction: 'Verify Stripe test mode payment end-to-end', proofNeeded: 'Test payment receipt + webhook log + DB row' }
    },
    {
      id: 'hbh', name: 'HBH (callharbison.com)', localPath: path.join(fixtureRoot, 'hbh'),
      githubOwner: 'jay-builds', githubRepo: 'callharbison', githubBranch: 'main',
      vercelProjectId: 'prj_hbh', vercelTeamId: 'team_jay', parked: false,
      owner: { blocker: '', nextAction: 'Confirm production deploy matches latest pushed commit', proofNeeded: 'Vercel production deployment SHA matches GitHub main HEAD' }
    },
    {
      id: 'sovr1n', name: 'sovr1n', localPath: path.join(fixtureRoot, 'sovr1n'),
      githubOwner: 'jay-builds', githubRepo: 'sovr1n', githubBranch: 'main',
      vercelProjectId: 'prj_sovr1n', vercelTeamId: 'team_jay', parked: false,
      owner: { blocker: 'Vercel token scope unconfirmed for team', nextAction: 'Regenerate team-scoped Vercel token and recheck', proofNeeded: 'Card shows Vercel preview/production without Unknown token error' }
    },
    {
      id: 'mgsusa', name: 'mgsusa.llc', localPath: path.join(fixtureRoot, 'mgsusa'),
      githubOwner: 'jay-builds', githubRepo: 'mgsusa-llc', githubBranch: 'main',
      vercelProjectId: null, vercelTeamId: null, parked: true,
      owner: { blocker: '', nextAction: 'Decide whether site stays on Netlify or moves to Vercel', proofNeeded: 'Owner decision recorded; deployment source documented' }
    },
  ];

  for (const p of projects) {
    upsertProject(p);
    setOwnerFields(p.id, p.owner);
    // seed fixture snapshots so the board is useful immediately
    seedFixtureSnapshots(p.id, p.name);
  }
}

function seedFixtureSnapshots(projectId: string, name: string): void {
  const now = new Date().toISOString();
  // Realistic fixture states covering the spec's "at least one card shows each state for real"
  if (projectId === 'elite-auto-spa') {
    saveSnapshot(projectId, 'local', 'ok', {
      path: `/home/user/ProgressBoard/data/fixture-repos/elite-auto-spa`,
      clean: false, changedFiles: 3, branch: 'main',
      headSha: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2', headShortSha: 'a1b2c3d',
      headMessage: 'Update booking form validation', headTime: now,
      originUrl: 'https://github.com/jay-builds/elite-spa-main.git', originOwnerRepo: 'jay-builds/elite-spa-main'
    }, null);
    saveSnapshot(projectId, 'github', 'ok', { state: 'ahead', ahead: 1, behind: 0, remoteSha: '9999999aaaaabbbbccccddddeeeeffff00001111' }, null);
    saveSnapshot(projectId, 'vercel', 'ok', {
      preview: { id: 'dpl_prev_elite', url: 'elite-spa-git-main.vercel.app', state: 'READY', commitSha: '9999999aaaaabbbbccccddddeeeeffff00001111', commitMessage: 'Previous remote', createdAt: now },
      production: { id: 'dpl_prod_elite', url: 'elite-spa.vercel.app', state: 'READY', commitSha: '8888888aaaaabbbbccccddddeeeeffff00001111', commitMessage: 'Older prod', createdAt: now },
      productionMatchesPushed: false
    }, null);
  } else if (projectId === 'coaihq') {
    saveSnapshot(projectId, 'local', 'ok', {
      path: `/home/user/ProgressBoard/data/fixture-repos/coaihq`,
      clean: true, changedFiles: 0, branch: 'main',
      headSha: 'b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3', headShortSha: 'b2c3d4e',
      headMessage: 'Add Stripe webhook handler', headTime: now,
      originUrl: 'https://github.com/jay-builds/coaihq.git', originOwnerRepo: 'jay-builds/coaihq'
    }, null);
    saveSnapshot(projectId, 'github', 'ok', { state: 'same', ahead: 0, behind: 0, remoteSha: 'b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3' }, null);
    saveSnapshot(projectId, 'vercel', 'ok', {
      preview: { id: 'dpl_prev_coai', url: 'coaihq-git-main.vercel.app', state: 'READY', commitSha: 'b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3', commitMessage: 'Add Stripe webhook handler', createdAt: now },
      production: { id: 'dpl_prod_coai', url: 'coaihq.com', state: 'READY', commitSha: 'b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3', commitMessage: 'Add Stripe webhook handler', createdAt: now },
      productionMatchesPushed: true
    }, null);
  } else if (projectId === 'hbh') {
    saveSnapshot(projectId, 'local', 'ok', {
      path: `/home/user/ProgressBoard/data/fixture-repos/hbh`,
      clean: true, changedFiles: 0, branch: 'main',
      headSha: 'c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4', headShortSha: 'c3d4e5f',
      headMessage: 'Update contact CTA', headTime: now,
      originUrl: 'https://github.com/jay-builds/callharbison.git', originOwnerRepo: 'jay-builds/callharbison'
    }, null);
    saveSnapshot(projectId, 'github', 'ok', { state: 'same', ahead: 0, behind: 0, remoteSha: 'c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4' }, null);
    saveSnapshot(projectId, 'vercel', 'ok', {
      preview: null,
      production: { id: 'dpl_prod_hbh', url: 'callharbison.com', state: 'READY', commitSha: '0000000aaaaabbbbccccddddeeeeffff00001111', commitMessage: 'Old production', createdAt: now },
      productionMatchesPushed: false
    }, null);
  } else if (projectId === 'sovr1n') {
    saveSnapshot(projectId, 'local', 'ok', {
      path: `/home/user/ProgressBoard/data/fixture-repos/sovr1n`,
      clean: true, changedFiles: 0, branch: 'main',
      headSha: 'd4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5', headShortSha: 'd4e5f6a',
      headMessage: 'Landing page copy pass', headTime: now,
      originUrl: 'https://github.com/jay-builds/sovr1n.git', originOwnerRepo: 'jay-builds/sovr1n'
    }, null);
    saveSnapshot(projectId, 'github', 'ok', { state: 'same', ahead: 0, behind: 0, remoteSha: 'd4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5' }, null);
    saveSnapshot(projectId, 'vercel', 'unknown', {}, 'Vercel token missing or not scoped to team team_jay');
  } else if (projectId === 'mgsusa') {
    saveSnapshot(projectId, 'local', 'unknown', {}, 'Local folder not linked on this machine');
    saveSnapshot(projectId, 'github', 'ok', { state: 'same', ahead: 0, behind: 0, remoteSha: 'e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6' }, null);
    saveSnapshot(projectId, 'vercel', 'unknown', {}, 'Not on Vercel (deployment source may be Netlify)');
  }
}

function rowToProject(row: any): ProjectConfig {
  return {
    id: row.id,
    name: row.name,
    localPath: row.local_path,
    githubOwner: row.github_owner,
    githubRepo: row.github_repo,
    githubBranch: row.github_branch || 'main',
    vercelProjectId: row.vercel_project_id,
    vercelTeamId: row.vercel_team_id,
    parked: !!row.parked,
  };
}

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || crypto.randomUUID();
}
