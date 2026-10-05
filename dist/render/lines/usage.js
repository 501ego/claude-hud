import { isLimitReached } from "../../types.js";
import { getProviderLabel } from "../../stdin.js";
import { critical, label } from "../colors.js";
/** Other sessions draw on the same quota; worth saying from two upward. */
const MIN_SESSIONS_SHOWN = 2;
import { getAdaptiveBarWidth } from "../../utils/terminal.js";
import { formatResetTime, formatUsageWindowPart } from "../format.js";
export function renderUsageLine(ctx) {
    const quota = renderQuotaWindows(ctx);
    const sessions = quota && (ctx.activeSessions ?? 0) >= MIN_SESSIONS_SHOWN
        ? label(`${ctx.activeSessions} sessions`, ctx.config?.colors)
        : null;
    const windows = [quota, sessions].filter(Boolean).join(" │ ") || null;
    const spend = ctx.config?.display?.showUsage === false || !ctx.usageData?.spend
        ? null
        : formatSpendPart(ctx, ctx.usageData.spend);
    if (windows && spend)
        return `${windows} │ ${spend}`;
    return windows ?? spend;
}
/** Gateway spend limit: bar + percent (may pass 100) + "$used/$limit" when known. */
function formatSpendPart(ctx, spend) {
    const colors = ctx.config?.colors;
    const barWidth = Math.min(getAdaptiveBarWidth(ctx.terminalWidth), 8);
    const part = formatUsageWindowPart({
        label: "[$]",
        percent: spend.percent,
        resetAt: spend.resetAt,
        colors,
        usageBarEnabled: ctx.config?.display?.usageBarEnabled ?? true,
        barWidth,
        forceLabel: true,
    });
    if (spend.usedUsd === null || spend.limitUsd === null)
        return part;
    return `${part} ${label(`$${Math.round(spend.usedUsd)}/$${Math.round(spend.limitUsd)}`, colors)}`;
}
function renderQuotaWindows(ctx) {
    const display = ctx.config?.display;
    const colors = ctx.config?.colors;
    if (display?.showUsage === false)
        return null;
    if (!ctx.usageData)
        return null;
    if (getProviderLabel(ctx.stdin))
        return null;
    if (isLimitReached(ctx.usageData)) {
        const resetTime = ctx.usageData.fiveHour === 100
            ? formatResetTime(ctx.usageData.fiveHourResetAt)
            : formatResetTime(ctx.usageData.sevenDayResetAt);
        return critical(`⚠ Limit reached${resetTime ? ` (resets ${resetTime})` : ""}`, colors);
    }
    const threshold = display?.usageThreshold ?? 0;
    const fiveHour = ctx.usageData.fiveHour;
    const sevenDay = ctx.usageData.sevenDay;
    if (fiveHour === null && sevenDay === null)
        return null;
    const effectiveUsage = Math.max(fiveHour ?? 0, sevenDay ?? 0);
    if (effectiveUsage < threshold)
        return null;
    const usageBarEnabled = display?.usageBarEnabled ?? true;
    const sevenDayThreshold = display?.sevenDayThreshold ?? 80;
    const barWidth = Math.min(getAdaptiveBarWidth(ctx.terminalWidth), 8);
    if (fiveHour === null && sevenDay !== null) {
        const weeklyOnlyPart = formatUsageWindowPart({
            label: '[wk]',
            percent: sevenDay,
            resetAt: ctx.usageData.sevenDayResetAt,
            colors,
            usageBarEnabled,
            barWidth,
            forceLabel: true,
        });
        return weeklyOnlyPart;
    }
    const fiveHourPart = formatUsageWindowPart({
        label: "[5h]",
        percent: fiveHour,
        resetAt: ctx.usageData.fiveHourResetAt,
        colors,
        usageBarEnabled,
        barWidth,
        forceLabel: true,
    });
    if (sevenDay !== null && sevenDay >= sevenDayThreshold) {
        const sevenDayPart = formatUsageWindowPart({
            label: '[wk]',
            percent: sevenDay,
            resetAt: ctx.usageData.sevenDayResetAt,
            colors,
            usageBarEnabled,
            barWidth,
            forceLabel: true,
        });
        return `${fiveHourPart} │ ${sevenDayPart}`;
    }
    return fiveHourPart;
}
//# sourceMappingURL=usage.js.map