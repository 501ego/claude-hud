import type { RenderContext } from '../types.js';
import { getTotalTokens } from '../stdin.js';
import { critical, dim, label, warning, getQuotaColor, quotaBrailleBar, RESET } from './colors.js';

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

const HOUR_MS = 60 * 60 * 1000;
export const FIVE_HOUR_WINDOW_MS = 5 * HOUR_MS;
export const SEVEN_DAY_WINDOW_MS = 7 * 24 * HOUR_MS;

/** With less use or less time behind it, a projection is mostly noise. */
const PACE_MIN_PERCENT = 10;
const PACE_MIN_ELAPSED_RATIO = 0.1;
/** From here the window is expected to end close to its limit. */
export const PACE_WARNING_PERCENT = 90;
const PACE_LIMIT_PERCENT = 100;
const PACE_MAX_SHOWN = 200;

/**
 * Percent a quota window would reach at its reset if usage kept the average
 * pace it has had since the window opened. Null when it is too early to tell.
 */
export function projectWindowPercent(
  percent: number | null,
  resetAt: Date | null,
  windowMs: number,
  now: number = Date.now(),
): number | null {
  if (percent === null || percent < PACE_MIN_PERCENT || !resetAt) return null;
  const remainingMs = resetAt.getTime() - now;
  const elapsedRatio = 1 - remainingMs / windowMs;
  if (remainingMs <= 0 || elapsedRatio < PACE_MIN_ELAPSED_RATIO) return null;
  return Math.round(percent / elapsedRatio);
}

/** " → 120%": dim while there is room, amber near the limit, red past it. */
export function formatPace(projected: number | null, colors?: RenderContext['config']['colors']): string {
  if (projected === null) return '';
  const text = `→ ${projected > PACE_MAX_SHOWN ? `${PACE_MAX_SHOWN}%+` : `${projected}%`}`;
  if (projected > PACE_LIMIT_PERCENT) return ` ${critical(text, colors)}`;
  if (projected >= PACE_WARNING_PERCENT) return ` ${warning(text, colors)}`;
  return ` ${dim(text)}`;
}

const MAX_FAILED_MCP_SHOWN = 2;
const MAX_MCP_NAME = 20;

/**
 * "⚠ github, sentry +1" for the MCP servers Claude Code could not reach, or ''
 * when there are none or the option is off. `prefixed` adds the word MCP, for
 * when no "5 MCPs" count stands next to it.
 */
export function formatMcpFailures(ctx: RenderContext, prefixed: boolean): string {
  const failed = ctx.config?.display?.showMcpFailures === true ? ctx.transcript.failedMcpServers ?? [] : [];
  if (failed.length === 0) return '';
  const names = failed.slice(0, MAX_FAILED_MCP_SHOWN).map((server) => {
    // Connectors from claude.ai all share that prefix; the rest is what tells them apart.
    const name = server.replace(/^claude\.ai /, '');
    return name.length > MAX_MCP_NAME ? `${name.slice(0, MAX_MCP_NAME - 1)}…` : name;
  });
  const hidden = failed.length - names.length;
  return critical(`⚠ ${prefixed ? 'MCP ' : ''}${names.join(', ')}${hidden > 0 ? ` +${hidden}` : ''}`, ctx.config?.colors);
}
