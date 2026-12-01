import type { GitStatus } from '../git.js';
/** mtimes of the files git rewrites on stage, commit, checkout and reset; null outside a repo. */
export declare function gitStamp(cwd: string): string | null;
export declare function getGitStatusCached(cwd: string | undefined, fetcher: (cwd?: string) => Promise<GitStatus | null>, now?: () => number): Promise<GitStatus | null>;
//# sourceMappingURL=git-cache.d.ts.map