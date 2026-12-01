import { readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { getHudPluginDir, getHomeDir } from '../claude-config-dir.js';
import type { GitStatus } from '../git.js';

/**
 * Spawning git is the most expensive thing a render does (~150 ms of CPU on
 * Windows), so the status lives 30 s. Staging, committing, checkout and reset
 * rewrite `.git/index` or `.git/logs/HEAD`, whose mtimes are part of the key:
 * those show at once. Only unstaged edits and a push/fetch can lag up to the TTL.
 */
const TTL_MS = 30_000;
/** A partial status (git status timed out, likely a loaded machine) is retried sooner. */
const PARTIAL_TTL_MS = 5_000;

interface GitCacheFile {
  cachedAt: number;
  stamp?: string | null;
  status: GitStatus | null;
}

function getGitCachePath(cwd: string): string {
  const hash = createHash('sha256').update(path.resolve(cwd)).digest('hex');
  return path.join(getHudPluginDir(getHomeDir()), 'git-cache', `${hash}.json`);
}

function mtimeOf(file: string): number {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return 0;
  }
}

/** The git dir of the repo containing `cwd` (a linked worktree's `.git` file is followed). */
function findGitDir(cwd: string): string | null {
  let dir = path.resolve(cwd);
  for (;;) {
    const dotGit = path.join(dir, '.git');
    try {
      if (!statSync(dotGit).isFile()) return dotGit;
      const match = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, 'utf8'));
      return match ? path.resolve(dir, match[1].trim()) : null;
    } catch {
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** mtimes of the files git rewrites on stage, commit, checkout and reset; null outside a repo. */
export function gitStamp(cwd: string): string | null {
  const gitDir = findGitDir(cwd);
  if (!gitDir) return null;
  return `${mtimeOf(path.join(gitDir, 'index'))}:${mtimeOf(path.join(gitDir, 'logs', 'HEAD'))}`;
}

export async function getGitStatusCached(
  cwd: string | undefined,
  fetcher: (cwd?: string) => Promise<GitStatus | null>,
  now: () => number = Date.now,
): Promise<GitStatus | null> {
  if (!cwd) return null;

  const stamp = gitStamp(cwd);
  // No .git from cwd up: not a repository, so no git process to spawn.
  if (stamp === null) return null;

  const cachePath = getGitCachePath(cwd);
  try {
    const raw = JSON.parse(readFileSync(cachePath, 'utf8')) as GitCacheFile;
    const ttl = raw.status?.partial ? PARTIAL_TTL_MS : TTL_MS;
    if (typeof raw.cachedAt === 'number' && now() - raw.cachedAt < ttl && raw.stamp === stamp) {
      return raw.status;
    }
  } catch {
  }

  const status = await fetcher(cwd);
  try {
    mkdirSync(path.dirname(cachePath), { recursive: true });
    writeFileSync(cachePath, JSON.stringify({ cachedAt: now(), stamp, status } satisfies GitCacheFile), 'utf8');
  } catch {
    void 0;
  }
  return status;
}
