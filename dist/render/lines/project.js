import * as fs from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { getModelName, formatModelName, getProviderLabel } from '../../stdin.js';
import { sanitizeText } from '../../utils/sanitize.js';
import { git as gitColor, gitBranch as gitBranchColor, warning as warningColor, critical as criticalColor, label, model as modelColor, project as projectColor, red, green, yellow, dim, custom as customColor } from '../colors.js';
function hyperlink(uri, text) {
    const esc = '\x1b';
    const st = '\\';
    return `${esc}]8;;${sanitizeText(uri)}${esc}${st}${text}${esc}]8;;${esc}${st}`;
}
export function renderProjectLine(ctx) {
    const display = ctx.config?.display;
    const colors = ctx.config?.colors;
    const parts = [];
    let projectPart = null;
    if (display?.showProject !== false && ctx.stdin.cwd) {
        const segments = ctx.stdin.cwd.split(/[/\\]/).filter(Boolean);
        const pathLevels = ctx.config?.pathLevels ?? 1;
        const projectPath = segments.length > 0 ? segments.slice(-pathLevels).join('/') : '/';
        const coloredProject = projectColor(sanitizeText(projectPath), colors);
        projectPart = hyperlink(pathToFileURL(ctx.stdin.cwd).href, coloredProject);
    }
    let gitPart = '';
    const gitConfig = ctx.config?.gitStatus;
    const showGit = gitConfig?.enabled ?? true;
    if (showGit && ctx.gitStatus) {
        const branchText = ctx.gitStatus.branch + ((gitConfig?.showDirty ?? true) && ctx.gitStatus.isDirty ? '*' : '');
        // Inside a linked worktree the branch alone does not say which checkout this is.
        const worktree = ctx.stdin.workspace?.git_worktree ?? ctx.stdin.worktree?.name;
        const coloredBranch = gitBranchColor(branchText, colors) + (worktree ? dim(` wt:${worktree}`) : '');
        const linkedBranch = ctx.gitStatus.branchUrl ? hyperlink(ctx.gitStatus.branchUrl, coloredBranch) : coloredBranch;
        const gitInner = [linkedBranch];
        if (gitConfig?.showAheadBehind) {
            if (ctx.gitStatus.ahead > 0)
                gitInner.push(formatAheadCount(ctx.gitStatus.ahead, gitConfig, colors));
            if (ctx.gitStatus.behind > 0)
                gitInner.push(gitBranchColor(`↓ ${ctx.gitStatus.behind}`, colors));
        }
        if (gitConfig?.showFileStats && ctx.gitStatus.lineDiff) {
            const { added, deleted } = ctx.gitStatus.lineDiff;
            const diffParts = [];
            if (added > 0)
                diffParts.push(green(`+${added}`));
            if (deleted > 0)
                diffParts.push(red(`-${deleted}`));
            if (diffParts.length > 0)
                gitInner.push(`[${diffParts.join(' ')}]`);
        }
        gitPart = gitConfig?.compact
            ? gitInner.join(' ')
            : `${gitColor('git:(', colors)}${gitInner.join(' ')}${gitColor(')', colors)}`;
    }
    const prPart = display?.showPr === true ? formatPrBadge(ctx, colors) : '';
    const location = [projectPart, gitPart, prPart].filter(Boolean).join(' ');
    if (location) {
        parts.push(location);
    }
    if (display?.showModel !== false) {
        const currentModel = formatModelName(getModelName(ctx.stdin), ctx.config?.display?.modelFormat, ctx.config?.display?.modelOverride);
        const providerLabel = getProviderLabel(ctx.stdin);
        const currentDisplay = providerLabel ? `${currentModel} | ${providerLabel}` : currentModel;
        let badge = modelColor(`[${currentDisplay}]`, colors);
        if (display?.showEffort === true && ctx.effortLevel) {
            badge += ` ${dim(ctx.effortLevel)}`;
        }
        const modifiers = formatModelModifiers(ctx);
        parts.push(modifiers ? `${badge} ${modifiers}` : badge);
    }
    if (ctx.extraLabel) {
        parts.push(label(ctx.extraLabel, colors));
    }
    const customLine = display?.customLine;
    if (customLine) {
        parts.push(customColor(customLine, colors));
    }
    if (parts.length === 0) {
        return null;
    }
    return parts.join(' \u2502 ');
}
/**
 * Session modes that change how the model runs, shown only when they depart
 * from the default: fast mode on, extended thinking off, a `--agent` persona.
 */
export function formatModelModifiers(ctx) {
    const colors = ctx.config?.colors;
    const mods = [];
    if (ctx.stdin.fast_mode === true)
        mods.push(warningColor('fast', colors));
    if (ctx.stdin.thinking?.enabled === false)
        mods.push(dim('no-think'));
    const agent = ctx.stdin.agent?.name?.trim();
    if (agent)
        mods.push(label(`@${agent}`, colors));
    return mods.join(' ');
}
const PR_REVIEW_GLYPHS = {
    approved: '\u2713',
    changes_requested: '\u2717',
    draft: '\u270e',
};
/** Open PR / GitLab MR for the branch, from stdin `pr` (mirrors the footer badge). */
function formatPrBadge(ctx, colors) {
    const pr = ctx.stdin.pr;
    if (!pr?.number)
        return '';
    const prefix = pr.kind === 'mr' ? '!' : '#';
    const glyph = pr.review_state ? PR_REVIEW_GLYPHS[pr.review_state] ?? '' : '';
    const raw = `${prefix}${pr.number}${glyph ? ` ${glyph}` : ''}`;
    const text = pr.review_state === 'approved' ? green(raw)
        : pr.review_state === 'changes_requested' ? red(raw)
            : pr.review_state === 'draft' ? dim(raw)
                : gitBranchColor(raw, colors);
    return pr.url ? hyperlink(pr.url, text) : text;
}
function formatAheadCount(ahead, gitConfig, colors) {
    const value = `↑ ${ahead}`;
    const criticalThreshold = gitConfig?.pushCriticalThreshold ?? 0;
    const warningThreshold = gitConfig?.pushWarningThreshold ?? 0;
    if (criticalThreshold > 0 && ahead >= criticalThreshold) {
        return criticalColor(value, colors);
    }
    if (warningThreshold > 0 && ahead >= warningThreshold) {
        return warningColor(value, colors);
    }
    return gitBranchColor(value, colors);
}
export function renderGitFilesLine(ctx, terminalWidth = null) {
    const gitConfig = ctx.config?.gitStatus;
    if (!(gitConfig?.showFileStats ?? false))
        return null;
    if (!ctx.gitStatus?.fileStats)
        return null;
    const { trackedFiles, untracked } = ctx.gitStatus.fileStats;
    if (trackedFiles.length === 0 && untracked === 0)
        return null;
    if (terminalWidth !== null && terminalWidth < 60)
        return null;
    const cwd = ctx.stdin.cwd;
    const mtimeOf = (fullPath) => {
        if (!cwd)
            return 0;
        try {
            return fs.statSync(path.join(cwd, fullPath)).mtimeMs;
        }
        catch {
            return 0;
        }
    };
    const sorted = trackedFiles
        .map((file) => ({ file, mtime: mtimeOf(file.fullPath) }))
        .sort((a, b) => b.mtime - a.mtime)
        .map(({ file }) => file);
    const shown = sorted.slice(0, 6);
    const overflow = sorted.length - shown.length;
    const statParts = [];
    for (const trackedFile of shown) {
        const prefix = trackedFile.type === 'added' ? green('+') : trackedFile.type === 'deleted' ? red('-') : yellow('~');
        const coloredName = trackedFile.type === 'added'
            ? green(trackedFile.basename)
            : trackedFile.type === 'deleted'
                ? red(trackedFile.basename)
                : yellow(trackedFile.basename);
        const linkedName = cwd ? hyperlink(pathToFileURL(path.join(cwd, trackedFile.fullPath)).href, coloredName) : coloredName;
        let entry = `${prefix}${linkedName}`;
        if (trackedFile.lineDiff) {
            const diffParts = [];
            if (trackedFile.lineDiff.added > 0)
                diffParts.push(green(`+${trackedFile.lineDiff.added}`));
            if (trackedFile.lineDiff.deleted > 0)
                diffParts.push(red(`-${trackedFile.lineDiff.deleted}`));
            if (diffParts.length > 0) {
                entry += dim(`(${diffParts.join(' ')})`);
            }
        }
        statParts.push(entry);
    }
    if (overflow > 0)
        statParts.push(dim(`+${overflow} more`));
    if (untracked > 0)
        statParts.push(dim(`?${untracked}`));
    return statParts.join('  ');
}
//# sourceMappingURL=project.js.map