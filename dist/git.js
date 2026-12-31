import * as path from 'node:path';
import { promisify } from 'node:util';
import { sanitizeText } from './utils/sanitize.js';
const STATUS_TIMEOUT_MS = 1000;
const NUMSTAT_TIMEOUT_MS = 2000;
const SHORT_SHA_LENGTH = 7;
/**
 * The HUD runs git in whatever folder the session is in, and a cloned or
 * unpacked repo brings its own config, where several keys are commands git
 * runs. Nothing a repo defines may execute just because the HUD looked at it:
 *
 * - no network: a missing object would make git fetch it, through the repo's
 *   `core.sshCommand` (GIT_NO_LAZY_FETCH; older git obeys GIT_ALLOW_PROTOCOL);
 * - `core.fsmonitor` and the repo's own filter drivers: see `safeConfigArgs`;
 * - submodules carry a config of their own: `--ignore-submodules=dirty` keeps
 *   git from running inside them;
 * - `diff-index` never writes the index, so no hook fires, and external diff
 *   and textconv commands are turned off;
 * - git starts from node's own folder and enters the repo with `-C`: Windows
 *   (and a PATH holding ".") looks for `git` in the starting folder first, so
 *   a repo could ship its own `git.exe`.
 */
async function runGit(cwd, args, timeout) {
    // Loaded on use: most renders take the status from the cache and spawn nothing.
    const { execFile } = await import('node:child_process');
    const env = { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none' };
    return promisify(execFile)('git', ['-C', path.resolve(cwd), ...args], {
        cwd: path.dirname(process.execPath),
        timeout,
        encoding: 'utf8',
        windowsHide: true,
        env,
    });
}
/** Config scopes the user controls; anything else (local, worktree) comes with the repo. */
const USER_CONFIG_SCOPES = new Set(['system', 'global', 'command']);
const FILTER_COMMAND_KEY = /^filter\.(.*)\.(?:clean|smudge|process)$/s;
/**
 * `-c` arguments that switch off the commands a repo can hook into status and
 * diff. Filters from the user's own config (git-lfs) keep working. Throws when
 * a driver cannot be switched off, so callers never run git unprotected.
 */
async function safeConfigArgs(cwd) {
    const { stdout } = await runGit(cwd, ['config', '--list', '--name-only', '--show-scope', '-z'], STATUS_TIMEOUT_MS);
    const drivers = new Set();
    const fields = stdout.split('\0');
    for (let i = 0; i + 1 < fields.length; i += 2) {
        const driver = FILTER_COMMAND_KEY.exec(fields[i + 1])?.[1];
        if (driver !== undefined && !USER_CONFIG_SCOPES.has(fields[i]))
            drivers.add(driver);
    }
    // Empty rather than "false": before git 2.36 the value is a command name.
    const args = ['-c', 'core.fsmonitor='];
    for (const driver of drivers) {
        // `-c` splits at the first "=", and undecodable bytes would name another driver.
        if (driver.includes('=') || driver.includes('\ufffd')) {
            throw new Error('repo filter driver cannot be overridden');
        }
        for (const command of ['clean', 'smudge', 'process']) {
            args.push('-c', `filter.${driver}.${command}=`);
        }
        args.push('-c', `filter.${driver}.required=false`);
    }
    return args;
}
/**
 * One `git status --porcelain=v2 --branch` call yields branch, ahead/behind and
 * file states, replacing the former rev-parse + status + rev-list chain. It also
 * works on an unborn branch (fresh `git init`), where `rev-parse HEAD` fails.
 */
export async function getGitStatus(cwd, options = {}) {
    if (!cwd)
        return null;
    const repoUrl = repoBaseUrl(options.repo);
    const remotePromise = repoUrl ? Promise.resolve(repoUrl) : readOriginBaseUrl(cwd);
    let safeConfig;
    let statusOut;
    try {
        safeConfig = await safeConfigArgs(cwd);
        ({ stdout: statusOut } = await runGit(cwd, [...safeConfig, '--no-optional-locks', 'status', '--porcelain=v2', '--branch', '-z', '--ignore-submodules=dirty'], STATUS_TIMEOUT_MS));
    }
    catch {
        // Slow or locked status (large repo, AV scan), or a repo whose commands
        // cannot be switched off: keep the branch visible.
        return branchOnlyStatus(cwd, remotePromise);
    }
    const parsed = parsePorcelainV2(statusOut);
    if (!parsed.branch)
        return null;
    const isDirty = parsed.fileStats !== undefined;
    let lineDiff;
    if (isDirty && (options.numstat ?? true) && parsed.hasCommits) {
        lineDiff = await readLineDiffs(cwd, safeConfig, parsed.fileStats);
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
async function branchOnlyStatus(cwd, remotePromise) {
    try {
        const { stdout } = await runGit(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'], STATUS_TIMEOUT_MS);
        const branch = sanitizeText(stdout.trim());
        if (!branch)
            return null;
        const baseUrl = await remotePromise;
        const branchUrl = baseUrl && branch !== 'HEAD' ? `${baseUrl}/tree/${branch}` : undefined;
        return { branch, isDirty: false, ahead: 0, behind: 0, branchUrl, partial: true };
    }
    catch {
        return null;
    }
}
function repoBaseUrl(repo) {
    if (!repo?.host || !repo.owner || !repo.name)
        return null;
    return `https://${repo.host}/${repo.owner}/${repo.name}`;
}
async function readOriginBaseUrl(cwd) {
    try {
        const { stdout } = await runGit(cwd, ['remote', 'get-url', 'origin'], STATUS_TIMEOUT_MS);
        const httpsBase = stdout.trim()
            .replace(/^git@([^:]+):/, 'https://$1/')
            .replace(/\.git$/, '');
        return httpsBase.startsWith('https://') ? httpsBase : null;
    }
    catch {
        return null;
    }
}
async function readLineDiffs(cwd, safeConfig, fileStats) {
    try {
        const { stdout } = await runGit(cwd, [
            ...safeConfig, 'diff-index', '--numstat', '-z', '-M',
            '--ignore-submodules=dirty', '--no-ext-diff', '--no-textconv', 'HEAD', '--',
        ], NUMSTAT_TIMEOUT_MS);
        const { totalDiff, perFileDiff } = parseNumstat(stdout);
        applyLineDiffsToFiles(fileStats.trackedFiles, perFileDiff);
        return totalDiff;
    }
    catch {
        return undefined;
    }
}
/**
 * Parse `git status --porcelain=v2 --branch -z`. Records are NUL-separated;
 * a rename/copy record (type 2) is followed by one extra record holding the
 * original path.
 */
export function parsePorcelainV2(output) {
    const result = { branch: '', onBranch: false, hasCommits: false, ahead: 0, behind: 0 };
    const stats = { modified: 0, added: 0, deleted: 0, untracked: 0, trackedFiles: [] };
    let oid = '';
    let head = '';
    let entries = 0;
    const records = output.split('\0');
    for (let i = 0; i < records.length; i++) {
        const record = records[i];
        if (!record)
            continue;
        if (record.startsWith('# branch.oid ')) {
            oid = record.slice('# branch.oid '.length);
        }
        else if (record.startsWith('# branch.head ')) {
            head = record.slice('# branch.head '.length);
        }
        else if (record.startsWith('# branch.ab ')) {
            const match = /\+(\d+) -(\d+)/.exec(record);
            if (match) {
                result.ahead = Number.parseInt(match[1], 10) || 0;
                result.behind = Number.parseInt(match[2], 10) || 0;
            }
        }
        else if (record.startsWith('? ')) {
            stats.untracked++;
            entries++;
        }
        else if (record.startsWith('1 ') || record.startsWith('2 ') || record.startsWith('u ')) {
            const fieldCount = record[0] === '1' ? 8 : record[0] === '2' ? 9 : 10;
            addTrackedEntry(stats, record.slice(2, 4), pathAfterFields(record, fieldCount));
            entries++;
            if (record[0] === '2')
                i++;
        }
    }
    result.hasCommits = oid !== '' && oid !== '(initial)';
    result.onBranch = head !== '' && head !== '(detached)';
    result.branch = result.onBranch ? sanitizeText(head) : (result.hasCommits ? oid.slice(0, SHORT_SHA_LENGTH) : '');
    if (entries > 0)
        result.fileStats = stats;
    return result;
}
function pathAfterFields(record, fieldCount) {
    let index = 0;
    for (let n = 0; n < fieldCount && index !== -1; n++) {
        index = record.indexOf(' ', index) + 1;
        if (index === 0)
            return '';
    }
    return record.slice(index);
}
function addTrackedEntry(stats, xy, fullPath) {
    const index = xy[0];
    const worktree = xy[1];
    // Only the basename is printed; fullPath stays exact to stat and link the file.
    const basename = sanitizeText(fullPath.split('/').pop() ?? fullPath);
    // Worktree 'A' is `git add -N`: a new file announced to git but not staged.
    if (index === 'A' || worktree === 'A') {
        stats.added++;
        stats.trackedFiles.push({ basename, fullPath, type: 'added' });
    }
    else if (index === 'D' || worktree === 'D') {
        stats.deleted++;
        stats.trackedFiles.push({ basename, fullPath, type: 'deleted' });
    }
    else {
        stats.modified++;
        stats.trackedFiles.push({ basename, fullPath, type: 'modified' });
    }
}
/**
 * Parse `git diff-index --numstat -z` output into a total and a per-file map.
 * Records are NUL-separated, so paths arrive unquoted; a rename leaves its
 * path field empty and puts the old and new paths in the next two records.
 */
function parseNumstat(numstatOutput) {
    const totalDiff = { added: 0, deleted: 0 };
    const perFileDiff = new Map();
    const records = numstatOutput.split('\0');
    for (let i = 0; i < records.length; i++) {
        const match = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(records[i]);
        if (!match)
            continue;
        const added = parseInt(match[1], 10);
        const deleted = parseInt(match[2], 10);
        let filePath = match[3];
        if (!filePath) {
            filePath = records[i + 2] ?? '';
            i += 2;
        }
        if (Number.isNaN(added) || Number.isNaN(deleted))
            continue;
        totalDiff.added += added;
        totalDiff.deleted += deleted;
        perFileDiff.set(filePath, { added, deleted });
    }
    return { totalDiff, perFileDiff };
}
function applyLineDiffsToFiles(files, perFileDiff) {
    for (const file of files) {
        const diff = perFileDiff.get(file.fullPath);
        if (diff) {
            file.lineDiff = diff;
        }
    }
}
//# sourceMappingURL=git.js.map