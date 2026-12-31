import type { RenderContext } from '../types.js';
export declare function formatTokens(n: number): string;
export declare function formatContextValue(ctx: RenderContext, percent: number, mode: 'percent' | 'tokens' | 'remaining' | 'both'): string;
/** 'claude-opus-5-5[1m]' -> 'Opus 5.5' (drops the context suffix and date stamp). */
export declare function modelLabel(id: string): string;
/** Block sparkline of `cols` samples; bars scale from zero, so steady values read as height. */
export declare function sparkline(series: number[], cols?: number): string;
/** Elapsed time as <1s, 42s, 5m12s or 1h9m. */
export declare function formatDurationMs(ms: number): string;
export declare function formatMinutes(totalMins: number): string;
export declare function formatResetTime(resetAt: Date | null): string;
export declare function formatUsagePercent(percent: number | null, colors?: RenderContext['config']['colors']): string;
export declare function formatUsageWindowPart({ label: windowLabel, percent, resetAt, colors, usageBarEnabled, barWidth, forceLabel, }: {
    label: string;
    percent: number | null;
    resetAt: Date | null;
    colors?: RenderContext['config']['colors'];
    usageBarEnabled: boolean;
    barWidth: number;
    forceLabel?: boolean;
}): string;
export declare const FIVE_HOUR_WINDOW_MS: number;
export declare const SEVEN_DAY_WINDOW_MS: number;
/** From here the window is expected to end close to its limit. */
export declare const PACE_WARNING_PERCENT = 90;
/**
 * Percent a quota window would reach at its reset if usage kept the average
 * pace it has had since the window opened. Null when it is too early to tell.
 */
export declare function projectWindowPercent(percent: number | null, resetAt: Date | null, windowMs: number, now?: number): number | null;
/** " → 120%": dim while there is room, amber near the limit, red past it. */
export declare function formatPace(projected: number | null, colors?: RenderContext['config']['colors']): string;
/**
 * "⚠ github, sentry +1" for the MCP servers Claude Code could not reach, or ''
 * when there are none or the option is off. `prefixed` adds the word MCP, for
 * when no "5 MCPs" count stands next to it.
 */
export declare function formatMcpFailures(ctx: RenderContext, prefixed: boolean): string;
//# sourceMappingURL=format.d.ts.map