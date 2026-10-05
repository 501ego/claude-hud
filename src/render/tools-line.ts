import type { RenderContext } from '../types.js';
import { yellow, cyan, label, tools as toolsColor } from './colors.js';

export function renderToolsLine(ctx: RenderContext): string | null {
  const { tools } = ctx.transcript;
  const colors = ctx.config?.colors;

  if (tools.length === 0) {
    return null;
  }

  const parts: string[] = [];

  const runningTools = tools.filter((t) => t.status === 'running');
  const completedTools = tools.filter((t) => t.status === 'completed' || t.status === 'error');

  for (const tool of runningTools.slice(-2)) {
    const target = tool.target ? formatTarget(tool.name, tool.target) : '';
    parts.push(`${yellow('◐')} ${cyan(tool.name)}${target ? label(`: ${target}`, colors) : ''}`);
  }

  const toolCounts = new Map<string, number>();
  for (const tool of completedTools) {
    const count = toolCounts.get(tool.name) ?? 0;
    toolCounts.set(tool.name, count + 1);
  }

  const sortedTools = Array.from(toolCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4);

  const completedParts: string[] = [];
  for (const [name, count] of sortedTools) {
    completedParts.push(`${toolsColor(name, colors)}${label(`× ${count}`, colors)}`);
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
