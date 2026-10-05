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
//# sourceMappingURL=format.d.ts.map