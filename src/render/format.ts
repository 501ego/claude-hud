import type { RenderContext } from '../types.js';
import { getTotalTokens } from '../stdin.js';
import { label, getQuotaColor, quotaBrailleBar, RESET } from './colors.js';

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}k`;
  return n.toString();
}

export function formatContextValue(
  ctx: RenderContext,
  percent: number,
  mode: 'percent' | 'tokens' | 'remaining' | 'both',
): string {
  const totalTokens = getTotalTokens(ctx.stdin);
  const size = ctx.stdin.context_window?.context_window_size ?? 0;

  if (mode === 'tokens') {
    return size > 0 ? `${formatTokens(totalTokens)}/${formatTokens(size)}` : formatTokens(totalTokens);
  }
  if (mode === 'both') {
    return size > 0 ? `${percent}% (${formatTokens(totalTokens)}/${formatTokens(size)})` : `${percent}%`;
  }
  if (mode === 'remaining') {
    return `${Math.max(0, 100 - percent)}%`;
  }
  return `${percent}%`;
}

/** 'claude-opus-5-5[1m]' -> 'Opus 5.5' (drops the context suffix and date stamp). */
export function modelLabel(id: string): string {
  return id
    .replace(/\[[^\]]*\]$/, '')
    .replace(/^claude-/, '')
    .replace(/-\d{8}$/, '')
    .replace(/-(\d+)-(\d+)$/, ' $1.$2')
    .replace(/-(\d+)$/, ' $1')
    .replace(/-/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase());
}

const SPARK_LEVELS = ['▁', '▂', '▃', '▄', '▅', '▆', '▇'];

/** Block sparkline of `cols` samples; bars scale from zero, so steady values read as height. */
export function sparkline(series: number[], cols: number = 4): string {
  if (series.length === 0) return '';
  const max = Math.max(...series);
  const level = (v: number): number =>
    max <= 0 ? 0 : Math.round((Math.max(0, v) / max) * (SPARK_LEVELS.length - 1));
  const out: string[] = [];
  for (let i = 0; i < cols; i++) {
    const idx = cols === 1 ? series.length - 1 : Math.round((i / (cols - 1)) * (series.length - 1));
    out.push(SPARK_LEVELS[level(series[idx])]);
  }
  return out.join('');
}

/** Elapsed time as <1s, 42s, 5m12s or 1h9m. */
export function formatDurationMs(ms: number): string {
  if (ms < 1000) return '<1s';
  if (ms < 60_000) return `${Math.round(ms / 1000)}s`;

  const totalSecs = Math.floor(ms / 1000);
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  if (mins < 60) return `${mins}m${secs}s`;

  const hours = Math.floor(mins / 60);
  return `${hours}h${mins % 60}m`;
}

export function formatMinutes(totalMins: number): string {
  const mins = Math.max(0, Math.round(totalMins));
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hours}h${rem}m` : `${hours}h`;
}

export function formatResetTime(resetAt: Date | null): string {
  if (!resetAt) return '';
  const diffMs = resetAt.getTime() - Date.now();
  if (diffMs <= 0) return '';

  const diffMins = Math.ceil(diffMs / 60_000);
  if (diffMins < 60) return `${diffMins}m`;

  const hours = Math.floor(diffMins / 60);
  const mins = diffMins % 60;

  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    return remHours > 0 ? `${days}d${remHours}h` : `${days}d`;
  }

  return mins > 0 ? `${hours}h${mins}m` : `${hours}h`;
}

export function formatUsagePercent(
  percent: number | null,
  colors?: RenderContext['config']['colors'],
): string {
  if (percent === null) return label('--', colors);
  const color = getQuotaColor(percent, colors);
  return `${color}${percent}%${RESET}`;
}

export function formatUsageWindowPart({
  label: windowLabel,
  percent,
  resetAt,
  colors,
  usageBarEnabled,
  barWidth,
  forceLabel = false,
}: {
  label: string;
  percent: number | null;
  resetAt: Date | null;
  colors?: RenderContext['config']['colors'];
  usageBarEnabled: boolean;
  barWidth: number;
  forceLabel?: boolean;
}): string {
  const usageDisplay = formatUsagePercent(percent, colors);
  const reset = formatResetTime(resetAt);
  const styledLabel = label(windowLabel, colors);

  const resetGlyph = reset ? ` ↺ ${reset}` : '';

  if (usageBarEnabled) {
    const body = `${quotaBrailleBar(percent ?? 0, barWidth, colors)} ${usageDisplay}${resetGlyph}`;
    return forceLabel ? `${styledLabel} ${body}` : body;
  }

  return `${styledLabel} ${usageDisplay}${resetGlyph}`;
}
