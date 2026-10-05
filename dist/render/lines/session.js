import { label, burnHeatColor, critical, warning, green, red, RESET } from '../colors.js';
import { estimateCostFromTokens, isRateKnown, getReportedCost } from '../../pricing.js';
import { formatMinutes, modelLabel } from '../format.js';
const SPARK_LEVELS = ['▁', '▂', '▃', '▄', '▅', '▆', '▇'];
/** At or under this many minutes the quota forecast turns from warning to critical. */
const LIMIT_CRITICAL_MIN = 15;
/** Bars scale from zero, so a steady burn reads as height, not as a flat floor. */
function seriesToSparkline(series) {
    const max = Math.max(...series);
    const normalize = (v) => max <= 0 ? 0 : Math.round((Math.max(0, v) / max) * (SPARK_LEVELS.length - 1));
    const cols = 4;
    const sampled = [];
    for (let i = 0; i < cols; i++) {
        const idx = Math.round((i / (cols - 1)) * (series.length - 1));
        sampled.push(normalize(series[Math.min(idx, series.length - 1)]));
    }
    return sampled.map(l => SPARK_LEVELS[l]).join('');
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
    if (display?.showCost === true && ctx.transcript.modelUsage) {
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
            const cost = estimateCostFromTokens(id, st.inputTokens, st.outputTokens, st.cacheReadTokens, st.cacheCreationTokens);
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
            // Claude Code's own session cost wins over the token-based estimate.
            const reported = getReportedCost(ctx.stdin);
            const costStr = reported !== null
                ? ` $${reported.toFixed(2)}`
                : costKnown ? ` ≈ ${rateUncertain ? '~$' : '$'}${totalCost.toFixed(2)}` : '';
            const sparkline = display?.showSparkline === true && ctx.burnTrend != null && ctx.burnTrend.length > 0
                ? ` ${seriesToSparkline(ctx.burnTrend)}`
                : '';
            parts.push(`${tokDisplay} tok${costStr}${sparkline}`);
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
    return `${label('Session', colors)} ${parts.join(' │ ')}`;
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