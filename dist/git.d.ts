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
    /** Run `git diff-index --numstat HEAD` for line diffs. Only needed when file stats are shown. */
    numstat?: boolean;
    /** When present, the branch URL is built from it and `git remote` is not spawned. */
    repo?: RepoIdentity | null;
}
/**
 * One `git status --porcelain=v2 --branch` call yields branch, ahead/behind and
 * file states, replacing the former rev-parse + status + rev-list chain. It also
 * works on an unborn branch (fresh `git init`), where `rev-parse HEAD` fails.
 */
export declare function getGitStatus(cwd?: string, options?: GitStatusOptions): Promise<GitStatus | null>;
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
export declare function parsePorcelainV2(output: string): PorcelainResult;
export {};
//# sourceMappingURL=git.d.ts.map