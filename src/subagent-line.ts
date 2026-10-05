import { readStdin } from './stdin.js';
import { loadConfig } from './config.js';
import type { HudConfig } from './config.js';
import { coloredBar, label, magenta, yellow, green, dim } from './render/colors.js';
import { formatDurationMs, formatTokens, modelLabel, sparkline } from './render/format.js';
import { truncateToWidth } from './render/index.js';

/** One row of the agent panel, as Claude Code sends it to `subagentStatusLine`. */
export interface SubagentTask {
  id: string;
  name?: string;
  type?: string;
  status?: string;
  description?: string;
  label?: string;
  startTime?: number | string;
  model?: string;
  effort?: string | number;
  contextWindowSize?: number;
  tokenCount?: number;
  tokenSamples?: number[];
  cwd?: string;
}

export interface SubagentInput {
  columns?: number;
  tasks?: SubagentTask[];
}

const CONTEXT_BAR_WIDTH = 6;
/** Token deltas over the latest samples: shows whether the agent is still producing. */
const TREND_SAMPLES = 6;
const MIN_TREND_SAMPLES = 3;
const DEFAULT_COLUMNS = 100;
const EPOCH_SECONDS_LIMIT = 1e11;

function tokenTrend(samples: SubagentTask['tokenSamples']): string {
  if (!Array.isArray(samples) || samples.length < MIN_TREND_SAMPLES) return '';
  const recent = samples.slice(-(TREND_SAMPLES + 1)).filter((v) => typeof v === 'number');
  const deltas = recent.slice(1).map((v, i) => Math.max(0, v - recent[i]));
  return deltas.length >= MIN_TREND_SAMPLES - 1 ? sparkline(deltas, deltas.length) : '';
}

/** startTime may arrive as epoch ms, epoch seconds or an ISO string. */
function parseStartMs(value: SubagentTask['startTime']): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value < EPOCH_SECONDS_LIMIT ? value * 1000 : value;
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

function contextSegment(task: SubagentTask, colors: HudConfig['colors']): string {
  const tokens = task.tokenCount;
  if (typeof tokens !== 'number' || tokens <= 0) return '';
  const size = task.contextWindowSize;
  const tokenText = `${formatTokens(tokens)} tok`;
  if (typeof size !== 'number' || size <= 0) return label(tokenText, colors);
  const percent = Math.min(100, Math.round((tokens / size) * 100));
  return `${coloredBar(percent, CONTEXT_BAR_WIDTH, colors)} ${percent}% ${label(tokenText, colors)}`;
}

/**
 * Row body for one subagent: status, name, model, effort, context use,
 * elapsed time and description, cut to the panel width.
 */
export function renderSubagentRow(task: SubagentTask, columns: number, config: HudConfig, nowMs: number): string {
  const colors = config.colors;
  const isRunning = (task.status ?? 'running') === 'running';
  // Claude Code 2.1.289 sends no `name` and a generic `type` (local_agent):
  // the task description is the useful title, `label` the current activity.
  const title = task.name || task.description || task.type || task.label || 'agent';
  const parts: string[] = [
    `${isRunning ? yellow('◐') : green('✓')} ${magenta(title)}`,
  ];

  const model = task.model ? (task.model.startsWith('claude-') ? modelLabel(task.model) : task.model) : '';
  if (model) parts.push(label(`[${model}]`, colors));
  if (task.effort !== undefined && task.effort !== '') parts.push(dim(String(task.effort)));

  const context = contextSegment(task, colors);
  if (context) parts.push(context);
  const trend = isRunning ? tokenTrend(task.tokenSamples) : '';
  if (trend) parts.push(dim(trend));

  // Finished tasks carry no end time, so a clock would keep counting: show it only while running.
  const startMs = parseStartMs(task.startTime);
  if (isRunning && startMs !== null) parts.push(label(formatDurationMs(Math.max(0, nowMs - startMs)), colors));

  let row = parts.join(' ');
  const detail = [task.label, task.description].find((text) => text && text !== title);
  if (detail) row += label(`: ${detail}`, colors);
  return truncateToWidth(row, columns);
}

/** One JSON line per task, in the `{ id, content }` shape Claude Code reads back. */
export function renderSubagentLines(input: SubagentInput, config: HudConfig, nowMs: number): string[] {
  const columns = typeof input.columns === 'number' && input.columns > 0 ? input.columns : DEFAULT_COLUMNS;
  const tasks = Array.isArray(input.tasks) ? input.tasks : [];
  return tasks
    .filter((task) => typeof task?.id === 'string' && task.id)
    .map((task) => JSON.stringify({ id: task.id, content: renderSubagentRow(task, columns, config, nowMs) }));
}

export async function mainSubagents(): Promise<void> {
  try {
    const input = (await readStdin()) as SubagentInput | null;
    if (!input) return;
    const lines = renderSubagentLines(input, await loadConfig(), Date.now());
    if (lines.length > 0) console.log(lines.join('\n'));
  } catch {
    // Printing nothing keeps Claude Code's default rows.
  }
}
