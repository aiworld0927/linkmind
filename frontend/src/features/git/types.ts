export type GitFileState =
  | 'modified'
  | 'added'
  | 'deleted'
  | 'untracked'
  | 'conflict'
  | 'renamed'
  | 'copied'
  | 'changed';

export interface GitFile {
  path: string;
  code: string;
  state: GitFileState;
  staged: boolean;
  conflict: boolean;
}

export interface GitConflict {
  path: string;
  ours: string;
  theirs: string;
  working: string;
}

export interface GitCommit {
  hash: string;
  short_hash: string;
  author: string;
  /** ISO 8601 日期时间（后端 GitCommitOut.date: datetime） */
  date: string;
  subject: string;
}

export interface GitAction {
  /** 后端 GitActionOut.id 为 uuid 字符串（原前端误标为 number） */
  id: string;
  /** ISO 8601 日期时间（后端 GitActionOut.ts: datetime） */
  ts: string;
  action: string;
  message: string;
  files: string[];
  ok: boolean;
}

export interface GitCounts {
  total: number;
  staged: number;
  unstaged: number;
  untracked: number;
  conflict: number;
}

export interface GitRepo {
  id: string;
  name: string;
  path: string;
  fs_path: string;
  branch: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  remote: string | null;
  merging: boolean;
  files: GitFile[];
  conflicts: GitConflict[];
  counts: GitCounts;
  log: GitCommit[];
  actions: GitAction[];
}

export interface GitRepoCreatePayload {
  name: string;
  fs_path: string;
  init: boolean;
  remote_url: string | null;
}

export interface GitCommitPayload {
  message: string;
  paths?: string[];
  all: boolean;
}

export type ResolveStrategy = 'ours' | 'theirs' | 'content';

export interface FsDirEntry {
  name: string;
  path: string;
  hasChildren: boolean;
  mdCount: number;
}

export interface FsDirListing {
  rootName: string;
  /** 当前浏览根目录的服务器绝对路径（默认 KNOWLEDGE_ROOT，可切换为其他目录） */
  root?: string;
  path: string;
  name: string;
  parent: string | null;
  dirs: FsDirEntry[];
  mdCount: number;
}

// ==========================================================================
// 当前工程 Git 管理（/api/v1/git/project/*）
// ==========================================================================

export type GitProjectMode = 'project' | 'parent' | 'unmanaged';

export interface GitProjectDetect {
  project_path: string;
  parent_path: string;
  project_is_repo: boolean;
  parent_is_repo: boolean;
  repo_root: string | null;
  managed: boolean;
  mode: GitProjectMode;
}

export interface GitBranch {
  name: string;
  role: string;
  upstream: string | null;
  last_subject: string;
  current: boolean;
  remote: boolean;
}

export interface GitBranches {
  local: GitBranch[];
  remote: GitBranch[];
}

export interface GitFileStat {
  additions: number;
  deletions: number;
}

export interface GitProjectStatus {
  detect: GitProjectDetect;
  branch: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  remote: string | null;
  merging: boolean;
  files: GitFile[];
  conflicts: GitConflict[];
  counts: GitCounts;
  branches: GitBranches;
  log: GitCommit[];
  file_stats: Record<string, GitFileStat>;
  graph: string;
}

export interface GitProjectAction {
  message: string;
  status: GitProjectStatus;
}

export interface GitProjectInitPayload {
  default_branch: string;
  remote_url?: string | null;
  create_gitignore: boolean;
  initial_commit: boolean;
}

export type GitDiffLineType = 'context' | 'add' | 'del' | 'conflict';

export interface GitDiffLine {
  type: GitDiffLineType;
  old_no: number | null;
  new_no: number | null;
  content: string;
}

export interface GitDiffHunk {
  old_start: number;
  new_start: number;
  lines: GitDiffLine[];
}

export interface GitDiff {
  path: string;
  staged: boolean;
  additions: number;
  deletions: number;
  hunks: GitDiffHunk[];
}
