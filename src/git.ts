import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const STATUS_TIMEOUT_MS = 1000;
const NUMSTAT_TIMEOUT_MS = 2000;
const SHORT_SHA_LENGTH = 7;

export interface LineDiff {
  added: number;
  deleted: number;
}

export interface TrackedFile {
  basename: string;
  fullPath: string;
  type: 'modified' | 'added' | 'deleted';
  lineDiff?: LineDiff;
}

export interface FileStats {
  modified: number;
  added: number;
  deleted: number;
  untracked: number;
  trackedFiles: TrackedFile[];
}

export interface GitStatus {
  branch: string;
  isDirty: boolean;
  ahead: number;
  behind: number;
  fileStats?: FileStats;
  lineDiff?: LineDiff;
  branchUrl?: string;
  /** `git status` timed out: branch only, dirty state unknown. Cached briefly. */
  partial?: boolean;
}

/** Repository identity as Claude Code reports it in stdin `workspace.repo`. */
export interface RepoIdentity {
  host?: string;
  owner?: string;
  name?: string;
}

export interface GitStatusOptions {
  /** Run `git diff --numstat HEAD` for line diffs. Only needed when file stats are shown. */
  numstat?: boolean;
  /** When present, the branch URL is built from it and `git remote` is not spawned. */
  repo?: RepoIdentity | null;
}

function runGit(cwd: string, args: string[], timeout: number): Promise<{ stdout: string }> {
  return execFileAsync('git', args, { cwd, timeout, encoding: 'utf8', windowsHide: true });
}

/**
 * One `git status --porcelain=v2 --branch` call yields branch, ahead/behind and
 * file states, replacing the former rev-parse + status + rev-list chain. It also
 * works on an unborn branch (fresh `git init`), where `rev-parse HEAD` fails.
 */
export async function getGitStatus(cwd?: string, options: GitStatusOptions = {}): Promise<GitStatus | null> {
  if (!cwd) return null;

  const repoUrl = repoBaseUrl(options.repo);
  const remotePromise = repoUrl ? Promise.resolve(repoUrl) : readOriginBaseUrl(cwd);

  let statusOut: string;
  try {
    ({ stdout: statusOut } = await runGit(
      cwd,
      ['--no-optional-locks', 'status', '--porcelain=v2', '--branch', '-z'],
      STATUS_TIMEOUT_MS,
    ));
  } catch {
    // Slow or locked status (large repo, AV scan): keep the branch visible.
    return branchOnlyStatus(cwd, remotePromise);
  }

  const parsed = parsePorcelainV2(statusOut);
  if (!parsed.branch) return null;

  const isDirty = parsed.fileStats !== undefined;
  let lineDiff: LineDiff | undefined;
  if (isDirty && (options.numstat ?? true) && parsed.hasCommits) {
    lineDiff = await readLineDiffs(cwd, parsed.fileStats!);
  }

  const baseUrl = await remotePromise;
  const branchUrl = baseUrl && parsed.onBranch ? `${baseUrl}/tree/${parsed.branch}` : undefined;

  return {
    branch: parsed.branch,
    isDirty,
    ahead: parsed.ahead,
    behind: parsed.behind,
    fileStats: parsed.fileStats,
    lineDiff,
    branchUrl,
  };
}

async function branchOnlyStatus(cwd: string, remotePromise: Promise<string | null>): Promise<GitStatus | null> {
  try {
    const { stdout } = await runGit(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'], STATUS_TIMEOUT_MS);
    const branch = stdout.trim();
    if (!branch) return null;
    const baseUrl = await remotePromise;
    const branchUrl = baseUrl && branch !== 'HEAD' ? `${baseUrl}/tree/${branch}` : undefined;
    return { branch, isDirty: false, ahead: 0, behind: 0, branchUrl, partial: true };
  } catch {
    return null;
  }
}

function repoBaseUrl(repo?: RepoIdentity | null): string | null {
  if (!repo?.host || !repo.owner || !repo.name) return null;
  return `https://${repo.host}/${repo.owner}/${repo.name}`;
}

async function readOriginBaseUrl(cwd: string): Promise<string | null> {
  try {
    const { stdout } = await runGit(cwd, ['remote', 'get-url', 'origin'], STATUS_TIMEOUT_MS);
    const httpsBase = stdout.trim()
      .replace(/^git@([^:]+):/, 'https://$1/')
      .replace(/\.git$/, '');
    return httpsBase.startsWith('https://') ? httpsBase : null;
  } catch {
    return null;
  }
}

async function readLineDiffs(cwd: string, fileStats: FileStats): Promise<LineDiff | undefined> {
  try {
    // autoRefreshIndex=false keeps diff from taking .git/index.lock.
    const { stdout } = await runGit(
      cwd,
      ['-c', 'diff.autoRefreshIndex=false', 'diff', '--numstat', 'HEAD'],
      NUMSTAT_TIMEOUT_MS,
    );
    const { totalDiff, perFileDiff } = parseNumstat(stdout);
    applyLineDiffsToFiles(fileStats.trackedFiles, perFileDiff);
    return totalDiff;
  } catch {
    return undefined;
  }
}

interface PorcelainResult {
  branch: string;
  onBranch: boolean;
  hasCommits: boolean;
  ahead: number;
  behind: number;
  fileStats?: FileStats;
}

/**
 * Parse `git status --porcelain=v2 --branch -z`. Records are NUL-separated;
 * a rename/copy record (type 2) is followed by one extra record holding the
 * original path.
 */
export function parsePorcelainV2(output: string): PorcelainResult {
  const result: PorcelainResult = { branch: '', onBranch: false, hasCommits: false, ahead: 0, behind: 0 };
  const stats: FileStats = { modified: 0, added: 0, deleted: 0, untracked: 0, trackedFiles: [] };
  let oid = '';
  let head = '';
  let entries = 0;

  const records = output.split('\0');
  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    if (!record) continue;

    if (record.startsWith('# branch.oid ')) {
      oid = record.slice('# branch.oid '.length);
    } else if (record.startsWith('# branch.head ')) {
      head = record.slice('# branch.head '.length);
    } else if (record.startsWith('# branch.ab ')) {
      const match = /\+(\d+) -(\d+)/.exec(record);
      if (match) {
        result.ahead = Number.parseInt(match[1], 10) || 0;
        result.behind = Number.parseInt(match[2], 10) || 0;
      }
    } else if (record.startsWith('? ')) {
      stats.untracked++;
      entries++;
    } else if (record.startsWith('1 ') || record.startsWith('2 ') || record.startsWith('u ')) {
      const fieldCount = record[0] === '1' ? 8 : record[0] === '2' ? 9 : 10;
      addTrackedEntry(stats, record.slice(2, 4), pathAfterFields(record, fieldCount));
      entries++;
      if (record[0] === '2') i++;
    }
  }

  result.hasCommits = oid !== '' && oid !== '(initial)';
  result.onBranch = head !== '' && head !== '(detached)';
  result.branch = result.onBranch ? head : (result.hasCommits ? oid.slice(0, SHORT_SHA_LENGTH) : '');
  if (entries > 0) result.fileStats = stats;
  return result;
}

function pathAfterFields(record: string, fieldCount: number): string {
  let index = 0;
  for (let n = 0; n < fieldCount && index !== -1; n++) {
    index = record.indexOf(' ', index) + 1;
    if (index === 0) return '';
  }
  return record.slice(index);
}

function addTrackedEntry(stats: FileStats, xy: string, fullPath: string): void {
  const index = xy[0];
  const worktree = xy[1];
  const basename = fullPath.split('/').pop() ?? fullPath;

  if (index === 'A') {
    stats.added++;
    stats.trackedFiles.push({ basename, fullPath, type: 'added' });
  } else if (index === 'D' || worktree === 'D') {
    stats.deleted++;
    stats.trackedFiles.push({ basename, fullPath, type: 'deleted' });
  } else {
    stats.modified++;
    stats.trackedFiles.push({ basename, fullPath, type: 'modified' });
  }
}

/**
 * Parse `git diff --numstat HEAD` output.
 * Returns total line diff and a per-file map.
 */
function parseNumstat(numstatOutput: string): { totalDiff: LineDiff; perFileDiff: Map<string, LineDiff> } {
  const totalDiff: LineDiff = { added: 0, deleted: 0 };
  const perFileDiff = new Map<string, LineDiff>();

  for (const line of numstatOutput.trim().split('\n').filter(Boolean)) {
    const parts = line.split('\t');
    if (parts.length < 3) continue;
    const added = parseInt(parts[0], 10);
    const deleted = parseInt(parts[1], 10);
    const filePath = parts[2];
    if (Number.isNaN(added) || Number.isNaN(deleted)) continue;
    totalDiff.added += added;
    totalDiff.deleted += deleted;
    perFileDiff.set(filePath, { added, deleted });
  }

  return { totalDiff, perFileDiff };
}

function applyLineDiffsToFiles(files: TrackedFile[], perFileDiff: Map<string, LineDiff>): void {
  for (const file of files) {
    const diff = perFileDiff.get(file.fullPath);
    if (diff) {
      file.lineDiff = diff;
    }
  }
}
