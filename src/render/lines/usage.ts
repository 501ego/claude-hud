import type { RenderContext, SpendLimitData } from "../../types.js";
import { isLimitReached } from "../../types.js";
import { getProviderLabel } from "../../stdin.js";
import { critical, label } from "../colors.js";

/** Other sessions draw on the same quota; worth saying from two upward. */
const MIN_SESSIONS_SHOWN = 2;
import { getAdaptiveBarWidth } from "../../utils/terminal.js";
import { formatResetTime, formatUsagePercent, formatUsageWindowPart } from "../format.js";

export function renderUsageLine(ctx: RenderContext): string | null {
  const quota = renderQuotaWindows(ctx);
  const sessions = quota && (ctx.activeSessions ?? 0) >= MIN_SESSIONS_SHOWN
    ? label(`${ctx.activeSessions} sessions`, ctx.config?.colors)
    : null;
  const windows = [quota, sessions].filter(Boolean).join(" │ ") || null;
  const spend = ctx.config?.display?.showUsage === false || !ctx.usageData?.spend
    ? null
    : formatSpendPart(ctx, ctx.usageData.spend);
  if (windows && spend) return `${windows} │ ${spend}`;
  return windows ?? spend;
}

/** Gateway spend limit: bar + percent (may pass 100) + "$used/$limit" when known. */
function formatSpendPart(ctx: RenderContext, spend: SpendLimitData): string {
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
  if (spend.usedUsd === null || spend.limitUsd === null) return part;
  return `${part} ${label(`$${Math.round(spend.usedUsd)}/$${Math.round(spend.limitUsd)}`, colors)}`;
}

function renderQuotaWindows(ctx: RenderContext): string | null {
  const display = ctx.config?.display;
  const colors = ctx.config?.colors;

  if (display?.showUsage === false) return null;
  if (!ctx.usageData) return null;
  if (getProviderLabel(ctx.stdin)) return null;

  if (isLimitReached(ctx.usageData)) {
    const resetTime =
      ctx.usageData.fiveHour === 100
        ? formatResetTime(ctx.usageData.fiveHourResetAt)
        : formatResetTime(ctx.usageData.sevenDayResetAt);
    return critical(`⚠ Limit reached${resetTime ? ` (resets ${resetTime})` : ""}`, colors);
  }

  const fiveHour = ctx.usageData.fiveHour;
  const sevenDay = ctx.usageData.sevenDay;
  // Each window has its own bar: 5h shows from usageThreshold, weekly from sevenDayThreshold.
  const showFiveHour = fiveHour !== null && fiveHour >= (display?.usageThreshold ?? 0);
  // Without a 5h window the weekly one is the only quota signal, so it always shows.
  const showSevenDay = sevenDay !== null && (fiveHour === null || sevenDay >= (display?.sevenDayThreshold ?? 80));

  const usageBarEnabled = display?.usageBarEnabled ?? true;
  const barWidth = Math.min(getAdaptiveBarWidth(ctx.terminalWidth), 8);
  const windowPart = (label: string, percent: number | null, resetAt: Date | null): string =>
    formatUsageWindowPart({ label, percent, resetAt, colors, usageBarEnabled, barWidth, forceLabel: true });

  const parts: string[] = [];
  if (showFiveHour) {
    parts.push(windowPart("[5h]", fiveHour, ctx.usageData.fiveHourResetAt));
  } else if (fiveHour !== null) {
    // Below its threshold the 5h window stays readable, just without bar and reset.
    parts.push(`${label("5h", colors)} ${formatUsagePercent(fiveHour, colors)}`);
  }
  if (showSevenDay) parts.push(windowPart("[wk]", sevenDay, ctx.usageData.sevenDayResetAt));
  return parts.length > 0 ? parts.join(" \u2502 ") : null;
}
