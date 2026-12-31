import { label, burnHeatColor, critical, warning, green, red, RESET } from '../colors.js';
import { estimateCostFromTokens, isRateKnown, getReportedCost } from '../../pricing.js';
import { formatMinutes, modelLabel, sparkline } from '../format.js';
/** At or under this many minutes the quota forecast turns from warning to critical. */
const LIMIT_CRITICAL_MIN = 15;
/** Below this session length a per-hour rate is mostly noise. */
const MIN_RATE_DURATION_MS = 10 * 60 * 1000;
const MS_PER_HOUR = 60 * 60 * 1000;
/** "$31/h" from the reported cost and session wall time, once the session is long enough. */
function formatSpendRate(cost, durationMs) {
    if (typeof durationMs !== 'number' || durationMs < MIN_RATE_DURATION_MS)
        return '';
    return `$${Math.round(cost / (durationMs / MS_PER_HOUR))}/h`;
}
/** "$3.21 · $8/h": the stdin session cost, with the spend rate once the session is long enough. */
function formatReportedCost(cost, ctx, colors) {
    const rate = formatSpendRate(cost, ctx.stdin?.cost?.total_duration_ms);
    return `$${cost.toFixed(2)}${rate ? label(` · ${rate}`, colors) : ''}`;
}
/** Whether the transcript has parsed any Claude tokens to show next to the cost. */
function hasTranscriptTokens(ctx) {
    const usage = ctx.transcript.modelUsage;
    if (!usage)
        return false;
    return Object.entries(usage).some(([id, st]) => /claude/i.test(id) && st.inputTokens + st.outputTokens > 0);
}
function formatTokenCount(total) {
    if (total >= 1_000_000)
        return `${(total / 1_000_000).toFixed(1)}M`;
    if (total >= 1_000)
        return `${(total / 1_000).toFixed(1)}k`;
    return `${total}`;
}
export function renderSessionStatsLine(ctx) {
    const display = ctx.config?.display;
    const colors = ctx.config?.colors;
    const parts = [];
    const sessionName = ctx.stdin?.session_name ?? ctx.transcript.sessionName;
    if (display?.showSessionName === true && sessionName) {
        parts.push(truncateName(sessionName, ctx.terminalWidth));
    }
    if (display?.showDuration !== false && ctx.sessionDuration) {
        parts.push(ctx.sessionDuration);
    }
    if (display?.showUsageForecast !== false
        && ctx.fiveHourExhaustMin != null
        && ctx.fiveHourExhaustMin >= 0) {
        const limitText = `limit in ~${formatMinutes(ctx.fiveHourExhaustMin)}`;
        parts.push(ctx.fiveHourExhaustMin <= LIMIT_CRITICAL_MIN ? critical(limitText, colors) : warning(limitText, colors));
    }
    // Claude Code's own session cost wins over the token-based estimate.
    const reported = display?.showCost === true ? getReportedCost(ctx.stdin) : null;
    const costShownFromStdin = reported !== null && !hasTranscriptTokens(ctx);
    if (costShownFromStdin) {
        // No per-model tokens parsed yet: the reported cost alone is still the truth.
        parts.push(formatReportedCost(reported, ctx, colors));
    }
    if (display?.showCost === true && ctx.transcript.modelUsage && !costShownFromStdin) {
        const usage = ctx.transcript.modelUsage;
        const ids = Object.keys(usage).filter(id => /claude/i.test(id));
        // One model is already in the badge; "via" only earns its place with several.
        const models = [...new Set(ids.map(modelLabel))];
        if (models.length > 1) {
            parts.push(`${label('via', colors)} ${models.join(', ')}`);
        }
        let totalTokens = 0;
        let totalCost = 0;
        let costKnown = false;
        let rateUncertain = false;
        for (const id of ids) {
            const st = usage[id];
            totalTokens += st.inputTokens + st.outputTokens;
            const cost = estimateCostFromTokens(id, st.inputTokens, st.outputTokens, st.cacheReadTokens, st.cacheCreationTokens, st.cacheCreation1hTokens);
            if (cost !== null) {
                totalCost += cost;
                costKnown = true;
                if (!isRateKnown(id))
                    rateUncertain = true;
            }
        }
        if (totalTokens > 0) {
            const tokStr = formatTokenCount(totalTokens);
            const tokDisplay = display?.showBurnHeat === true && ctx.burnRate != null
                ? `${burnHeatColor(ctx.burnRate, colors)}${tokStr}${RESET}`
                : tokStr;
            const costStr = reported !== null
                ? ` ${formatReportedCost(reported, ctx, colors)}`
                : costKnown ? ` ≈ ${rateUncertain ? '~$' : '$'}${totalCost.toFixed(2)}` : '';
            const sparkPart = display?.showSparkline === true && ctx.burnTrend != null && ctx.burnTrend.length > 0
                ? ` ${sparkline(ctx.burnTrend)}`
                : '';
            // The cost already summarizes consumption; raw tokens only when no cost is known.
            parts.push(costStr ? `${costStr.trimStart()}${sparkPart}` : `${tokDisplay} tok${sparkPart}`);
        }
    }
    if (display?.showLinesChanged === true) {
        const added = ctx.stdin?.cost?.total_lines_added ?? 0;
        const removed = ctx.stdin?.cost?.total_lines_removed ?? 0;
        if (added > 0 || removed > 0) {
            parts.push(`${green(`+${added}`)} ${red(`-${removed}`)}`);
        }
    }
    if (parts.length === 0)
        return null;
    const named = display?.showSessionName === true && Boolean(sessionName);
    return named ? parts.join(' │ ') : `${label('Session', colors)} ${parts.join(' │ ')}`;
}
const MIN_SESSION_NAME = 20;
const MAX_SESSION_NAME = 60;
/** Share of the line the name may take; the rest is duration, tokens and cost. */
const SESSION_NAME_WIDTH_SHARE = 0.3;
function truncateName(name, terminalWidth) {
    const budget = terminalWidth > 0
        ? Math.min(MAX_SESSION_NAME, Math.max(MIN_SESSION_NAME, Math.floor(terminalWidth * SESSION_NAME_WIDTH_SHARE)))
        : MIN_SESSION_NAME;
    return name.length <= budget ? name : `${name.slice(0, budget - 1)}…`;
}
//# sourceMappingURL=session.js.map