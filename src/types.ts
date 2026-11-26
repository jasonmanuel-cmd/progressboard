export type SourceName = 'local' | 'github' | 'vercel';

export type Known<T> =
  | { status: 'ok'; value: T; checkedAt: string }
  | { status: 'unknown'; reason: string; checkedAt: string };

export interface LocalGitState {
  path: string;
  clean: boolean;
  changedFiles: number;
  branch: string | null;
  headSha: string | null;
  headShortSha: string | null;
  headMessage: string | null;
  headTime: string | null;
  originUrl: string | null;
  originOwnerRepo: string | null; // "owner/repo"
}

export type PushState =
  | { state: 'same'; ahead: number; behind: number; remoteSha: string | null }
  | { state: 'ahead'; ahead: number; behind: number; remoteSha: string | null }
  | { state: 'behind'; ahead: number; behind: number; remoteSha: string | null }
  | { state: 'diverged'; ahead: number; behind: number; remoteSha: string | null }
  | { state: 'ahead-unverified'; remoteSha: string | null; detail: string }
  | { state: 'unverified'; remoteSha: string | null; detail: string }
  | { state: 'no-remote'; detail: string }
  | { state: 'no-local-commit'; detail: string };

export interface DeployState {
  id: string | null;
  url: string | null;
  state: string; // READY, ERROR, BUILDING, QUEUED, CANCELED, etc.
  commitSha: string | null;
  commitMessage: string | null;
  createdAt: string | null;
}

export interface VercelState {
  preview: DeployState | null;
  production: DeployState | null;
  productionMatchesPushed: boolean | null; // null when unknown
}

export interface ProjectConfig {
  id: string;
  name: string;
  localPath: string | null;
  githubOwner: string | null;
  githubRepo: string | null;
  githubBranch: string;
  vercelProjectId: string | null;
  vercelTeamId: string | null;
  parked: boolean;
}

export interface OwnerFields {
  blocker: string;
  nextAction: string;
  proofNeeded: string;
  updatedAt: string | null;
}

export interface ProjectCard {
  project: ProjectConfig;
  local: Known<LocalGitState>;
  github: Known<PushState>;
  vercel: Known<VercelState>;
  owner: OwnerFields;
  attention: 'needs-attention' | 'active' | 'parked';
  attentionReasons: string[];
}

export interface SnapshotRow {
  project_id: string;
  source: SourceName;
  status: 'ok' | 'unknown';
  payload_json: string;
  reason: string | null;
  checked_at: string;
}
