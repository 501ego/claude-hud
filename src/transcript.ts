import * as fs from 'fs';
import * as path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { createHash } from 'node:crypto';
import { getHudPluginDir, getHomeDir } from './claude-config-dir.js';
import { sanitizeOptional, sanitizeText } from './utils/sanitize.js';
import type { TranscriptData, ToolEntry, AgentEntry, TodoItem, SessionTokenUsage } from './types.js';

interface TokenCounts {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
  /** cache_creation_input_tokens split by TTL. */
  cache_creation?: { ephemeral_1h_input_tokens?: number } | null;
}

interface TokenUsageIteration extends TokenCounts {
  type?: string;
  model?: string;
}

interface TokenUsage extends TokenCounts {
  iterations?: TokenUsageIteration[];
}

interface TranscriptLine {
  timestamp?: string;
  type?: string;
  slug?: string;
  customTitle?: string;
  message?: {
    /** API response id, shared by every line that response was split into. */
    id?: string;
    model?: string;
    content?: ContentBlock[] | string;
    usage?: TokenUsage;
  };
  toolUseResult?: {
    /** Model the subagent actually ran on (Agent tool results). */
    resolvedModel?: string;
    /** Background agent: this result only means "launched". */
    isAsync?: boolean;
  };
  /** queue-operation records carry the queued prompt here. */
  content?: unknown;
  attachment?: {
    type?: string;
    prompt?: unknown;
    /** On `deferred_tools_delta`: every server that is down at that moment. */
    failedMcpServers?: unknown;
  };
}

interface ContentBlock {
  type: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  is_error?: boolean;
}

interface TranscriptFileState {
  mtimeMs: number;
  size: number;
}

interface SerializedToolEntry extends Omit<ToolEntry, 'startTime' | 'endTime'> {
  startTime: string;
  endTime?: string;
}

interface SerializedAgentEntry extends Omit<AgentEntry, 'startTime' | 'endTime'> {
  startTime: string;
  endTime?: string;
}

interface SerializedTranscriptData {
  tools: SerializedToolEntry[];
  agents: SerializedAgentEntry[];
  todos: TodoItem[];
  sessionStart?: string;
  sessionName?: string;
  sessionTokens?: SessionTokenUsage;
  modelUsage?: Record<string, SessionTokenUsage>;
  failedMcpServers?: string[];
}

/**
 * A deleted task keeps its slot: task ids are resolved by creation order, so
 * removing the entry would shift every later one.
 */
interface TrackedTodo extends Omit<TodoItem, 'status'> {
  status: TodoItem['status'] | 'deleted';
}

interface ParseState {
  toolMap: Map<string, ToolEntry>;
  agentMap: Map<string, AgentEntry>;
  latestTodos: TrackedTodo[];
  taskIdToIndex: Map<string, number>;
  latestSlug?: string;
  customTitle?: string;
  sessionStart?: Date;
  sessionTokens: SessionTokenUsage;
  modelUsage: Record<string, SessionTokenUsage>;
  /** What was already counted for the latest responses, by message id. */
  recentUsage: Map<string, SessionTokenUsage[]>;
  failedMcpServers: string[];
}

interface SerializedParseState {
  tools: SerializedToolEntry[];
  agents: SerializedAgentEntry[];
  todos: TrackedTodo[];
  taskIdToIndex: Array<[string, number]>;
  latestSlug?: string;
  customTitle?: string;
  sessionStart?: string;
  sessionTokens: SessionTokenUsage;
  modelUsage: Record<string, SessionTokenUsage>;
  recentUsage: Array<[string, SessionTokenUsage[]]>;
  failedMcpServers: string[];
}

interface TranscriptCacheFile {
  version: number;
  transcriptPath: string;
  transcriptState: TranscriptFileState;
  offset: number;
  /** false: `offset` is only as far as the time budget reached. */
  complete?: boolean;
  state: SerializedParseState;
  data: SerializedTranscriptData;
}

// v3: orphaned running tools are closed by text-only assistant messages.
// v4: agent model comes from toolUseResult.resolvedModel; alias map removed.
// v5: async agents complete on their <task-notification>, not on launch.
// v6: usage counted once per response, 1h cache writes, deleted tasks, clean text.
// v7: MCP servers that failed to connect.
const CACHE_VERSION = 7;
/**
 * Reading a transcript of hundreds of MB from scratch takes longer than a render
 * may last (the launcher gives up at 5 s). Each render reads for this long at
 * most and saves how far it got, so the next ones finish the job.
 */
const PARSE_BUDGET_MS = 1000;
/** Node's default (64 KB) spends a quarter of a long read waiting for the next chunk. */
const READ_CHUNK_BYTES = 1024 * 1024;
const TASK_NOTIFICATION = /<task-notification>([\s\S]*?)<\/task-notification>/g;
const NOTIFICATION_TOOL_USE_ID = /<tool-use-id>([^<]+)<\/tool-use-id>/;
const NOTIFICATION_STATUS = /<status>([^<]+)<\/status>/;
const MAX_CACHED_TOOLS = 100;
const MAX_CACHED_AGENTS = 50;
/** Lines of one response sit together; the margin covers responses logged in parallel. */
const MAX_RECENT_RESPONSES = 32;
/** Model name Claude Code gives to messages it writes itself (interruptions, API errors). */
const SYNTHETIC_MODEL = '<synthetic>';

let createReadStreamImpl: typeof fs.createReadStream = fs.createReadStream;

function normalizeTokenCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 0;
  }

  return Math.max(0, Math.trunc(value));
}

function normalizeSessionTokens(tokens: unknown): SessionTokenUsage | undefined {
  if (!tokens || typeof tokens !== 'object') {
    return undefined;
  }

  const raw = tokens as Record<string, unknown>;
  const cacheCreation1hTokens = normalizeTokenCount(raw.cacheCreation1hTokens);
  return {
    inputTokens: normalizeTokenCount(raw.inputTokens),
    outputTokens: normalizeTokenCount(raw.outputTokens),
    cacheCreationTokens: normalizeTokenCount(raw.cacheCreationTokens),
    cacheReadTokens: normalizeTokenCount(raw.cacheReadTokens),
    ...(cacheCreation1hTokens > 0 ? { cacheCreation1hTokens } : {}),
  };
}

function getTranscriptCachePath(transcriptPath: string, homeDir: string): string {
  const hash = createHash('sha256').update(path.resolve(transcriptPath)).digest('hex');
  return path.join(getHudPluginDir(homeDir), 'transcript-cache', `${hash}.json`);
}

function readTranscriptFileState(transcriptPath: string): TranscriptFileState | null {
  try {
    const stat = fs.statSync(transcriptPath);
    if (!stat.isFile()) {
      return null;
    }
    return {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
    };
  } catch {
    return null;
  }
}

function serializeTools(tools: ToolEntry[]): SerializedToolEntry[] {
  return tools.map((tool) => ({
    ...tool,
    startTime: tool.startTime.toISOString(),
    endTime: tool.endTime?.toISOString(),
  }));
}

function serializeAgents(agents: AgentEntry[]): SerializedAgentEntry[] {
  return agents.map((agent) => ({
    ...agent,
    startTime: agent.startTime.toISOString(),
    endTime: agent.endTime?.toISOString(),
  }));
}

function deserializeTools(tools: SerializedToolEntry[]): ToolEntry[] {
  return tools.map((tool) => ({
    ...tool,
    startTime: new Date(tool.startTime),
    endTime: tool.endTime ? new Date(tool.endTime) : undefined,
  }));
}

function deserializeAgents(agents: SerializedAgentEntry[]): AgentEntry[] {
  return agents.map((agent) => ({
    ...agent,
    startTime: new Date(agent.startTime),
    endTime: agent.endTime ? new Date(agent.endTime) : undefined,
  }));
}

function serializeTranscriptData(data: TranscriptData): SerializedTranscriptData {
  return {
    tools: serializeTools(data.tools),
    agents: serializeAgents(data.agents),
    todos: data.todos.map((todo) => ({ ...todo })),
    sessionStart: data.sessionStart?.toISOString(),
    sessionName: data.sessionName,
    sessionTokens: data.sessionTokens,
    modelUsage: data.modelUsage,
    failedMcpServers: data.failedMcpServers,
  };
}

function deserializeTranscriptData(data: SerializedTranscriptData): TranscriptData {
  return {
    tools: deserializeTools(data.tools),
    agents: deserializeAgents(data.agents),
    todos: data.todos.map((todo) => ({ ...todo })),
    sessionStart: data.sessionStart ? new Date(data.sessionStart) : undefined,
    sessionName: data.sessionName,
    sessionTokens: normalizeSessionTokens(data.sessionTokens),
    modelUsage: data.modelUsage,
    ...(data.failedMcpServers ? { failedMcpServers: data.failedMcpServers } : {}),
  };
}

function createParseState(): ParseState {
  return {
    toolMap: new Map(),
    agentMap: new Map(),
    latestTodos: [],
    taskIdToIndex: new Map(),
    sessionTokens: {
      inputTokens: 0,
      outputTokens: 0,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
    },
    modelUsage: {},
    recentUsage: new Map(),
    failedMcpServers: [],
  };
}

function serializeParseState(state: ParseState): SerializedParseState {
  const tools = [...state.toolMap.values()].slice(-MAX_CACHED_TOOLS);
  const agents = [...state.agentMap.values()].slice(-MAX_CACHED_AGENTS);
  return {
    tools: serializeTools(tools),
    agents: serializeAgents(agents),
    todos: state.latestTodos.map((todo) => ({ ...todo })),
    taskIdToIndex: [...state.taskIdToIndex.entries()],
    latestSlug: state.latestSlug,
    customTitle: state.customTitle,
    sessionStart: state.sessionStart?.toISOString(),
    sessionTokens: state.sessionTokens,
    modelUsage: state.modelUsage,
    recentUsage: [...state.recentUsage.entries()],
    failedMcpServers: state.failedMcpServers,
  };
}

function deserializeParseState(raw: SerializedParseState): ParseState | null {
  try {
    if (!raw || !Array.isArray(raw.tools) || !Array.isArray(raw.agents) || !Array.isArray(raw.todos)) {
      return null;
    }
    const state = createParseState();
    for (const tool of deserializeTools(raw.tools)) {
      state.toolMap.set(tool.id, tool);
    }
    for (const agent of deserializeAgents(raw.agents)) {
      state.agentMap.set(agent.id, agent);
    }
    state.latestTodos.push(...raw.todos.map((todo) => ({ ...todo })));
    if (Array.isArray(raw.taskIdToIndex)) {
      for (const [taskId, index] of raw.taskIdToIndex) {
        if (typeof taskId === 'string' && typeof index === 'number') {
          state.taskIdToIndex.set(taskId, index);
        }
      }
    }
    state.latestSlug = typeof raw.latestSlug === 'string' ? raw.latestSlug : undefined;
    state.customTitle = typeof raw.customTitle === 'string' ? raw.customTitle : undefined;
    state.sessionStart = raw.sessionStart ? new Date(raw.sessionStart) : undefined;
    const sessionTokens = normalizeSessionTokens(raw.sessionTokens);
    if (sessionTokens) {
      state.sessionTokens = sessionTokens;
    }
    if (raw.modelUsage && typeof raw.modelUsage === 'object') {
      for (const [model, tokens] of Object.entries(raw.modelUsage)) {
        const normalized = normalizeSessionTokens(tokens);
        if (normalized) {
          state.modelUsage[model] = normalized;
        }
      }
    }
    if (Array.isArray(raw.recentUsage)) {
      state.recentUsage = new Map(raw.recentUsage);
    }
    if (Array.isArray(raw.failedMcpServers)) {
      state.failedMcpServers = raw.failedMcpServers;
    }
    return state;
  } catch {
    return null;
  }
}

function readTranscriptCacheFile(transcriptPath: string): TranscriptCacheFile | null {
  try {
    const cachePath = getTranscriptCachePath(transcriptPath, getHomeDir());
    const raw = fs.readFileSync(cachePath, 'utf8');
    const parsed = JSON.parse(raw) as TranscriptCacheFile;
    if (
      parsed.version !== CACHE_VERSION
      || parsed.transcriptPath !== path.resolve(transcriptPath)
      || typeof parsed.transcriptState?.mtimeMs !== 'number'
      || typeof parsed.transcriptState?.size !== 'number'
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeTranscriptCache(
  transcriptPath: string,
  state: TranscriptFileState,
  offset: number,
  complete: boolean,
  parseState: ParseState,
  data: TranscriptData,
): void {
  try {
    const cachePath = getTranscriptCachePath(transcriptPath, getHomeDir());
    fs.mkdirSync(path.dirname(cachePath), { recursive: true });
    const payload: TranscriptCacheFile = {
      version: CACHE_VERSION,
      transcriptPath: path.resolve(transcriptPath),
      transcriptState: state,
      offset,
      complete,
      state: serializeParseState(parseState),
      data: serializeTranscriptData(data),
    };
    fs.writeFileSync(cachePath, JSON.stringify(payload), 'utf8');
  } catch {
  }
}

/**
 * Read complete (newline-terminated) lines from `startOffset`, invoking
 * `onLine` per line. Returns the byte offset just past the last complete
 * line consumed plus any unterminated trailing text — the caller decides
 * whether the tail is a finished line (no trailing newline in the file)
 * or a partial line still being written.
 *
 * Past `deadline` it stops early with `complete: false`, but never before
 * consuming a line, so repeated calls always advance.
 */
async function readLinesFrom(
  transcriptPath: string,
  startOffset: number,
  onLine: (line: string) => void,
  deadline: number,
): Promise<{ offset: number; tail: string; complete: boolean }> {
  const stream = createReadStreamImpl(
    transcriptPath,
    { start: startOffset, highWaterMark: READ_CHUNK_BYTES },
  );
  const decoder = new StringDecoder('utf8');
  // Pieces of a line whose newline has not arrived: joined once, because
  // re-scanning a growing string per chunk is quadratic on multi-MB lines.
  let pending: string[] = [];
  let consumed = startOffset;

  for await (const chunk of stream) {
    const text = typeof chunk === 'string' ? chunk : decoder.write(chunk as Buffer);
    let lineStart = 0;
    let newlineIndex = text.indexOf('\n');
    while (newlineIndex !== -1) {
      const rawLine = pending.join('') + text.slice(lineStart, newlineIndex);
      pending = [];
      consumed += Buffer.byteLength(rawLine, 'utf8') + 1;
      onLine(rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine);
      lineStart = newlineIndex + 1;
      newlineIndex = text.indexOf('\n', lineStart);
    }
    if (lineStart < text.length) pending.push(text.slice(lineStart));
    if (consumed > startOffset && Date.now() >= deadline) {
      return { offset: consumed, tail: '', complete: false };
    }
  }
  pending.push(decoder.end());

  return { offset: consumed, tail: pending.join(''), complete: true };
}

function deriveResult(state: ParseState): TranscriptData {
  return {
    tools: [...state.toolMap.values()].slice(-20),
    agents: [...state.agentMap.values()].slice(-10),
    todos: state.latestTodos.filter(isLiveTodo).map((todo) => ({ ...todo })),
    sessionStart: state.sessionStart,
    sessionName: state.customTitle ?? state.latestSlug,
    sessionTokens: { ...state.sessionTokens },
    modelUsage: state.modelUsage,
    ...(state.failedMcpServers.length > 0 ? { failedMcpServers: state.failedMcpServers } : {}),
  };
}

function isLiveTodo(todo: TrackedTodo): todo is TodoItem {
  return todo.status !== 'deleted';
}

const USAGE_FIELDS = [
  'inputTokens', 'outputTokens', 'cacheCreationTokens', 'cacheReadTokens', 'cacheCreation1hTokens',
] as const;

function emptyUsage(): SessionTokenUsage {
  return { inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0 };
}

function toSessionUsage(raw: TokenCounts): SessionTokenUsage {
  const oneHour = normalizeTokenCount(raw.cache_creation?.ephemeral_1h_input_tokens);
  return {
    inputTokens: normalizeTokenCount(raw.input_tokens),
    outputTokens: normalizeTokenCount(raw.output_tokens),
    cacheCreationTokens: normalizeTokenCount(raw.cache_creation_input_tokens),
    cacheReadTokens: normalizeTokenCount(raw.cache_read_input_tokens),
    ...(oneHour > 0 ? { cacheCreation1hTokens: oneHour } : {}),
  };
}

function addUsage(target: SessionTokenUsage, usage: SessionTokenUsage): void {
  for (const field of USAGE_FIELDS) {
    const amount = usage[field] ?? 0;
    if (amount > 0) target[field] = (target[field] ?? 0) + amount;
  }
}

/** What `usage` adds on top of the `counted` part of the same response. */
function usageBeyond(usage: SessionTokenUsage, counted: SessionTokenUsage | undefined): SessionTokenUsage {
  if (!counted) return usage;
  const extra = emptyUsage();
  for (const field of USAGE_FIELDS) {
    const amount = (usage[field] ?? 0) - (counted[field] ?? 0);
    if (amount > 0) extra[field] = amount;
  }
  return extra;
}

/**
 * Claude Code logs one API response as several lines (one per content block),
 * each repeating the usage of the whole response. Count a response once: a
 * repeated id only adds what grew since its previous line.
 */
function countResponseUsage(message: NonNullable<TranscriptLine['message']>, state: ParseState): void {
  const usage = message.usage;
  if (!usage || message.model === SYNTHETIC_MODEL) return;

  const parts: Array<{ model?: string; usage: SessionTokenUsage }> = [
    { model: message.model, usage: toSessionUsage(usage) },
  ];
  for (const iter of Array.isArray(usage.iterations) ? usage.iterations : []) {
    if (iter.type === 'advisor_message' && iter.model) {
      parts.push({ model: iter.model, usage: toSessionUsage(iter) });
    }
  }

  const counted = message.id ? state.recentUsage.get(message.id) ?? [] : [];
  parts.forEach((part, index) => {
    const extra = usageBeyond(part.usage, counted[index]);
    addUsage(state.sessionTokens, extra);
    if (part.model) {
      addUsage(state.modelUsage[sanitizeText(part.model)] ??= emptyUsage(), extra);
    }
    if (counted[index]) addUsage(counted[index], extra);
    else counted[index] = part.usage;
  });

  if (message.id) {
    state.recentUsage.delete(message.id);
    state.recentUsage.set(message.id, counted);
    if (state.recentUsage.size > MAX_RECENT_RESPONSES) {
      const oldest = state.recentUsage.keys().next().value;
      if (oldest !== undefined) state.recentUsage.delete(oldest);
    }
  }
}

function processLine(line: string, state: ParseState): void {
  const entry = JSON.parse(line) as TranscriptLine;

  if (entry.type === 'custom-title' && typeof entry.customTitle === 'string') {
    state.customTitle = sanitizeText(entry.customTitle);
  } else if (typeof entry.slug === 'string') {
    state.latestSlug = sanitizeText(entry.slug);
  }

  if (entry.type === 'assistant' && entry.message) {
    countResponseUsage(entry.message, state);
  }

  if (Array.isArray(entry.attachment?.failedMcpServers)) {
    state.failedMcpServers = entry.attachment.failedMcpServers
      .map((server: { name?: unknown } | null) => sanitizeOptional(server?.name)?.trim())
      .filter((name): name is string => Boolean(name));
  }

  if (line.includes('<task-notification>')) {
    applyTaskNotifications(entry, state);
  }

  processEntry(entry, state);
}

/** Text fields where Claude Code records a delivered task notification. */
function notificationTexts(entry: TranscriptLine): string[] {
  const texts: string[] = [];
  if (entry.type === 'queue-operation' && typeof entry.content === 'string') texts.push(entry.content);
  if (entry.type === 'user' && typeof entry.message?.content === 'string') texts.push(entry.message.content);
  if (entry.type === 'attachment' && typeof entry.attachment?.prompt === 'string') texts.push(entry.attachment.prompt);
  return texts;
}

/** A background agent is done once a non-running notification names its tool_use id. */
function applyTaskNotifications(entry: TranscriptLine, state: ParseState): void {
  const timestamp = entry.timestamp ? new Date(entry.timestamp) : new Date();
  for (const text of notificationTexts(entry)) {
    for (const match of text.matchAll(TASK_NOTIFICATION)) {
      const toolUseId = NOTIFICATION_TOOL_USE_ID.exec(match[1])?.[1];
      const status = NOTIFICATION_STATUS.exec(match[1])?.[1];
      const agent = toolUseId ? state.agentMap.get(toolUseId) : undefined;
      if (agent && agent.status === 'running' && status && status !== 'running') {
        agent.status = 'completed';
        agent.endTime = timestamp;
      }
    }
  }
}

export async function parseTranscript(
  transcriptPath: string,
  budgetMs: number = PARSE_BUDGET_MS,
): Promise<TranscriptData> {
  const deadline = Date.now() + budgetMs;
  const empty: TranscriptData = {
    tools: [],
    agents: [],
    todos: [],
  };

  if (!transcriptPath || !fs.existsSync(transcriptPath)) {
    return empty;
  }

  const transcriptState = readTranscriptFileState(transcriptPath);
  if (!transcriptState) {
    return empty;
  }

  const cached = readTranscriptCacheFile(transcriptPath);

  if (
    cached
    && cached.complete !== false
    && cached.transcriptState.mtimeMs === transcriptState.mtimeMs
    && cached.transcriptState.size === transcriptState.size
  ) {
    return deserializeTranscriptData(cached.data);
  }

  let state: ParseState | null = null;
  let startOffset = 0;
  if (
    cached
    && typeof cached.offset === 'number'
    && cached.offset > 0
    && cached.offset <= transcriptState.size
    && transcriptState.size >= cached.transcriptState.size
  ) {
    state = deserializeParseState(cached.state);
    if (state) {
      startOffset = cached.offset;
    }
  }
  if (!state) {
    state = createParseState();
    startOffset = 0;
  }

  let parsedCleanly = false;
  let complete = true;
  let newOffset = startOffset;

  try {
    const read = await readLinesFrom(transcriptPath, startOffset, (line) => {
      if (!line.trim()) return;
      try {
        processLine(line, state!);
      } catch {
      }
    }, deadline);
    const { offset, tail } = read;
    newOffset = offset;
    complete = read.complete;

    if (tail) {
      const trimmed = tail.trim();
      if (!trimmed) {
        newOffset += Buffer.byteLength(tail, 'utf8');
      } else {
        try {
          processLine(trimmed, state);
          newOffset += Buffer.byteLength(tail, 'utf8');
        } catch {
        }
      }
    }

    parsedCleanly = true;
  } catch {
  }

  // Half a transcript would show old tools as running and too low a cost.
  const result: TranscriptData = complete
    ? deriveResult(state)
    : { ...empty, sessionStart: state.sessionStart, sessionName: state.customTitle ?? state.latestSlug, partial: true };
  if (parsedCleanly) {
    writeTranscriptCache(transcriptPath, transcriptState, newOffset, complete, state, result);
  }

  return result;
}

export function _setCreateReadStreamForTests(impl: typeof fs.createReadStream | null): void {
  createReadStreamImpl = impl ?? fs.createReadStream;
}

function processEntry(entry: TranscriptLine, state: ParseState): void {
  const timestamp = entry.timestamp ? new Date(entry.timestamp) : new Date();

  if (!state.sessionStart && entry.timestamp) {
    state.sessionStart = timestamp;
  }

  // Other records can embed whole messages (api-request-blob replays the
  // request): their tool calls already happened, and would show as running.
  if (entry.type && entry.type !== 'assistant' && entry.type !== 'user') return;

  const content = entry.message?.content;
  if (!content || !Array.isArray(content)) return;

  const { toolMap, agentMap, taskIdToIndex, latestTodos } = state;

  for (const block of content) {
    if (block.type === 'tool_use' && block.id && block.name) {
      const toolEntry: ToolEntry = {
        id: block.id,
        name: sanitizeText(block.name),
        target: extractTarget(block.name, block.input),
        status: 'running',
        startTime: timestamp,
      };

      if (block.name === 'Task' || block.name === 'Agent') {
        const input = block.input as Record<string, unknown>;
        const agentEntry: AgentEntry = {
          id: block.id,
          type: sanitizeOptional(input?.subagent_type) ?? 'unknown',
          model: sanitizeOptional(input?.model),
          description: sanitizeOptional(input?.description),
          status: 'running',
          startTime: timestamp,
        };
        agentMap.set(block.id, agentEntry);
      } else if (block.name === 'TodoWrite') {
        const input = block.input as { todos?: TodoItem[] };
        if (input?.todos && Array.isArray(input.todos)) {
          const contentToTaskIds = new Map<string, string[]>();
          for (const [taskId, idx] of taskIdToIndex) {
            if (idx < latestTodos.length) {
              const content = latestTodos[idx].content;
              const ids = contentToTaskIds.get(content) ?? [];
              ids.push(taskId);
              contentToTaskIds.set(content, ids);
            }
          }

          latestTodos.length = 0;
          taskIdToIndex.clear();
          latestTodos.push(...input.todos.map((todo) => ({ ...todo, content: sanitizeOptional(todo.content) ?? '' })));

          for (let i = 0; i < latestTodos.length; i++) {
            const ids = contentToTaskIds.get(latestTodos[i].content);
            if (ids) {
              for (const taskId of ids) {
                taskIdToIndex.set(taskId, i);
              }
              contentToTaskIds.delete(latestTodos[i].content);
            }
          }
        }
      } else if (block.name === 'TaskCreate') {
        const input = block.input as Record<string, unknown>;
        const subject = typeof input?.subject === 'string' ? input.subject : '';
        const description = typeof input?.description === 'string' ? input.description : '';
        const content = sanitizeText(subject || description) || 'Untitled task';
        const status = normalizeTaskStatus(input?.status) ?? 'pending';
        latestTodos.push({ content, status });

        const rawTaskId = input?.taskId;
        const taskId = typeof rawTaskId === 'string' || typeof rawTaskId === 'number'
          ? String(rawTaskId)
          : block.id;
        if (taskId) {
          taskIdToIndex.set(taskId, latestTodos.length - 1);
        }
      } else if (block.name === 'TaskUpdate') {
        const input = block.input as Record<string, unknown>;
        const index = resolveTaskIndex(input?.taskId, taskIdToIndex, latestTodos);
        if (index !== null) {
          const status = input?.status === 'deleted' ? 'deleted' : normalizeTaskStatus(input?.status);
          if (status) {
            latestTodos[index].status = status;
          }

          const subject = typeof input?.subject === 'string' ? input.subject : '';
          const description = typeof input?.description === 'string' ? input.description : '';
          const content = sanitizeText(subject || description);
          if (content) {
            latestTodos[index].content = content;
          }
        }
      } else {
        toolMap.set(block.id, toolEntry);
      }
    }

    if (block.type === 'tool_result' && block.tool_use_id) {
      const tool = toolMap.get(block.tool_use_id);
      if (tool) {
        tool.status = block.is_error ? 'error' : 'completed';
        tool.endTime = timestamp;
        if (!block.is_error) clearRecoveredMcpServer(tool.name, state);
      }

      const agent = agentMap.get(block.tool_use_id);
      if (agent) {
        if (entry.toolUseResult?.isAsync !== true) {
          agent.status = 'completed';
          agent.endTime = timestamp;
        }
        const resolvedModel = entry.toolUseResult?.resolvedModel;
        if (typeof resolvedModel === 'string' && resolvedModel) {
          agent.model = sanitizeText(resolvedModel);
        }
      }
    }
  }

  // A text-only assistant message means the API turn is over: every earlier
  // tool call must have resolved. Close any still marked running so orphaned
  // tool_use blocks (interrupted / never-logged results) don't pin the HUD
  // in a "running" state forever. Agents are exempt — they can keep running
  // in the background while the assistant talks.
  if (entry.type === 'assistant' && content.some((b) => b.type === 'text')
    && !content.some((b) => b.type === 'tool_use')) {
    for (const tool of toolMap.values()) {
      if (tool.status === 'running' && tool.startTime.getTime() <= timestamp.getTime()) {
        tool.status = 'completed';
        tool.endTime = timestamp;
      }
    }
  }
}

/**
 * A failed server is retried when one of its tools is called; an answer means it
 * is back, before Claude Code logs its next list. An error says nothing either
 * way: most are answers too ("not found"), which is why they never flag a server.
 */
function clearRecoveredMcpServer(toolName: string, state: ParseState): void {
  if (state.failedMcpServers.length === 0 || !toolName.startsWith('mcp__')) return;
  state.failedMcpServers = state.failedMcpServers.filter(
    (server) => !toolName.startsWith(`mcp__${server.replace(/[^a-zA-Z0-9_-]/g, '_')}__`),
  );
}

function extractTarget(toolName: string, input?: Record<string, unknown>): string | undefined {
  if (!input) return undefined;

  switch (toolName) {
    case 'Read':
    case 'Write':
    case 'Edit':
      return sanitizeOptional(input.file_path) ?? sanitizeOptional(input.path);
    case 'Glob':
    case 'Grep':
      return sanitizeOptional(input.pattern);
    case 'Bash': {
      const cmd = sanitizeOptional(input.command);
      if (!cmd) return undefined;
      return cmd.slice(0, 30) + (cmd.length > 30 ? '...' : '');
    }
  }
  return undefined;
}

function resolveTaskIndex(
  taskId: unknown,
  taskIdToIndex: Map<string, number>,
  latestTodos: TrackedTodo[]
): number | null {
  if (typeof taskId === 'string' || typeof taskId === 'number') {
    const key = String(taskId);
    const mapped = taskIdToIndex.get(key);
    if (typeof mapped === 'number') {
      return mapped;
    }

    if (/^\d+$/.test(key)) {
      const numericIndex = Number.parseInt(key, 10) - 1;
      if (numericIndex >= 0 && numericIndex < latestTodos.length) {
        return numericIndex;
      }
    }
  }

  return null;
}

function normalizeTaskStatus(status: unknown): TodoItem['status'] | null {
  if (typeof status !== 'string') return null;

  switch (status) {
    case 'pending':
    case 'not_started':
      return 'pending';
    case 'in_progress':
    case 'running':
      return 'in_progress';
    case 'completed':
    case 'complete':
    case 'done':
      return 'completed';
    default:
      return null;
  }
}
