import type { RenderContext, AgentEntry } from '../types.js';
import { yellow, green, magenta, label } from './colors.js';
import { modelLabel, formatDurationMs } from './format.js';

const MAX_RECENT_COMPLETED = 2;
const MAX_AGENTS_SHOWN = 3;
/** A background agent whose notification never arrived (session killed) is not shown forever. */
const STALE_RUNNING_AGENT_MS = 6 * 60 * 60 * 1000;
/** Finished agents stay visible this long, then make room. */
const COMPLETED_AGENT_LINGER_MS = 10 * 60 * 1000;

export function renderAgentsLine(ctx: RenderContext): string | null {
  const { agents } = ctx.transcript;
  const colors = ctx.config?.colors;

  const now = Date.now();
  const runningAgents = agents.filter(
    (a) => a.status === 'running' && now - a.startTime.getTime() < STALE_RUNNING_AGENT_MS,
  );
  const recentCompleted = agents
    .filter((a) => a.status === 'completed' && now - (a.endTime ?? a.startTime).getTime() < COMPLETED_AGENT_LINGER_MS)
    .slice(-MAX_RECENT_COMPLETED);

  const seen = new Set<string>();
  const toShow = [...runningAgents, ...recentCompleted]
    .filter((a) => {
      if (seen.has(a.id)) return false;
      seen.add(a.id);
      return true;
    })
    .slice(-MAX_AGENTS_SHOWN);

  if (toShow.length === 0) {
    return null;
  }

  const lines: string[] = [];
  for (const agent of toShow) {
    lines.push(formatAgent(agent, colors));
  }
  return lines.join('\n');
}

function getStatusIcon(
  status: AgentEntry['status']
): string {
  switch (status) {
    case 'running':
      return yellow('◐');
    case 'completed':
    default:
      return green('✓');
  }
}

function formatAgent(
  agent: AgentEntry,
  colors?: RenderContext['config']['colors']
): string {
  const statusIcon = getStatusIcon(agent.status);
  const type = magenta(agent.type);
  // Resolved ids (claude-opus-5-5[1m]) get a short label; aliases (haiku) stay as typed.
  const modelText = agent.model?.startsWith('claude-') ? modelLabel(agent.model) : agent.model;
  const model = modelText ? label(`[${modelText}]`, colors) : '';
  const desc = agent.description
    ? label(`: ${truncateDesc(agent.description)}`, colors)
    : '';
  const elapsed = formatElapsed(agent);

  return `${statusIcon} ${type}${model ? ` ${model}` : ''}${desc} ${label(`(${elapsed})`, colors)}`;
}

function truncateDesc(desc: string, maxLen: number = 40): string {
  if (desc.length <= maxLen) return desc;
  return desc.slice(0, maxLen - 3) + '...';
}

function formatElapsed(agent: AgentEntry): string {
  const now = Date.now();
  const start = agent.startTime.getTime();
  const end = agent.endTime?.getTime() ?? now;
  return formatDurationMs(Math.max(0, end - start));
}
