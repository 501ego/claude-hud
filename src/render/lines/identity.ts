import type { RenderContext } from "../../types.js";
import { getContextPercent, getBufferedPercent } from "../../stdin.js";
import { coloredBar, coloredBarWithMarker, label, getContextColor, warning, critical, RESET } from "../colors.js";
import { getAdaptiveBarWidth } from "../../utils/terminal.js";
import { formatTokens, formatContextValue, formatMinutes } from "../format.js";
import { AUTOCOMPACT_BUFFER_PERCENT } from "../../constants.js";
import { buildCacheGlyph } from "../session-line.js";

const DEBUG =
  process.env.DEBUG?.includes("claude-hud") || process.env.DEBUG === "*";

const COMPACT_WARNING_MIN = 15;
const COMPACT_CRITICAL_MIN = 5;
/** Warn this long before a warm prompt cache expires: reply now or pay the re-cache. */
const CACHE_EXPIRY_WARN_SEC = 120;

/** "cache 1m" while a warm prompt cache is about to expire, else null. */
export function formatCacheExpiry(ctx: RenderContext, nowMs: number): string | null {
  const cache = ctx.stdin.prompt_cache;
  if (!cache?.warm || typeof cache.expires_at !== 'number') return null;
  const remainingSec = cache.expires_at - nowMs / 1000;
  if (remainingSec <= 0 || remainingSec > CACHE_EXPIRY_WARN_SEC) return null;
  return remainingSec < 60 ? `cache ${Math.ceil(remainingSec)}s` : `cache ${Math.ceil(remainingSec / 60)}m`;
}

export function renderIdentityLine(ctx: RenderContext): string {
  const rawPercent = getContextPercent(ctx.stdin);
  const bufferedPercent = getBufferedPercent(ctx.stdin);
  const autocompactMode = ctx.config?.display?.autocompactBuffer ?? "enabled";
  const percent = autocompactMode === "disabled" ? rawPercent : bufferedPercent;
  const colors = ctx.config?.colors;

  if (DEBUG && autocompactMode === "disabled") {
    console.error(
      `[claude-hud:context] autocompactBuffer=disabled, showing raw ${rawPercent}% (buffered would be ${bufferedPercent}%)`,
    );
  }

  const display = ctx.config?.display;
  const contextValueMode = display?.contextValue ?? "percent";
  const contextValue = formatContextValue(ctx, percent, contextValueMode);
  const cacheGlyph = buildCacheGlyph(ctx, display?.showCacheGlyph === true);
  const contextValueDisplay = `${getContextColor(percent, colors)}${contextValue}${RESET}${cacheGlyph}`;

  const barWidth = getAdaptiveBarWidth(ctx.terminalWidth);
  const markerPercent = (1 - AUTOCOMPACT_BUFFER_PERCENT) * 100;
  const contextBar = display?.showAutocompactMarker === true
    ? coloredBarWithMarker(rawPercent, barWidth, markerPercent, undefined, colors)
    : coloredBar(percent, barWidth, colors);
  let line =
    display?.showContextBar !== false && percent >= (display?.contextBarFrom ?? 0)
      ? `${label('Context', colors)} ${contextBar} ${contextValueDisplay}`
      : `${label('Context', colors)} ${contextValueDisplay}`;

  if (
    display?.showCompactEta !== false
    && ctx.compactEtaMin != null
    && ctx.compactEtaMin >= 0
    && ctx.compactEtaMin <= 120
  ) {
    const etaText = ` compact in ~${formatMinutes(ctx.compactEtaMin)}`;
    line += ctx.compactEtaMin <= COMPACT_CRITICAL_MIN
      ? critical(etaText, colors)
      : ctx.compactEtaMin <= COMPACT_WARNING_MIN ? warning(etaText, colors) : label(etaText, colors);
  }

  const cacheExpiry = formatCacheExpiry(ctx, Date.now());
  if (display?.showCacheGlyph === true && cacheExpiry) {
    line += warning(` ${cacheExpiry}`, colors);
  }

  if (display?.showTokenBreakdown !== false && percent >= 85) {
    const usage = ctx.stdin.context_window?.current_usage;
    if (usage) {
      const input = formatTokens(usage.input_tokens ?? 0);
      const cache = formatTokens(
        (usage.cache_creation_input_tokens ?? 0) +
          (usage.cache_read_input_tokens ?? 0),
      );
      line += label(` (in: ${input}, cache: ${cache})`, colors);
    }
  }

  return line;
}
