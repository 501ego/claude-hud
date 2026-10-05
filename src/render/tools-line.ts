import type { RenderContext } from '../types.js';
import { yellow, cyan, red, label, tools as toolsColor } from './colors.js';
import { formatDurationMs } from './format.js';

/** A running tool shows its clock once it has taken this long. */
const SHOW_ELAPSED_AFTER_MS = 3000;

export function renderToolsLine(ctx: RenderContext): string | null {
  const { tools } = ctx.transcript;
  const colors = ctx.config?.colors;

  if (tools.length === 0) {
    return null;
  }

  const parts: string[] = [];

  const runningTools = tools.filter((t) => t.status === 'running');
  const completedTools = tools.filter((t) => t.status === 'completed' || t.status === 'error');

  const now = Date.now();
  for (const tool of runningTools.slice(-2)) {
    const target = tool.target ? formatTarget(tool.name, tool.target) : '';
    const elapsedMs = now - tool.startTime.getTime();
    const elapsed = elapsedMs >= SHOW_ELAPSED_AFTER_MS ? ` ${yellow(formatDurationMs(elapsedMs))}` : '';
    parts.push(`${yellow('◐')} ${cyan(tool.name)}${elapsed}${target ? label(`: ${target}`, colors) : ''}`);
  }

  const toolCounts = new Map<string, number>();
  const errorCounts = new Map<string, number>();
  for (const tool of completedTools) {
    toolCounts.set(tool.name, (toolCounts.get(tool.name) ?? 0) + 1);
    if (tool.status === 'error') errorCounts.set(tool.name, (errorCounts.get(tool.name) ?? 0) + 1);
  }

  const sortedTools = Array.from(toolCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4);

  const completedParts: string[] = [];
  for (const [name, count] of sortedTools) {
    const errors = errorCounts.get(name);
    const errorPart = errors ? ` ${red(`${errors}✗`)}` : '';
    completedParts.push(`${toolsColor(name, colors)}${label(`× ${count}`, colors)}${errorPart}`);
  }

  if (completedParts.length > 0) {
    parts.push(completedParts.join('  '));
  }

  if (parts.length === 0) {
    return null;
  }

  return parts.join('  ');
}

const PATH_TOOLS = new Set(['Read', 'Write', 'Edit']);
const MAX_TARGET = 30;

/** File paths keep their filename; commands and patterns keep their beginning. */
function formatTarget(toolName: string, target: string): string {
  if (PATH_TOOLS.has(toolName)) return truncatePath(target);
  // The transcript already cuts long commands and marks the cut with "...".
  const alreadyCut = target.endsWith('...');
  const oneLine = target.replace(/\s+/g, ' ').replace(/\.\.\.$/, '');
  if (!alreadyCut && oneLine.length <= MAX_TARGET) return oneLine;
  return `${oneLine.slice(0, MAX_TARGET - 1)}…`;
}

function truncatePath(path: string, maxLen: number = 20): string {
  const normalizedPath = path.replace(/\\/g, '/');
  if (normalizedPath.length <= maxLen) return normalizedPath;
  const parts = normalizedPath.split('/');
  const filename = parts.pop() || normalizedPath;

  if (filename.length >= maxLen) {
    return filename.slice(0, maxLen - 3) + '...';
  }

  return '.../' + filename;
}
