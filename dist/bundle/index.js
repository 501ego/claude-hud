// src/constants.ts
var AUTOCOMPACT_BUFFER_PERCENT = 0.165;

// src/utils/sanitize.ts
var STRING_SEQUENCE = /(?:\x1b[\]PX^_]|[\x90\x98\x9d-\x9f])[^\x07\x1b\x90\x98\x9c-\x9f]*(?:\x07|\x1b\\|\x9c)/g;
var CSI_SEQUENCE = /(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]/g;
var SHORT_ESCAPE = /\x1b[ -/]*[0-~]/g;
var WHITESPACE_CONTROL = /[\t\n\v\f\r\x85\u2028\u2029]+/g;
var CONTROL = /[\x00-\x1f\x7f-\x9f]/g;
var BIDI_CONTROL = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
var NEEDS_CLEANING = /[\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/;
function sanitizeText(text) {
  if (!NEEDS_CLEANING.test(text)) return text;
  return text.replace(STRING_SEQUENCE, "").replace(CSI_SEQUENCE, "").replace(SHORT_ESCAPE, "").replace(WHITESPACE_CONTROL, " ").replace(CONTROL, "").replace(BIDI_CONTROL, "");
}
function sanitizeOptional(value) {
  return typeof value === "string" ? sanitizeText(value) : void 0;
}
function sanitizeJson(value, rawKeys) {
  if (typeof value === "string") return sanitizeText(value);
  if (Array.isArray(value)) return value.map((item) => sanitizeJson(item, rawKeys));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, rawKeys.has(key) ? item : sanitizeJson(item, rawKeys)])
    );
  }
  return value;
}

// src/stdin.ts
var DEFAULT_FIRST_BYTE_TIMEOUT_MS = 250;
var DEFAULT_IDLE_TIMEOUT_MS = 30;
var DEFAULT_MAX_STDIN_BYTES = 256 * 1024;
var PATH_KEYS = /* @__PURE__ */ new Set(["cwd", "transcript_path", "current_dir", "project_dir"]);
async function readStdin(stream = process.stdin, options = {}) {
  if (stream.isTTY) {
    return null;
  }
  const firstByteTimeoutMs = options.firstByteTimeoutMs ?? DEFAULT_FIRST_BYTE_TIMEOUT_MS;
  const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_STDIN_BYTES;
  try {
    stream.setEncoding("utf8");
  } catch {
    return null;
  }
  return await new Promise((resolve9) => {
    let raw = "";
    let settled = false;
    let sawData = false;
    let firstByteTimer;
    let idleTimer;
    const cleanup = () => {
      if (firstByteTimer) {
        clearTimeout(firstByteTimer);
        firstByteTimer = void 0;
      }
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = void 0;
      }
      stream.off("data", onData);
      stream.off("end", onEnd);
      stream.off("error", onError);
      stream.pause();
      stream.destroy?.();
    };
    const finish = (value) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve9(value);
    };
    const tryParse = () => {
      const trimmed = raw.trim();
      if (!trimmed) {
        return null;
      }
      try {
        return sanitizeJson(JSON.parse(trimmed), PATH_KEYS);
      } catch {
        return void 0;
      }
    };
    const scheduleIdleParse = () => {
      if (idleTimer) {
        clearTimeout(idleTimer);
      }
      idleTimer = setTimeout(() => {
        const parsed = tryParse();
        finish(parsed ?? null);
      }, idleTimeoutMs);
    };
    const onData = (chunk) => {
      sawData = true;
      if (firstByteTimer) {
        clearTimeout(firstByteTimer);
        firstByteTimer = void 0;
      }
      raw += String(chunk);
      if (Buffer.byteLength(raw, "utf8") > maxBytes) {
        finish(null);
        return;
      }
      const parsed = tryParse();
      if (parsed !== void 0) {
        finish(parsed);
        return;
      }
      scheduleIdleParse();
    };
    const onEnd = () => {
      const parsed = tryParse();
      finish(parsed ?? null);
    };
    const onError = () => {
      finish(null);
    };
    firstByteTimer = setTimeout(() => {
      if (!sawData) {
        finish(null);
      }
    }, firstByteTimeoutMs);
    stream.on("data", onData);
    stream.on("end", onEnd);
    stream.on("error", onError);
  });
}
function getTotalTokens(stdin) {
  const usage = stdin.context_window?.current_usage;
  return (usage?.input_tokens ?? 0) + (usage?.cache_creation_input_tokens ?? 0) + (usage?.cache_read_input_tokens ?? 0);
}
function getNativePercent(stdin) {
  const nativePercent = stdin.context_window?.used_percentage;
  if (typeof nativePercent === "number" && !Number.isNaN(nativePercent)) {
    return Math.min(100, Math.max(0, Math.round(nativePercent)));
  }
  return null;
}
function getContextPercent(stdin) {
  const native = getNativePercent(stdin);
  if (native !== null) {
    return native;
  }
  const size = stdin.context_window?.context_window_size;
  if (!size || size <= 0) {
    return 0;
  }
  const totalTokens = getTotalTokens(stdin);
  return Math.min(100, Math.round(totalTokens / size * 100));
}
function getBufferedPercent(stdin) {
  const native = getNativePercent(stdin);
  if (native !== null) {
    return native;
  }
  const size = stdin.context_window?.context_window_size;
  if (!size || size <= 0) {
    return 0;
  }
  const totalTokens = getTotalTokens(stdin);
  const rawRatio = totalTokens / size;
  const LOW = 0.05;
  const HIGH = 0.5;
  const scale = Math.min(1, Math.max(0, (rawRatio - LOW) / (HIGH - LOW)));
  const buffer = size * AUTOCOMPACT_BUFFER_PERCENT * scale;
  return Math.min(100, Math.round((totalTokens + buffer) / size * 100));
}
function getModelName(stdin) {
  const displayName = stdin.model?.display_name?.trim();
  if (displayName) {
    return displayName;
  }
  const modelId = stdin.model?.id?.trim();
  if (!modelId) {
    return "Unknown";
  }
  const normalizedBedrockLabel = normalizeBedrockModelLabel(modelId);
  return normalizedBedrockLabel ?? modelId;
}
function isBedrockModelId(modelId) {
  if (!modelId) {
    return false;
  }
  const normalized = modelId.toLowerCase();
  return normalized.includes("anthropic.claude-");
}
function getProviderLabel(stdin) {
  if (isBedrockModelId(stdin.model?.id)) {
    return "Bedrock";
  }
  return null;
}
function parseRateLimitPercent(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return null;
  }
  return Math.round(Math.min(100, Math.max(0, value)));
}
function parseRateLimitResetAt(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  return new Date(value * 1e3);
}
function getUsageFromStdin(stdin) {
  const rateLimits = stdin.rate_limits;
  if (!rateLimits) {
    return null;
  }
  const fiveHour = parseRateLimitPercent(rateLimits.five_hour?.used_percentage);
  const sevenDay = parseRateLimitPercent(rateLimits.seven_day?.used_percentage);
  const spend = parseSpendLimit(rateLimits.spend_limit);
  if (fiveHour === null && sevenDay === null && !spend) {
    return null;
  }
  return {
    fiveHour,
    sevenDay,
    fiveHourResetAt: parseRateLimitResetAt(rateLimits.five_hour?.resets_at),
    sevenDayResetAt: parseRateLimitResetAt(rateLimits.seven_day?.resets_at),
    ...spend ? { spend } : {}
  };
}
function finiteOrNull(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
function parseSpendLimit(raw) {
  const percent = finiteOrNull(raw?.used_percentage);
  if (!raw || percent === null) {
    return null;
  }
  return {
    percent: Math.max(0, Math.round(percent)),
    resetAt: parseRateLimitResetAt(raw.resets_at),
    usedUsd: finiteOrNull(raw.used_usd),
    limitUsd: finiteOrNull(raw.limit_usd),
    period: typeof raw.period === "string" && raw.period ? raw.period : null
  };
}
function stripContextSuffix(name) {
  return name.replace(/\s*\([^)]*\bcontext\b[^)]*\)/i, "").trim();
}
function formatModelName(name, format, override) {
  if (override) {
    return override;
  }
  if (!format || format === "full") {
    return name;
  }
  let result = stripContextSuffix(name);
  if (format === "short") {
    result = result.replace(/^Claude\s+/i, "");
  }
  return result;
}
function normalizeBedrockModelLabel(modelId) {
  if (!isBedrockModelId(modelId)) {
    return null;
  }
  const lowercaseId = modelId.toLowerCase();
  const claudePrefix = "anthropic.claude-";
  const claudeIndex = lowercaseId.indexOf(claudePrefix);
  if (claudeIndex === -1) {
    return null;
  }
  let suffix = lowercaseId.slice(claudeIndex + claudePrefix.length);
  suffix = suffix.replace(/-v\d+:\d+$/, "");
  suffix = suffix.replace(/-\d{8}$/, "");
  const tokens = suffix.split("-").filter(Boolean);
  if (tokens.length === 0) {
    return null;
  }
  const familyIndex = tokens.findIndex((token) => token === "haiku" || token === "sonnet" || token === "opus");
  if (familyIndex === -1) {
    return null;
  }
  const family = tokens[familyIndex];
  const beforeVersion = readNumericVersion(tokens, familyIndex - 1, -1).reverse();
  const afterVersion = readNumericVersion(tokens, familyIndex + 1, 1);
  const versionParts = beforeVersion.length >= afterVersion.length ? beforeVersion : afterVersion;
  const version = versionParts.length ? versionParts.join(".") : null;
  const familyLabel = family[0].toUpperCase() + family.slice(1);
  return version ? `Claude ${familyLabel} ${version}` : `Claude ${familyLabel}`;
}
function readNumericVersion(tokens, startIndex, step) {
  const parts = [];
  for (let i = startIndex; i >= 0 && i < tokens.length; i += step) {
    if (!/^\d+$/.test(tokens[i])) {
      break;
    }
    parts.push(tokens[i]);
    if (parts.length === 2) {
      break;
    }
  }
  return parts;
}

// src/transcript.ts
import * as fs2 from "fs";
import * as path2 from "node:path";
import { StringDecoder } from "node:string_decoder";
import { createHash } from "node:crypto";

// src/claude-config-dir.ts
import * as path from "node:path";
import * as os from "node:os";
import * as fs from "node:fs";
function getHomeDir() {
  const envHome = process.env.HOME?.trim();
  if (envHome && path.isAbsolute(envHome)) {
    try {
      if (fs.statSync(envHome).isDirectory()) {
        return envHome;
      }
    } catch {
    }
  }
  return os.homedir();
}
function expandHomeDirPrefix(inputPath, homeDir) {
  if (inputPath === "~") {
    return homeDir;
  }
  if (inputPath.startsWith("~/") || inputPath.startsWith("~\\")) {
    return path.join(homeDir, inputPath.slice(2));
  }
  return inputPath;
}
function getClaudeConfigDir(homeDir) {
  const envConfigDir = process.env.CLAUDE_CONFIG_DIR?.trim();
  if (!envConfigDir) {
    return path.join(homeDir, ".claude");
  }
  return path.resolve(expandHomeDirPrefix(envConfigDir, homeDir));
}
function getClaudeConfigJsonPath(homeDir) {
  const baseDir = process.env.CLAUDE_CONFIG_DIR?.trim() ? getClaudeConfigDir(homeDir) : homeDir;
  return path.join(baseDir, ".claude.json");
}
function getHudPluginDir(homeDir) {
  return path.join(getClaudeConfigDir(homeDir), "plugins", "claude-hud");
}

// src/transcript.ts
var CACHE_VERSION = 7;
var PARSE_BUDGET_MS = 1e3;
var READ_CHUNK_BYTES = 1024 * 1024;
var TASK_NOTIFICATION = /<task-notification>([\s\S]*?)<\/task-notification>/g;
var NOTIFICATION_TOOL_USE_ID = /<tool-use-id>([^<]+)<\/tool-use-id>/;
var NOTIFICATION_STATUS = /<status>([^<]+)<\/status>/;
var MAX_CACHED_TOOLS = 100;
var MAX_CACHED_AGENTS = 50;
var MAX_RECENT_RESPONSES = 32;
var SYNTHETIC_MODEL = "<synthetic>";
var createReadStreamImpl = fs2.createReadStream;
function normalizeTokenCount(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.trunc(value));
}
function normalizeSessionTokens(tokens) {
  if (!tokens || typeof tokens !== "object") {
    return void 0;
  }
  const raw = tokens;
  const cacheCreation1hTokens = normalizeTokenCount(raw.cacheCreation1hTokens);
  return {
    inputTokens: normalizeTokenCount(raw.inputTokens),
    outputTokens: normalizeTokenCount(raw.outputTokens),
    cacheCreationTokens: normalizeTokenCount(raw.cacheCreationTokens),
    cacheReadTokens: normalizeTokenCount(raw.cacheReadTokens),
    ...cacheCreation1hTokens > 0 ? { cacheCreation1hTokens } : {}
  };
}
function getTranscriptCachePath(transcriptPath, homeDir) {
  const hash = createHash("sha256").update(path2.resolve(transcriptPath)).digest("hex");
  return path2.join(getHudPluginDir(homeDir), "transcript-cache", `${hash}.json`);
}
function readTranscriptFileState(transcriptPath) {
  try {
    const stat = fs2.statSync(transcriptPath);
    if (!stat.isFile()) {
      return null;
    }
    return {
      mtimeMs: stat.mtimeMs,
      size: stat.size
    };
  } catch {
    return null;
  }
}
function serializeTools(tools2) {
  return tools2.map((tool) => ({
    ...tool,
    startTime: tool.startTime.toISOString(),
    endTime: tool.endTime?.toISOString()
  }));
}
function serializeAgents(agents) {
  return agents.map((agent) => ({
    ...agent,
    startTime: agent.startTime.toISOString(),
    endTime: agent.endTime?.toISOString()
  }));
}
function deserializeTools(tools2) {
  return tools2.map((tool) => ({
    ...tool,
    startTime: new Date(tool.startTime),
    endTime: tool.endTime ? new Date(tool.endTime) : void 0
  }));
}
function deserializeAgents(agents) {
  return agents.map((agent) => ({
    ...agent,
    startTime: new Date(agent.startTime),
    endTime: agent.endTime ? new Date(agent.endTime) : void 0
  }));
}
function serializeTranscriptData(data) {
  return {
    tools: serializeTools(data.tools),
    agents: serializeAgents(data.agents),
    todos: data.todos.map((todo) => ({ ...todo })),
    sessionStart: data.sessionStart?.toISOString(),
    sessionName: data.sessionName,
    sessionTokens: data.sessionTokens,
    modelUsage: data.modelUsage,
    failedMcpServers: data.failedMcpServers
  };
}
function deserializeTranscriptData(data) {
  return {
    tools: deserializeTools(data.tools),
    agents: deserializeAgents(data.agents),
    todos: data.todos.map((todo) => ({ ...todo })),
    sessionStart: data.sessionStart ? new Date(data.sessionStart) : void 0,
    sessionName: data.sessionName,
    sessionTokens: normalizeSessionTokens(data.sessionTokens),
    modelUsage: data.modelUsage,
    ...data.failedMcpServers ? { failedMcpServers: data.failedMcpServers } : {}
  };
}
function createParseState() {
  return {
    toolMap: /* @__PURE__ */ new Map(),
    agentMap: /* @__PURE__ */ new Map(),
    latestTodos: [],
    taskIdToIndex: /* @__PURE__ */ new Map(),
    sessionTokens: {
      inputTokens: 0,
      outputTokens: 0,
      cacheCreationTokens: 0,
      cacheReadTokens: 0
    },
    modelUsage: {},
    recentUsage: /* @__PURE__ */ new Map(),
    failedMcpServers: []
  };
}
function serializeParseState(state) {
  const tools2 = [...state.toolMap.values()].slice(-MAX_CACHED_TOOLS);
  const agents = [...state.agentMap.values()].slice(-MAX_CACHED_AGENTS);
  return {
    tools: serializeTools(tools2),
    agents: serializeAgents(agents),
    todos: state.latestTodos.map((todo) => ({ ...todo })),
    taskIdToIndex: [...state.taskIdToIndex.entries()],
    latestSlug: state.latestSlug,
    customTitle: state.customTitle,
    sessionStart: state.sessionStart?.toISOString(),
    sessionTokens: state.sessionTokens,
    modelUsage: state.modelUsage,
    recentUsage: [...state.recentUsage.entries()],
    failedMcpServers: state.failedMcpServers
  };
}
function deserializeParseState(raw) {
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
        if (typeof taskId === "string" && typeof index === "number") {
          state.taskIdToIndex.set(taskId, index);
        }
      }
    }
    state.latestSlug = typeof raw.latestSlug === "string" ? raw.latestSlug : void 0;
    state.customTitle = typeof raw.customTitle === "string" ? raw.customTitle : void 0;
    state.sessionStart = raw.sessionStart ? new Date(raw.sessionStart) : void 0;
    const sessionTokens = normalizeSessionTokens(raw.sessionTokens);
    if (sessionTokens) {
      state.sessionTokens = sessionTokens;
    }
    if (raw.modelUsage && typeof raw.modelUsage === "object") {
      for (const [model2, tokens] of Object.entries(raw.modelUsage)) {
        const normalized = normalizeSessionTokens(tokens);
        if (normalized) {
          state.modelUsage[model2] = normalized;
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
function readTranscriptCacheFile(transcriptPath) {
  try {
    const cachePath = getTranscriptCachePath(transcriptPath, getHomeDir());
    const raw = fs2.readFileSync(cachePath, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed.version !== CACHE_VERSION || parsed.transcriptPath !== path2.resolve(transcriptPath) || typeof parsed.transcriptState?.mtimeMs !== "number" || typeof parsed.transcriptState?.size !== "number") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
function writeTranscriptCache(transcriptPath, state, offset, complete, parseState, data) {
  try {
    const cachePath = getTranscriptCachePath(transcriptPath, getHomeDir());
    fs2.mkdirSync(path2.dirname(cachePath), { recursive: true });
    const payload = {
      version: CACHE_VERSION,
      transcriptPath: path2.resolve(transcriptPath),
      transcriptState: state,
      offset,
      complete,
      state: serializeParseState(parseState),
      data: serializeTranscriptData(data)
    };
    fs2.writeFileSync(cachePath, JSON.stringify(payload), "utf8");
  } catch {
  }
}
async function readLinesFrom(transcriptPath, startOffset, onLine, deadline) {
  const stream = createReadStreamImpl(
    transcriptPath,
    { start: startOffset, highWaterMark: READ_CHUNK_BYTES }
  );
  const decoder = new StringDecoder("utf8");
  let pending = [];
  let consumed = startOffset;
  for await (const chunk of stream) {
    const text = typeof chunk === "string" ? chunk : decoder.write(chunk);
    let lineStart = 0;
    let newlineIndex = text.indexOf("\n");
    while (newlineIndex !== -1) {
      const rawLine = pending.join("") + text.slice(lineStart, newlineIndex);
      pending = [];
      consumed += Buffer.byteLength(rawLine, "utf8") + 1;
      onLine(rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine);
      lineStart = newlineIndex + 1;
      newlineIndex = text.indexOf("\n", lineStart);
    }
    if (lineStart < text.length) pending.push(text.slice(lineStart));
    if (consumed > startOffset && Date.now() >= deadline) {
      return { offset: consumed, tail: "", complete: false };
    }
  }
  pending.push(decoder.end());
  return { offset: consumed, tail: pending.join(""), complete: true };
}
function deriveResult(state) {
  return {
    tools: [...state.toolMap.values()].slice(-20),
    agents: [...state.agentMap.values()].slice(-10),
    todos: state.latestTodos.filter(isLiveTodo).map((todo) => ({ ...todo })),
    sessionStart: state.sessionStart,
    sessionName: state.customTitle ?? state.latestSlug,
    sessionTokens: { ...state.sessionTokens },
    modelUsage: state.modelUsage,
    ...state.failedMcpServers.length > 0 ? { failedMcpServers: state.failedMcpServers } : {}
  };
}
function isLiveTodo(todo) {
  return todo.status !== "deleted";
}
var USAGE_FIELDS = [
  "inputTokens",
  "outputTokens",
  "cacheCreationTokens",
  "cacheReadTokens",
  "cacheCreation1hTokens"
];
function emptyUsage() {
  return { inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0 };
}
function toSessionUsage(raw) {
  const oneHour = normalizeTokenCount(raw.cache_creation?.ephemeral_1h_input_tokens);
  return {
    inputTokens: normalizeTokenCount(raw.input_tokens),
    outputTokens: normalizeTokenCount(raw.output_tokens),
    cacheCreationTokens: normalizeTokenCount(raw.cache_creation_input_tokens),
    cacheReadTokens: normalizeTokenCount(raw.cache_read_input_tokens),
    ...oneHour > 0 ? { cacheCreation1hTokens: oneHour } : {}
  };
}
function addUsage(target, usage) {
  for (const field of USAGE_FIELDS) {
    const amount = usage[field] ?? 0;
    if (amount > 0) target[field] = (target[field] ?? 0) + amount;
  }
}
function usageBeyond(usage, counted) {
  if (!counted) return usage;
  const extra = emptyUsage();
  for (const field of USAGE_FIELDS) {
    const amount = (usage[field] ?? 0) - (counted[field] ?? 0);
    if (amount > 0) extra[field] = amount;
  }
  return extra;
}
function countResponseUsage(message, state) {
  const usage = message.usage;
  if (!usage || message.model === SYNTHETIC_MODEL) return;
  const parts = [
    { model: message.model, usage: toSessionUsage(usage) }
  ];
  for (const iter of Array.isArray(usage.iterations) ? usage.iterations : []) {
    if (iter.type === "advisor_message" && iter.model) {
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
      if (oldest !== void 0) state.recentUsage.delete(oldest);
    }
  }
}
function processLine(line, state) {
  const entry = JSON.parse(line);
  if (entry.type === "custom-title" && typeof entry.customTitle === "string") {
    state.customTitle = sanitizeText(entry.customTitle);
  } else if (typeof entry.slug === "string") {
    state.latestSlug = sanitizeText(entry.slug);
  }
  if (entry.type === "assistant" && entry.message) {
    countResponseUsage(entry.message, state);
  }
  if (Array.isArray(entry.attachment?.failedMcpServers)) {
    state.failedMcpServers = entry.attachment.failedMcpServers.map((server) => sanitizeOptional(server?.name)?.trim()).filter((name) => Boolean(name));
  }
  if (line.includes("<task-notification>")) {
    applyTaskNotifications(entry, state);
  }
  processEntry(entry, state);
}
function notificationTexts(entry) {
  const texts = [];
  if (entry.type === "queue-operation" && typeof entry.content === "string") texts.push(entry.content);
  if (entry.type === "user" && typeof entry.message?.content === "string") texts.push(entry.message.content);
  if (entry.type === "attachment" && typeof entry.attachment?.prompt === "string") texts.push(entry.attachment.prompt);
  return texts;
}
function applyTaskNotifications(entry, state) {
  const timestamp = entry.timestamp ? new Date(entry.timestamp) : /* @__PURE__ */ new Date();
  for (const text of notificationTexts(entry)) {
    for (const match of text.matchAll(TASK_NOTIFICATION)) {
      const toolUseId = NOTIFICATION_TOOL_USE_ID.exec(match[1])?.[1];
      const status = NOTIFICATION_STATUS.exec(match[1])?.[1];
      const agent = toolUseId ? state.agentMap.get(toolUseId) : void 0;
      if (agent && agent.status === "running" && status && status !== "running") {
        agent.status = "completed";
        agent.endTime = timestamp;
      }
    }
  }
}
async function parseTranscript(transcriptPath, budgetMs = PARSE_BUDGET_MS) {
  const deadline = Date.now() + budgetMs;
  const empty = {
    tools: [],
    agents: [],
    todos: []
  };
  if (!transcriptPath || !fs2.existsSync(transcriptPath)) {
    return empty;
  }
  const transcriptState = readTranscriptFileState(transcriptPath);
  if (!transcriptState) {
    return empty;
  }
  const cached = readTranscriptCacheFile(transcriptPath);
  if (cached && cached.complete !== false && cached.transcriptState.mtimeMs === transcriptState.mtimeMs && cached.transcriptState.size === transcriptState.size) {
    return deserializeTranscriptData(cached.data);
  }
  let state = null;
  let startOffset = 0;
  if (cached && typeof cached.offset === "number" && cached.offset > 0 && cached.offset <= transcriptState.size && transcriptState.size >= cached.transcriptState.size) {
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
        processLine(line, state);
      } catch {
      }
    }, deadline);
    const { offset, tail } = read;
    newOffset = offset;
    complete = read.complete;
    if (tail) {
      const trimmed = tail.trim();
      if (!trimmed) {
        newOffset += Buffer.byteLength(tail, "utf8");
      } else {
        try {
          processLine(trimmed, state);
          newOffset += Buffer.byteLength(tail, "utf8");
        } catch {
        }
      }
    }
    parsedCleanly = true;
  } catch {
  }
  const result = complete ? deriveResult(state) : { ...empty, sessionStart: state.sessionStart, sessionName: state.customTitle ?? state.latestSlug, partial: true };
  if (parsedCleanly) {
    writeTranscriptCache(transcriptPath, transcriptState, newOffset, complete, state, result);
  }
  return result;
}
function processEntry(entry, state) {
  const timestamp = entry.timestamp ? new Date(entry.timestamp) : /* @__PURE__ */ new Date();
  if (!state.sessionStart && entry.timestamp) {
    state.sessionStart = timestamp;
  }
  if (entry.type && entry.type !== "assistant" && entry.type !== "user") return;
  const content = entry.message?.content;
  if (!content || !Array.isArray(content)) return;
  const { toolMap, agentMap, taskIdToIndex, latestTodos } = state;
  for (const block of content) {
    if (block.type === "tool_use" && block.id && block.name) {
      const toolEntry = {
        id: block.id,
        name: sanitizeText(block.name),
        target: extractTarget(block.name, block.input),
        status: "running",
        startTime: timestamp
      };
      if (block.name === "Task" || block.name === "Agent") {
        const input = block.input;
        const agentEntry = {
          id: block.id,
          type: sanitizeOptional(input?.subagent_type) ?? "unknown",
          model: sanitizeOptional(input?.model),
          description: sanitizeOptional(input?.description),
          status: "running",
          startTime: timestamp
        };
        agentMap.set(block.id, agentEntry);
      } else if (block.name === "TodoWrite") {
        const input = block.input;
        if (input?.todos && Array.isArray(input.todos)) {
          const contentToTaskIds = /* @__PURE__ */ new Map();
          for (const [taskId, idx] of taskIdToIndex) {
            if (idx < latestTodos.length) {
              const content2 = latestTodos[idx].content;
              const ids = contentToTaskIds.get(content2) ?? [];
              ids.push(taskId);
              contentToTaskIds.set(content2, ids);
            }
          }
          latestTodos.length = 0;
          taskIdToIndex.clear();
          latestTodos.push(...input.todos.map((todo) => ({ ...todo, content: sanitizeOptional(todo.content) ?? "" })));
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
      } else if (block.name === "TaskCreate") {
        const input = block.input;
        const subject = typeof input?.subject === "string" ? input.subject : "";
        const description = typeof input?.description === "string" ? input.description : "";
        const content2 = sanitizeText(subject || description) || "Untitled task";
        const status = normalizeTaskStatus(input?.status) ?? "pending";
        latestTodos.push({ content: content2, status });
        const rawTaskId = input?.taskId;
        const taskId = typeof rawTaskId === "string" || typeof rawTaskId === "number" ? String(rawTaskId) : block.id;
        if (taskId) {
          taskIdToIndex.set(taskId, latestTodos.length - 1);
        }
      } else if (block.name === "TaskUpdate") {
        const input = block.input;
        const index = resolveTaskIndex(input?.taskId, taskIdToIndex, latestTodos);
        if (index !== null) {
          const status = input?.status === "deleted" ? "deleted" : normalizeTaskStatus(input?.status);
          if (status) {
            latestTodos[index].status = status;
          }
          const subject = typeof input?.subject === "string" ? input.subject : "";
          const description = typeof input?.description === "string" ? input.description : "";
          const content2 = sanitizeText(subject || description);
          if (content2) {
            latestTodos[index].content = content2;
          }
        }
      } else {
        toolMap.set(block.id, toolEntry);
      }
    }
    if (block.type === "tool_result" && block.tool_use_id) {
      const tool = toolMap.get(block.tool_use_id);
      if (tool) {
        tool.status = block.is_error ? "error" : "completed";
        tool.endTime = timestamp;
        if (!block.is_error) clearRecoveredMcpServer(tool.name, state);
      }
      const agent = agentMap.get(block.tool_use_id);
      if (agent) {
        if (entry.toolUseResult?.isAsync !== true) {
          agent.status = "completed";
          agent.endTime = timestamp;
        }
        const resolvedModel = entry.toolUseResult?.resolvedModel;
        if (typeof resolvedModel === "string" && resolvedModel) {
          agent.model = sanitizeText(resolvedModel);
        }
      }
    }
  }
  if (entry.type === "assistant" && content.some((b) => b.type === "text") && !content.some((b) => b.type === "tool_use")) {
    for (const tool of toolMap.values()) {
      if (tool.status === "running" && tool.startTime.getTime() <= timestamp.getTime()) {
        tool.status = "completed";
        tool.endTime = timestamp;
      }
    }
  }
}
function clearRecoveredMcpServer(toolName, state) {
  if (state.failedMcpServers.length === 0 || !toolName.startsWith("mcp__")) return;
  state.failedMcpServers = state.failedMcpServers.filter(
    (server) => !toolName.startsWith(`mcp__${server.replace(/[^a-zA-Z0-9_-]/g, "_")}__`)
  );
}
function extractTarget(toolName, input) {
  if (!input) return void 0;
  switch (toolName) {
    case "Read":
    case "Write":
    case "Edit":
      return sanitizeOptional(input.file_path) ?? sanitizeOptional(input.path);
    case "Glob":
    case "Grep":
      return sanitizeOptional(input.pattern);
    case "Bash": {
      const cmd = sanitizeOptional(input.command);
      if (!cmd) return void 0;
      return cmd.slice(0, 30) + (cmd.length > 30 ? "..." : "");
    }
  }
  return void 0;
}
function resolveTaskIndex(taskId, taskIdToIndex, latestTodos) {
  if (typeof taskId === "string" || typeof taskId === "number") {
    const key = String(taskId);
    const mapped = taskIdToIndex.get(key);
    if (typeof mapped === "number") {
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
function normalizeTaskStatus(status) {
  if (typeof status !== "string") return null;
  switch (status) {
    case "pending":
    case "not_started":
      return "pending";
    case "in_progress":
    case "running":
      return "in_progress";
    case "completed":
    case "complete":
    case "done":
      return "completed";
    default:
      return null;
  }
}

// src/config.ts
import * as fs3 from "node:fs";
import * as path3 from "node:path";
var DEFAULT_ELEMENT_ORDER = [
  "project",
  "context",
  "usage",
  "session",
  "memory",
  "environment",
  "tools",
  "agents",
  "todos"
];
var KNOWN_ELEMENTS = new Set(DEFAULT_ELEMENT_ORDER);
var DEFAULT_CONFIG = {
  lineLayout: "expanded",
  showSeparators: false,
  pathLevels: 2,
  elementOrder: [...DEFAULT_ELEMENT_ORDER],
  pet: {
    enabled: false,
    style: "cat",
    position: "right",
    minWidth: 80,
    rightMargin: 8,
    roamWidth: 26,
    debug: false
  },
  gitStatus: {
    enabled: true,
    showDirty: true,
    showAheadBehind: true,
    showFileStats: false,
    pushWarningThreshold: 0,
    pushCriticalThreshold: 0,
    compact: false
  },
  display: {
    showModel: true,
    showProject: true,
    showContextBar: true,
    contextValue: "percent",
    showConfigCounts: true,
    showCost: true,
    showDuration: false,
    showTokenBreakdown: true,
    showUsage: true,
    usageBarEnabled: true,
    showTools: true,
    showAgents: true,
    showTodos: true,
    showMemoryUsage: false,
    showSessionTokens: false,
    showOutputStyle: false,
    autocompactBuffer: "enabled",
    usageThreshold: 0,
    sevenDayThreshold: 80,
    environmentThreshold: 0,
    modelFormat: "full",
    modelOverride: "",
    customLine: "",
    showBurnHeat: false,
    showCacheGlyph: false,
    showAutocompactMarker: false,
    showSparkline: false,
    showEffort: false,
    showSessionName: false,
    showLinesChanged: false,
    showPr: false,
    contextBarFrom: 0,
    showCompactEta: false,
    showUsageForecast: true,
    showUsagePace: false,
    showMcpFailures: false
  },
  colors: {
    context: "#f4a7b9",
    usage: "#c9a0c0",
    warning: "#f5c87a",
    usageWarning: "#e8a0b4",
    critical: "#f07090",
    model: "#f4a7b9",
    project: "#f9c4d4",
    git: "#e8a0b4",
    gitBranch: "#d98aa0",
    label: "dim",
    custom: 208,
    tools: "#a8d4f5",
    burnLow: "#f4a7b9",
    burnHigh: "#f07090"
  }
};
function getConfigPath() {
  const homeDir = getHomeDir();
  return path3.join(getHudPluginDir(homeDir), "config.json");
}
function validatePathLevels(value) {
  return value === 1 || value === 2 || value === 3;
}
function validateLineLayout(value) {
  return value === "compact" || value === "expanded";
}
function validateAutocompactBuffer(value) {
  return value === "enabled" || value === "disabled";
}
function validateContextValue(value) {
  return value === "percent" || value === "tokens" || value === "remaining" || value === "both";
}
function validateModelFormat(value) {
  return value === "full" || value === "compact" || value === "short";
}
function validateColorName(value) {
  return value === "dim" || value === "red" || value === "green" || value === "yellow" || value === "magenta" || value === "cyan" || value === "brightBlue" || value === "brightMagenta";
}
var HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
function validateColorValue(value) {
  if (validateColorName(value)) return true;
  if (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 255) return true;
  if (typeof value === "string" && HEX_COLOR_PATTERN.test(value)) return true;
  return false;
}
function validateElementOrder(value) {
  if (!Array.isArray(value) || value.length === 0) {
    return [...DEFAULT_ELEMENT_ORDER];
  }
  const seen = /* @__PURE__ */ new Set();
  const elementOrder = [];
  for (const item of value) {
    if (typeof item !== "string" || !KNOWN_ELEMENTS.has(item)) {
      continue;
    }
    const element = item;
    if (seen.has(element)) {
      continue;
    }
    seen.add(element);
    elementOrder.push(element);
  }
  return elementOrder.length > 0 ? elementOrder : [...DEFAULT_ELEMENT_ORDER];
}
function migrateConfig(userConfig) {
  const migrated = { ...userConfig };
  if ("layout" in userConfig && !("lineLayout" in userConfig)) {
    if (typeof userConfig.layout === "string") {
      if (userConfig.layout === "separators") {
        migrated.lineLayout = "compact";
        migrated.showSeparators = true;
      } else {
        migrated.lineLayout = "compact";
        migrated.showSeparators = false;
      }
    } else if (typeof userConfig.layout === "object" && userConfig.layout !== null) {
      const obj = userConfig.layout;
      if (typeof obj.lineLayout === "string") migrated.lineLayout = obj.lineLayout;
      if (typeof obj.showSeparators === "boolean") migrated.showSeparators = obj.showSeparators;
      if (typeof obj.pathLevels === "number") migrated.pathLevels = obj.pathLevels;
    }
    delete migrated.layout;
  }
  return migrated;
}
function validateThreshold(value, fallback, max = 100) {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(max, value));
}
function validateCountThreshold(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.floor(value));
}
function mergeConfig(userConfig) {
  const migrated = migrateConfig(userConfig);
  const lineLayout = validateLineLayout(migrated.lineLayout) ? migrated.lineLayout : DEFAULT_CONFIG.lineLayout;
  const showSeparators = typeof migrated.showSeparators === "boolean" ? migrated.showSeparators : DEFAULT_CONFIG.showSeparators;
  const pathLevels = validatePathLevels(migrated.pathLevels) ? migrated.pathLevels : DEFAULT_CONFIG.pathLevels;
  const elementOrder = validateElementOrder(migrated.elementOrder);
  const gitStatus = {
    enabled: typeof migrated.gitStatus?.enabled === "boolean" ? migrated.gitStatus.enabled : DEFAULT_CONFIG.gitStatus.enabled,
    showDirty: typeof migrated.gitStatus?.showDirty === "boolean" ? migrated.gitStatus.showDirty : DEFAULT_CONFIG.gitStatus.showDirty,
    showAheadBehind: typeof migrated.gitStatus?.showAheadBehind === "boolean" ? migrated.gitStatus.showAheadBehind : DEFAULT_CONFIG.gitStatus.showAheadBehind,
    showFileStats: typeof migrated.gitStatus?.showFileStats === "boolean" ? migrated.gitStatus.showFileStats : DEFAULT_CONFIG.gitStatus.showFileStats,
    pushWarningThreshold: validateCountThreshold(migrated.gitStatus?.pushWarningThreshold),
    pushCriticalThreshold: validateCountThreshold(migrated.gitStatus?.pushCriticalThreshold),
    compact: typeof migrated.gitStatus?.compact === "boolean" ? migrated.gitStatus.compact : DEFAULT_CONFIG.gitStatus.compact
  };
  const display = {
    showModel: typeof migrated.display?.showModel === "boolean" ? migrated.display.showModel : DEFAULT_CONFIG.display.showModel,
    showProject: typeof migrated.display?.showProject === "boolean" ? migrated.display.showProject : DEFAULT_CONFIG.display.showProject,
    showContextBar: typeof migrated.display?.showContextBar === "boolean" ? migrated.display.showContextBar : DEFAULT_CONFIG.display.showContextBar,
    contextValue: validateContextValue(migrated.display?.contextValue) ? migrated.display.contextValue : DEFAULT_CONFIG.display.contextValue,
    showConfigCounts: typeof migrated.display?.showConfigCounts === "boolean" ? migrated.display.showConfigCounts : DEFAULT_CONFIG.display.showConfigCounts,
    showCost: typeof migrated.display?.showCost === "boolean" ? migrated.display.showCost : DEFAULT_CONFIG.display.showCost,
    showDuration: typeof migrated.display?.showDuration === "boolean" ? migrated.display.showDuration : DEFAULT_CONFIG.display.showDuration,
    showTokenBreakdown: typeof migrated.display?.showTokenBreakdown === "boolean" ? migrated.display.showTokenBreakdown : DEFAULT_CONFIG.display.showTokenBreakdown,
    showUsage: typeof migrated.display?.showUsage === "boolean" ? migrated.display.showUsage : DEFAULT_CONFIG.display.showUsage,
    usageBarEnabled: typeof migrated.display?.usageBarEnabled === "boolean" ? migrated.display.usageBarEnabled : DEFAULT_CONFIG.display.usageBarEnabled,
    showTools: typeof migrated.display?.showTools === "boolean" ? migrated.display.showTools : DEFAULT_CONFIG.display.showTools,
    showAgents: typeof migrated.display?.showAgents === "boolean" ? migrated.display.showAgents : DEFAULT_CONFIG.display.showAgents,
    showTodos: typeof migrated.display?.showTodos === "boolean" ? migrated.display.showTodos : DEFAULT_CONFIG.display.showTodos,
    showMemoryUsage: typeof migrated.display?.showMemoryUsage === "boolean" ? migrated.display.showMemoryUsage : DEFAULT_CONFIG.display.showMemoryUsage,
    showSessionTokens: typeof migrated.display?.showSessionTokens === "boolean" ? migrated.display.showSessionTokens : DEFAULT_CONFIG.display.showSessionTokens,
    showOutputStyle: typeof migrated.display?.showOutputStyle === "boolean" ? migrated.display.showOutputStyle : DEFAULT_CONFIG.display.showOutputStyle,
    autocompactBuffer: validateAutocompactBuffer(migrated.display?.autocompactBuffer) ? migrated.display.autocompactBuffer : DEFAULT_CONFIG.display.autocompactBuffer,
    usageThreshold: validateThreshold(migrated.display?.usageThreshold, DEFAULT_CONFIG.display.usageThreshold),
    sevenDayThreshold: validateThreshold(migrated.display?.sevenDayThreshold, DEFAULT_CONFIG.display.sevenDayThreshold),
    environmentThreshold: validateThreshold(migrated.display?.environmentThreshold, DEFAULT_CONFIG.display.environmentThreshold),
    modelFormat: validateModelFormat(migrated.display?.modelFormat) ? migrated.display.modelFormat : DEFAULT_CONFIG.display.modelFormat,
    modelOverride: typeof migrated.display?.modelOverride === "string" ? migrated.display.modelOverride.slice(0, 80) : DEFAULT_CONFIG.display.modelOverride,
    customLine: typeof migrated.display?.customLine === "string" ? migrated.display.customLine.slice(0, 80) : DEFAULT_CONFIG.display.customLine,
    showBurnHeat: typeof migrated.display?.showBurnHeat === "boolean" ? migrated.display.showBurnHeat : DEFAULT_CONFIG.display.showBurnHeat,
    showCacheGlyph: typeof migrated.display?.showCacheGlyph === "boolean" ? migrated.display.showCacheGlyph : DEFAULT_CONFIG.display.showCacheGlyph,
    showAutocompactMarker: typeof migrated.display?.showAutocompactMarker === "boolean" ? migrated.display.showAutocompactMarker : DEFAULT_CONFIG.display.showAutocompactMarker,
    showSparkline: typeof migrated.display?.showSparkline === "boolean" ? migrated.display.showSparkline : DEFAULT_CONFIG.display.showSparkline,
    showEffort: typeof migrated.display?.showEffort === "boolean" ? migrated.display.showEffort : DEFAULT_CONFIG.display.showEffort,
    showSessionName: typeof migrated.display?.showSessionName === "boolean" ? migrated.display.showSessionName : DEFAULT_CONFIG.display.showSessionName,
    showLinesChanged: typeof migrated.display?.showLinesChanged === "boolean" ? migrated.display.showLinesChanged : DEFAULT_CONFIG.display.showLinesChanged,
    showPr: typeof migrated.display?.showPr === "boolean" ? migrated.display.showPr : DEFAULT_CONFIG.display.showPr,
    contextBarFrom: validateThreshold(migrated.display?.contextBarFrom, DEFAULT_CONFIG.display.contextBarFrom),
    showCompactEta: typeof migrated.display?.showCompactEta === "boolean" ? migrated.display.showCompactEta : DEFAULT_CONFIG.display.showCompactEta,
    showUsageForecast: typeof migrated.display?.showUsageForecast === "boolean" ? migrated.display.showUsageForecast : DEFAULT_CONFIG.display.showUsageForecast,
    showUsagePace: typeof migrated.display?.showUsagePace === "boolean" ? migrated.display.showUsagePace : DEFAULT_CONFIG.display.showUsagePace,
    showMcpFailures: typeof migrated.display?.showMcpFailures === "boolean" ? migrated.display.showMcpFailures : DEFAULT_CONFIG.display.showMcpFailures
  };
  const colors = {
    context: validateColorValue(migrated.colors?.context) ? migrated.colors.context : DEFAULT_CONFIG.colors.context,
    usage: validateColorValue(migrated.colors?.usage) ? migrated.colors.usage : DEFAULT_CONFIG.colors.usage,
    warning: validateColorValue(migrated.colors?.warning) ? migrated.colors.warning : DEFAULT_CONFIG.colors.warning,
    usageWarning: validateColorValue(migrated.colors?.usageWarning) ? migrated.colors.usageWarning : DEFAULT_CONFIG.colors.usageWarning,
    critical: validateColorValue(migrated.colors?.critical) ? migrated.colors.critical : DEFAULT_CONFIG.colors.critical,
    model: validateColorValue(migrated.colors?.model) ? migrated.colors.model : DEFAULT_CONFIG.colors.model,
    project: validateColorValue(migrated.colors?.project) ? migrated.colors.project : DEFAULT_CONFIG.colors.project,
    git: validateColorValue(migrated.colors?.git) ? migrated.colors.git : DEFAULT_CONFIG.colors.git,
    gitBranch: validateColorValue(migrated.colors?.gitBranch) ? migrated.colors.gitBranch : DEFAULT_CONFIG.colors.gitBranch,
    label: validateColorValue(migrated.colors?.label) ? migrated.colors.label : DEFAULT_CONFIG.colors.label,
    custom: validateColorValue(migrated.colors?.custom) ? migrated.colors.custom : DEFAULT_CONFIG.colors.custom,
    tools: validateColorValue(migrated.colors?.tools) ? migrated.colors.tools : DEFAULT_CONFIG.colors.tools,
    burnLow: validateColorValue(migrated.colors?.burnLow) ? migrated.colors.burnLow : DEFAULT_CONFIG.colors.burnLow,
    burnHigh: validateColorValue(migrated.colors?.burnHigh) ? migrated.colors.burnHigh : DEFAULT_CONFIG.colors.burnHigh
  };
  const terminalWidth = typeof migrated.terminalWidth === "number" && migrated.terminalWidth > 0 ? migrated.terminalWidth : void 0;
  const p = migrated.pet ?? {};
  const pet = {
    enabled: typeof p.enabled === "boolean" ? p.enabled : DEFAULT_CONFIG.pet.enabled,
    style: p.style === "cat" || p.style === "claude" ? p.style : DEFAULT_CONFIG.pet.style,
    position: p.position === "left" || p.position === "right" ? p.position : DEFAULT_CONFIG.pet.position,
    minWidth: typeof p.minWidth === "number" && Number.isFinite(p.minWidth) && p.minWidth >= 0 ? Math.floor(p.minWidth) : DEFAULT_CONFIG.pet.minWidth,
    rightMargin: typeof p.rightMargin === "number" && Number.isFinite(p.rightMargin) && p.rightMargin >= 0 ? Math.floor(p.rightMargin) : DEFAULT_CONFIG.pet.rightMargin,
    roamWidth: typeof p.roamWidth === "number" && Number.isFinite(p.roamWidth) && p.roamWidth >= 13 ? Math.floor(p.roamWidth) : DEFAULT_CONFIG.pet.roamWidth,
    debug: typeof p.debug === "boolean" ? p.debug : DEFAULT_CONFIG.pet.debug
  };
  return { lineLayout, showSeparators, pathLevels, elementOrder, gitStatus, display, colors, terminalWidth, pet };
}
async function loadConfig() {
  const configPath = getConfigPath();
  try {
    if (!fs3.existsSync(configPath)) {
      return mergeConfig({});
    }
    const content = fs3.readFileSync(configPath, "utf-8");
    const userConfig = JSON.parse(content);
    return mergeConfig(userConfig);
  } catch {
    return mergeConfig({});
  }
}

// src/types.ts
function isLimitReached(data) {
  return data.fiveHour === 100 || data.sevenDay === 100;
}

// src/render/colors.ts
var RESET = "\x1B[0m";
var DIM = "\x1B[2m";
var RED = "\x1B[31m";
var GREEN = "\x1B[32m";
var YELLOW = "\x1B[33m";
var MAGENTA = "\x1B[35m";
var CYAN = "\x1B[36m";
var BRIGHT_BLUE = "\x1B[94m";
var BRIGHT_MAGENTA = "\x1B[95m";
var CLAUDE_ORANGE = "\x1B[38;5;208m";
var ANSI_BY_NAME = {
  dim: DIM,
  red: RED,
  green: GREEN,
  yellow: YELLOW,
  magenta: MAGENTA,
  cyan: CYAN,
  brightBlue: BRIGHT_BLUE,
  brightMagenta: BRIGHT_MAGENTA
};
function hexToAnsi(hex) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `\x1B[38;2;${r};${g};${b}m`;
}
function resolveAnsi(value, fallback) {
  if (value === void 0 || value === null) {
    return fallback;
  }
  if (typeof value === "number") {
    return `\x1B[38;5;${value}m`;
  }
  if (typeof value === "string" && value.startsWith("#") && value.length === 7) {
    return hexToAnsi(value);
  }
  return ANSI_BY_NAME[value] ?? fallback;
}
function colorize(text, color) {
  return `${color}${text}${RESET}`;
}
function withOverride(text, value, fallback) {
  return colorize(text, resolveAnsi(value, fallback));
}
function green(text) {
  return colorize(text, GREEN);
}
function yellow(text) {
  return colorize(text, YELLOW);
}
function red(text) {
  return colorize(text, RED);
}
function cyan(text) {
  return colorize(text, CYAN);
}
function magenta(text) {
  return colorize(text, MAGENTA);
}
function dim(text) {
  return colorize(text, DIM);
}
function model(text, colors) {
  return withOverride(text, colors?.model, CYAN);
}
function project(text, colors) {
  return withOverride(text, colors?.project, YELLOW);
}
function git(text, colors) {
  return withOverride(text, colors?.git, MAGENTA);
}
function tools(text, colors) {
  return withOverride(text, colors?.tools, CYAN);
}
function gitBranch(text, colors) {
  return withOverride(text, colors?.gitBranch, CYAN);
}
function label(text, colors) {
  return withOverride(text, colors?.label, DIM);
}
function custom(text, colors) {
  return withOverride(text, colors?.custom, CLAUDE_ORANGE);
}
function warning(text, colors) {
  return colorize(text, resolveAnsi(colors?.warning, YELLOW));
}
function critical(text, colors) {
  return colorize(text, resolveAnsi(colors?.critical, RED));
}
function getContextColor(percent, colors) {
  if (percent >= 85) return resolveAnsi(colors?.critical, RED);
  if (percent >= 70) return resolveAnsi(colors?.warning, YELLOW);
  return resolveAnsi(colors?.context, GREEN);
}
function getQuotaColor(percent, colors) {
  if (percent >= 90) return resolveAnsi(colors?.critical, RED);
  if (percent >= 75) return resolveAnsi(colors?.usageWarning, BRIGHT_MAGENTA);
  return resolveAnsi(colors?.usage, BRIGHT_BLUE);
}
function quotaBar(percent, width = 10, colors) {
  const safeWidth = Number.isFinite(width) ? Math.max(0, Math.round(width)) : 0;
  const safePercent = Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 0;
  const filled = Math.round(safePercent / 100 * safeWidth);
  const empty = safeWidth - filled;
  const color = getQuotaColor(safePercent, colors);
  return `${color}${"\u2588".repeat(filled)}${DIM}${"\u2591".repeat(empty)}${RESET}`;
}
function quotaBrailleBar(percent, width = 8, colors) {
  const safeWidth = Number.isFinite(width) ? Math.max(1, Math.round(width)) : 1;
  const safePercent = Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 0;
  const color = getQuotaColor(safePercent, colors);
  const columns = Math.round(safePercent / 100 * safeWidth * 2);
  const full = Math.min(safeWidth, Math.floor(columns / 2));
  let bar = "\u28FF".repeat(full);
  let used = full;
  if (used < safeWidth && columns % 2 === 1) {
    bar += "\u2847";
    used += 1;
  }
  const empty = safeWidth - used;
  return `${color}${bar}${DIM}${"\u2804".repeat(empty)}${RESET}`;
}
function coloredBar(percent, width = 10, colors) {
  const safeWidth = Number.isFinite(width) ? Math.max(0, Math.round(width)) : 0;
  const safePercent = Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 0;
  const filled = Math.round(safePercent / 100 * safeWidth);
  const empty = safeWidth - filled;
  const color = getContextColor(safePercent, colors);
  return `${color}${"\u2588".repeat(filled)}${DIM}${"\u2591".repeat(empty)}${RESET}`;
}
function burnHeatColor(velocity, colors) {
  if (velocity >= 2e3) return resolveAnsi(colors?.burnHigh, "\x1B[38;2;240;112;144m");
  if (velocity >= 500) return resolveAnsi(colors?.usage, MAGENTA);
  return resolveAnsi(colors?.burnLow, "\x1B[38;2;244;167;185m");
}
function coloredBarWithMarker(percent, width = 10, markerPercent, burnColor, colors) {
  const safeWidth = Number.isFinite(width) ? Math.max(0, Math.round(width)) : 0;
  const safePercent = Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 0;
  const filled = Math.round(safePercent / 100 * safeWidth);
  const markerIndex = Math.min(safeWidth - 1, Math.max(0, Math.round(markerPercent / 100 * safeWidth)));
  const fillColor = burnColor ?? getContextColor(safePercent, colors);
  const cells = [];
  for (let i = 0; i < safeWidth; i++) {
    cells.push(i < filled ? "\u2588" : "\u2591");
  }
  if (safeWidth > 0) cells[markerIndex] = "\u250A";
  const filledCells = cells.slice(0, filled).join("");
  const emptyCells = cells.slice(filled).join("");
  return `${fillColor}${filledCells}${DIM}${emptyCells}${RESET}`;
}

// src/utils/terminal.ts
import * as fs4 from "node:fs";
import * as tty from "node:tty";
var UNKNOWN_TERMINAL_WIDTH = 100;
var STATUSLINE_GUTTER = 4;
var GUTTER_MIN_WIDTH = 40;
function validCols(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : null;
}
function queryControllingTerminal() {
  const ttyPath = process.platform === "win32" ? "\\\\.\\CONOUT$" : "/dev/tty";
  let fd = null;
  try {
    fd = fs4.openSync(ttyPath, "w");
    if (!tty.isatty(fd)) {
      fs4.closeSync(fd);
      return null;
    }
    const stream = new tty.WriteStream(fd);
    const cols = validCols(stream.columns);
    stream.destroy();
    return cols;
  } catch {
    if (fd !== null) {
      try {
        fs4.closeSync(fd);
      } catch {
      }
    }
    return null;
  }
}
function getWidthCandidates() {
  return {
    stdout: validCols(process.stdout?.columns),
    env: validCols(Number.parseInt(process.env.COLUMNS ?? "", 10)),
    stderr: validCols(process.stderr?.columns),
    controlling: queryControllingTerminal()
  };
}
function getTerminalWidth() {
  const c = getWidthCandidates();
  if (c.stdout !== null) {
    return c.stdout;
  }
  const pool = [c.env, c.controlling, c.stderr].filter((v) => v !== null);
  if (pool.length > 0) {
    const width = Math.min(...pool);
    return width >= GUTTER_MIN_WIDTH ? width - STATUSLINE_GUTTER : width;
  }
  return UNKNOWN_TERMINAL_WIDTH;
}
function getAdaptiveBarWidth(cols) {
  const width = cols ?? getTerminalWidth();
  if (width >= 100) return 10;
  if (width >= 60) return 6;
  return 4;
}

// src/pricing.ts
var PRICING = {
  "claude-fable-5-2": { inputPerMTok: 8, outputPerMTok: 40, cacheReadPerMTok: 0.2, cacheWritePerMTok: 10 },
  "claude-mythos-5-2": { inputPerMTok: 8, outputPerMTok: 40, cacheReadPerMTok: 0.2, cacheWritePerMTok: 10 },
  "claude-fable-5-1": { inputPerMTok: 10, outputPerMTok: 50, cacheReadPerMTok: 0.25, cacheWritePerMTok: 12.5 },
  "claude-mythos-5-1": { inputPerMTok: 10, outputPerMTok: 50, cacheReadPerMTok: 0.25, cacheWritePerMTok: 12.5 },
  "claude-fable-5": { inputPerMTok: 10, outputPerMTok: 50, cacheReadPerMTok: 1, cacheWritePerMTok: 12.5 },
  "claude-opus-5-6": { inputPerMTok: 4, outputPerMTok: 20, cacheReadPerMTok: 0.2, cacheWritePerMTok: 5 },
  "claude-opus-5-5": { inputPerMTok: 4, outputPerMTok: 20, cacheReadPerMTok: 0.2, cacheWritePerMTok: 5 },
  "claude-opus-5": { inputPerMTok: 5, outputPerMTok: 25, cacheReadPerMTok: 0.5, cacheWritePerMTok: 6.25 },
  "claude-opus-4": { inputPerMTok: 5, outputPerMTok: 25, cacheReadPerMTok: 0.5, cacheWritePerMTok: 6.25 },
  "claude-opus-4-1": { inputPerMTok: 15, outputPerMTok: 75, cacheReadPerMTok: 1.5, cacheWritePerMTok: 18.75 },
  "claude-sonnet-5-6": { inputPerMTok: 2, outputPerMTok: 10, cacheReadPerMTok: 0.1, cacheWritePerMTok: 2.5 },
  "claude-sonnet-5-5": { inputPerMTok: 2, outputPerMTok: 10, cacheReadPerMTok: 0.1, cacheWritePerMTok: 2.5 },
  "claude-sonnet-5": { inputPerMTok: 2, outputPerMTok: 10, cacheReadPerMTok: 0.2, cacheWritePerMTok: 2.5 },
  "claude-sonnet-4": { inputPerMTok: 3, outputPerMTok: 15, cacheReadPerMTok: 0.3, cacheWritePerMTok: 3.75 },
  // Prompts over 100k tokens cost 5x this, and session totals do not say which were.
  "claude-haiku-5-5": { inputPerMTok: 0.1, outputPerMTok: 0.5, cacheReadPerMTok: 0.01, cacheWritePerMTok: 0.125, approximate: true },
  "claude-haiku-4": { inputPerMTok: 1, outputPerMTok: 5, cacheReadPerMTok: 0.1, cacheWritePerMTok: 1.25 },
  "claude-3-5-sonnet": { inputPerMTok: 3, outputPerMTok: 15, cacheReadPerMTok: 0.3, cacheWritePerMTok: 3.75 },
  "claude-3-5-haiku": { inputPerMTok: 0.8, outputPerMTok: 4, cacheReadPerMTok: 0.08, cacheWritePerMTok: 1 }
};
var CACHE_WRITE_1H_INPUT_MULTIPLIER = 2;
var FAMILY_FALLBACK = {
  fable: "claude-fable-5-2",
  mythos: "claude-mythos-5-2",
  opus: "claude-opus-5-6",
  sonnet: "claude-sonnet-5-6",
  haiku: "claude-haiku-5-5"
};
var DEFAULT_RATE = { inputPerMTok: 3, outputPerMTok: 15, cacheReadPerMTok: 0.3, cacheWritePerMTok: 3.75 };
function lookupRateInfo(modelId) {
  const lower = modelId.toLowerCase();
  let bestKey = "";
  for (const key of Object.keys(PRICING)) {
    if (lower.includes(key) && key.length > bestKey.length) {
      bestKey = key;
    }
  }
  if (bestKey) {
    return { rate: PRICING[bestKey], known: PRICING[bestKey].approximate !== true };
  }
  for (const family of Object.keys(FAMILY_FALLBACK)) {
    if (lower.includes(family)) {
      return { rate: PRICING[FAMILY_FALLBACK[family]], known: false };
    }
  }
  return { rate: DEFAULT_RATE, known: false };
}
function lookupRate(modelId) {
  return lookupRateInfo(modelId).rate;
}
function isRateKnown(modelId) {
  return lookupRateInfo(modelId).known;
}
function toFiniteNumber(value) {
  return Number.isFinite(value) ? value : 0;
}
function estimateCostFromTokens(modelName, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, cacheWrite1hTokens = 0) {
  const rate = lookupRate(modelName);
  const write1h = Math.min(cacheWrite1hTokens, cacheWriteTokens);
  const cost = (inputTokens * rate.inputPerMTok + outputTokens * rate.outputPerMTok + cacheReadTokens * rate.cacheReadPerMTok + (cacheWriteTokens - write1h) * rate.cacheWritePerMTok + write1h * rate.inputPerMTok * CACHE_WRITE_1H_INPUT_MULTIPLIER) / 1e6;
  return Number.isFinite(cost) ? cost : null;
}
function estimateCost(stdin) {
  const modelName = stdin.model?.id ?? stdin.model?.display_name ?? "";
  const usage = stdin.context_window?.current_usage;
  const inputTokens = toFiniteNumber(usage?.input_tokens);
  const outputTokens = toFiniteNumber(usage?.output_tokens);
  const cacheReadTokens = toFiniteNumber(usage?.cache_read_input_tokens);
  const cacheWriteTokens = toFiniteNumber(usage?.cache_creation_input_tokens);
  const totalTokens = inputTokens + outputTokens;
  const rate = lookupRate(modelName);
  const cost = (inputTokens * rate.inputPerMTok + outputTokens * rate.outputPerMTok + cacheReadTokens * rate.cacheReadPerMTok + cacheWriteTokens * rate.cacheWritePerMTok) / 1e6;
  return { cost: Number.isFinite(cost) ? cost : null, totalTokens };
}
function getReportedCost(stdin) {
  const reported = stdin?.cost?.total_cost_usd;
  return typeof reported === "number" && Number.isFinite(reported) && reported >= 0 ? reported : null;
}

// src/render/format.ts
function formatTokens(n) {
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(0)}k`;
  return n.toString();
}
function formatContextValue(ctx, percent, mode) {
  const totalTokens = getTotalTokens(ctx.stdin);
  const size = ctx.stdin.context_window?.context_window_size ?? 0;
  if (mode === "tokens") {
    return size > 0 ? `${formatTokens(totalTokens)}/${formatTokens(size)}` : formatTokens(totalTokens);
  }
  if (mode === "both") {
    return size > 0 ? `${percent}% (${formatTokens(totalTokens)}/${formatTokens(size)})` : `${percent}%`;
  }
  if (mode === "remaining") {
    return `${Math.max(0, 100 - percent)}%`;
  }
  return `${percent}%`;
}
function modelLabel(id) {
  return id.replace(/\[[^\]]*\]$/, "").replace(/^claude-/, "").replace(/-\d{8}$/, "").replace(/-(\d+)-(\d+)$/, " $1.$2").replace(/-(\d+)$/, " $1").replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}
var SPARK_LEVELS = ["\u2581", "\u2582", "\u2583", "\u2584", "\u2585", "\u2586", "\u2587"];
function sparkline(series, cols = 4) {
  if (series.length === 0) return "";
  const max = Math.max(...series);
  const level = (v) => max <= 0 ? 0 : Math.round(Math.max(0, v) / max * (SPARK_LEVELS.length - 1));
  const out = [];
  for (let i = 0; i < cols; i++) {
    const idx = cols === 1 ? series.length - 1 : Math.round(i / (cols - 1) * (series.length - 1));
    out.push(SPARK_LEVELS[level(series[idx])]);
  }
  return out.join("");
}
function formatDurationMs(ms) {
  if (ms < 1e3) return "<1s";
  if (ms < 6e4) return `${Math.round(ms / 1e3)}s`;
  const totalSecs = Math.floor(ms / 1e3);
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  if (mins < 60) return `${mins}m${secs}s`;
  const hours = Math.floor(mins / 60);
  return `${hours}h${mins % 60}m`;
}
function formatMinutes(totalMins) {
  const mins = Math.max(0, Math.round(totalMins));
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hours}h${rem}m` : `${hours}h`;
}
function formatResetTime(resetAt) {
  if (!resetAt) return "";
  const diffMs = resetAt.getTime() - Date.now();
  if (diffMs <= 0) return "";
  const diffMins = Math.ceil(diffMs / 6e4);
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
function formatUsagePercent(percent, colors) {
  if (percent === null) return label("--", colors);
  const color = getQuotaColor(percent, colors);
  return `${color}${percent}%${RESET}`;
}
function formatUsageWindowPart({
  label: windowLabel,
  percent,
  resetAt,
  colors,
  usageBarEnabled,
  barWidth,
  forceLabel = false
}) {
  const usageDisplay = formatUsagePercent(percent, colors);
  const reset = formatResetTime(resetAt);
  const styledLabel = label(windowLabel, colors);
  const resetGlyph = reset ? ` \u21BA ${reset}` : "";
  if (usageBarEnabled) {
    const body = `${quotaBrailleBar(percent ?? 0, barWidth, colors)} ${usageDisplay}${resetGlyph}`;
    return forceLabel ? `${styledLabel} ${body}` : body;
  }
  return `${styledLabel} ${usageDisplay}${resetGlyph}`;
}
var HOUR_MS = 60 * 60 * 1e3;
var FIVE_HOUR_WINDOW_MS = 5 * HOUR_MS;
var SEVEN_DAY_WINDOW_MS = 7 * 24 * HOUR_MS;
var PACE_MIN_PERCENT = 10;
var PACE_MIN_ELAPSED_RATIO = 0.1;
var PACE_WARNING_PERCENT = 90;
var PACE_LIMIT_PERCENT = 100;
var PACE_MAX_SHOWN = 200;
function projectWindowPercent(percent, resetAt, windowMs, now = Date.now()) {
  if (percent === null || percent < PACE_MIN_PERCENT || !resetAt) return null;
  const remainingMs = resetAt.getTime() - now;
  const elapsedRatio = 1 - remainingMs / windowMs;
  if (remainingMs <= 0 || elapsedRatio < PACE_MIN_ELAPSED_RATIO) return null;
  return Math.round(percent / elapsedRatio);
}
function formatPace(projected, colors) {
  if (projected === null) return "";
  const text = `\u2192 ${projected > PACE_MAX_SHOWN ? `${PACE_MAX_SHOWN}%+` : `${projected}%`}`;
  if (projected > PACE_LIMIT_PERCENT) return ` ${critical(text, colors)}`;
  if (projected >= PACE_WARNING_PERCENT) return ` ${warning(text, colors)}`;
  return ` ${dim(text)}`;
}
var MAX_FAILED_MCP_SHOWN = 2;
var MAX_MCP_NAME = 20;
function formatMcpFailures(ctx, prefixed) {
  const failed = ctx.config?.display?.showMcpFailures === true ? ctx.transcript.failedMcpServers ?? [] : [];
  if (failed.length === 0) return "";
  const names = failed.slice(0, MAX_FAILED_MCP_SHOWN).map((server) => {
    const name = server.replace(/^claude\.ai /, "");
    return name.length > MAX_MCP_NAME ? `${name.slice(0, MAX_MCP_NAME - 1)}\u2026` : name;
  });
  const hidden = failed.length - names.length;
  return critical(`\u26A0 ${prefixed ? "MCP " : ""}${names.join(", ")}${hidden > 0 ? ` +${hidden}` : ""}`, ctx.config?.colors);
}

// src/render/lines/project.ts
import * as fs5 from "node:fs";
import * as path4 from "node:path";
import { pathToFileURL } from "node:url";
function hyperlink(uri, text) {
  const esc = "\x1B";
  const st = "\\";
  return `${esc}]8;;${sanitizeText(uri)}${esc}${st}${text}${esc}]8;;${esc}${st}`;
}
function renderProjectLine(ctx) {
  const display = ctx.config?.display;
  const colors = ctx.config?.colors;
  const parts = [];
  let projectPart = null;
  if (display?.showProject !== false && ctx.stdin.cwd) {
    const segments = ctx.stdin.cwd.split(/[/\\]/).filter(Boolean);
    const pathLevels = ctx.config?.pathLevels ?? 1;
    const projectPath = segments.length > 0 ? segments.slice(-pathLevels).join("/") : "/";
    const coloredProject = project(sanitizeText(projectPath), colors);
    projectPart = hyperlink(pathToFileURL(ctx.stdin.cwd).href, coloredProject);
  }
  let gitPart = "";
  const gitConfig = ctx.config?.gitStatus;
  const showGit = gitConfig?.enabled ?? true;
  if (showGit && ctx.gitStatus) {
    const branchText = ctx.gitStatus.branch + ((gitConfig?.showDirty ?? true) && ctx.gitStatus.isDirty ? "*" : "");
    const worktree = ctx.stdin.workspace?.git_worktree ?? ctx.stdin.worktree?.name;
    const coloredBranch = gitBranch(branchText, colors) + (worktree ? dim(` wt:${worktree}`) : "");
    const linkedBranch = ctx.gitStatus.branchUrl ? hyperlink(ctx.gitStatus.branchUrl, coloredBranch) : coloredBranch;
    const gitInner = [linkedBranch];
    if (gitConfig?.showAheadBehind) {
      if (ctx.gitStatus.ahead > 0) gitInner.push(formatAheadCount(ctx.gitStatus.ahead, gitConfig, colors));
      if (ctx.gitStatus.behind > 0) gitInner.push(gitBranch(`\u2193 ${ctx.gitStatus.behind}`, colors));
    }
    if (gitConfig?.showFileStats && ctx.gitStatus.lineDiff) {
      const { added, deleted } = ctx.gitStatus.lineDiff;
      const diffParts = [];
      if (added > 0) diffParts.push(green(`+${added}`));
      if (deleted > 0) diffParts.push(red(`-${deleted}`));
      if (diffParts.length > 0) gitInner.push(`[${diffParts.join(" ")}]`);
    }
    gitPart = gitConfig?.compact ? gitInner.join(" ") : `${git("git:(", colors)}${gitInner.join(" ")}${git(")", colors)}`;
  }
  const prPart = display?.showPr === true ? formatPrBadge(ctx, colors) : "";
  const location = [projectPart, gitPart, prPart].filter(Boolean).join(" ");
  if (location) {
    parts.push(location);
  }
  if (display?.showModel !== false) {
    const currentModel = formatModelName(getModelName(ctx.stdin), ctx.config?.display?.modelFormat, ctx.config?.display?.modelOverride);
    const providerLabel = getProviderLabel(ctx.stdin);
    const currentDisplay = providerLabel ? `${currentModel} | ${providerLabel}` : currentModel;
    let badge = model(`[${currentDisplay}]`, colors);
    if (display?.showEffort === true && ctx.effortLevel) {
      badge += ` ${dim(ctx.effortLevel)}`;
    }
    const modifiers = formatModelModifiers(ctx);
    parts.push(modifiers ? `${badge} ${modifiers}` : badge);
  }
  if (ctx.extraLabel) {
    parts.push(label(ctx.extraLabel, colors));
  }
  const customLine = display?.customLine;
  if (customLine) {
    parts.push(custom(customLine, colors));
  }
  if (parts.length === 0) {
    return null;
  }
  return parts.join(" \u2502 ");
}
function formatModelModifiers(ctx) {
  const colors = ctx.config?.colors;
  const mods = [];
  if (ctx.stdin.fast_mode === true) mods.push(warning("fast", colors));
  if (ctx.stdin.thinking?.enabled === false) mods.push(dim("no-think"));
  const agent = ctx.stdin.agent?.name?.trim();
  if (agent) mods.push(label(`@${agent}`, colors));
  return mods.join(" ");
}
var PR_REVIEW_GLYPHS = {
  approved: "\u2713",
  changes_requested: "\u2717",
  draft: "\u270E"
};
function formatPrBadge(ctx, colors) {
  const pr = ctx.stdin.pr;
  if (!pr?.number) return "";
  const prefix = pr.kind === "mr" ? "!" : "#";
  const glyph = pr.review_state ? PR_REVIEW_GLYPHS[pr.review_state] ?? "" : "";
  const raw = `${prefix}${pr.number}${glyph ? ` ${glyph}` : ""}`;
  const text = pr.review_state === "approved" ? green(raw) : pr.review_state === "changes_requested" ? red(raw) : pr.review_state === "draft" ? dim(raw) : gitBranch(raw, colors);
  return pr.url ? hyperlink(pr.url, text) : text;
}
function formatAheadCount(ahead, gitConfig, colors) {
  const value = `\u2191 ${ahead}`;
  const criticalThreshold = gitConfig?.pushCriticalThreshold ?? 0;
  const warningThreshold = gitConfig?.pushWarningThreshold ?? 0;
  if (criticalThreshold > 0 && ahead >= criticalThreshold) {
    return critical(value, colors);
  }
  if (warningThreshold > 0 && ahead >= warningThreshold) {
    return warning(value, colors);
  }
  return gitBranch(value, colors);
}
function renderGitFilesLine(ctx, terminalWidth = null) {
  const gitConfig = ctx.config?.gitStatus;
  if (!(gitConfig?.showFileStats ?? false)) return null;
  if (!ctx.gitStatus?.fileStats) return null;
  const { trackedFiles, untracked } = ctx.gitStatus.fileStats;
  if (trackedFiles.length === 0 && untracked === 0) return null;
  if (terminalWidth !== null && terminalWidth < 60) return null;
  const cwd = ctx.stdin.cwd;
  const mtimeOf2 = (fullPath) => {
    if (!cwd) return 0;
    try {
      return fs5.statSync(path4.join(cwd, fullPath)).mtimeMs;
    } catch {
      return 0;
    }
  };
  const sorted = trackedFiles.map((file) => ({ file, mtime: mtimeOf2(file.fullPath) })).sort((a, b) => b.mtime - a.mtime).map(({ file }) => file);
  const shown = sorted.slice(0, 6);
  const overflow = sorted.length - shown.length;
  const statParts = [];
  for (const trackedFile of shown) {
    const prefix = trackedFile.type === "added" ? green("+") : trackedFile.type === "deleted" ? red("-") : yellow("~");
    const coloredName = trackedFile.type === "added" ? green(trackedFile.basename) : trackedFile.type === "deleted" ? red(trackedFile.basename) : yellow(trackedFile.basename);
    const linkedName = cwd ? hyperlink(pathToFileURL(path4.join(cwd, trackedFile.fullPath)).href, coloredName) : coloredName;
    let entry = `${prefix}${linkedName}`;
    if (trackedFile.lineDiff) {
      const diffParts = [];
      if (trackedFile.lineDiff.added > 0) diffParts.push(green(`+${trackedFile.lineDiff.added}`));
      if (trackedFile.lineDiff.deleted > 0) diffParts.push(red(`-${trackedFile.lineDiff.deleted}`));
      if (diffParts.length > 0) {
        entry += dim(`(${diffParts.join(" ")})`);
      }
    }
    statParts.push(entry);
  }
  if (overflow > 0) statParts.push(dim(`+${overflow} more`));
  if (untracked > 0) statParts.push(dim(`?${untracked}`));
  return statParts.join("  ");
}

// src/render/session-line.ts
var DEBUG = process.env.DEBUG?.includes("claude-hud") || process.env.DEBUG === "*";
function buildCacheGlyph(ctx, enabled) {
  if (!enabled) return "";
  const promptCache = ctx.stdin.prompt_cache;
  if (promptCache) {
    if (promptCache.warm === false) return " \u25CB ";
    const hitRatio = promptCache.hit_ratio;
    if (typeof hitRatio === "number" && Number.isFinite(hitRatio)) {
      return cacheGlyphForRatio(hitRatio);
    }
  }
  const usage = ctx.stdin.context_window?.current_usage;
  if (!usage) return "";
  const cacheRead = usage.cache_read_input_tokens ?? 0;
  const input = usage.input_tokens ?? 0;
  const total = cacheRead + input;
  if (total === 0) return "";
  return cacheGlyphForRatio(cacheRead / total);
}
function cacheGlyphForRatio(ratio) {
  if (ratio >= 0.85) return "";
  if (ratio >= 0.5) return " \u25D1 ";
  return " \u25CB ";
}
function renderSessionLine(ctx) {
  const model2 = formatModelName(getModelName(ctx.stdin), ctx.config?.display?.modelFormat, ctx.config?.display?.modelOverride);
  const rawPercent = getContextPercent(ctx.stdin);
  const bufferedPercent = getBufferedPercent(ctx.stdin);
  const autocompactMode = ctx.config?.display?.autocompactBuffer ?? "enabled";
  const percent = autocompactMode === "disabled" ? rawPercent : bufferedPercent;
  if (DEBUG && autocompactMode === "disabled") {
    console.error(`[claude-hud:context] autocompactBuffer=disabled, showing raw ${rawPercent}% (buffered would be ${bufferedPercent}%)`);
  }
  const colors = ctx.config?.colors;
  const barWidth = getAdaptiveBarWidth(ctx.terminalWidth);
  const display = ctx.config?.display;
  const markerPercent = (1 - AUTOCOMPACT_BUFFER_PERCENT) * 100;
  const bar = display?.showAutocompactMarker === true ? coloredBarWithMarker(rawPercent, barWidth, markerPercent, void 0, colors) : coloredBar(percent, barWidth, colors);
  const parts = [];
  const contextValueMode = display?.contextValue ?? "percent";
  const contextValue = formatContextValue(ctx, percent, contextValueMode);
  const cacheGlyph = buildCacheGlyph(ctx, display?.showCacheGlyph === true);
  const contextValueDisplay = `${getContextColor(percent, colors)}${contextValue}${RESET}${cacheGlyph}`;
  const providerLabel = getProviderLabel(ctx.stdin);
  const modelQualifier = providerLabel ?? void 0;
  const modelDisplay = modelQualifier ? `${model2} | ${modelQualifier}` : model2;
  const modifiers = formatModelModifiers(ctx);
  const modelBadge = `${model(`[${modelDisplay}]`, colors)}${modifiers ? ` ${modifiers}` : ""}`;
  const showBar = display?.showContextBar !== false && percent >= (display?.contextBarFrom ?? 0);
  if (display?.showModel !== false && showBar) {
    parts.push(`${modelBadge} ${bar} ${contextValueDisplay}`);
  } else if (display?.showModel !== false) {
    parts.push(`${modelBadge} ${contextValueDisplay}`);
  } else if (showBar) {
    parts.push(`${bar} ${contextValueDisplay}`);
  } else {
    parts.push(contextValueDisplay);
  }
  let projectPart = null;
  if (display?.showProject !== false && ctx.stdin.cwd) {
    const segments = ctx.stdin.cwd.split(/[/\\]/).filter(Boolean);
    const pathLevels = ctx.config?.pathLevels ?? 1;
    const projectPath = segments.length > 0 ? segments.slice(-pathLevels).join("/") : "/";
    projectPart = project(sanitizeText(projectPath), colors);
  }
  let gitPart = "";
  const gitConfig = ctx.config?.gitStatus;
  const showGit = gitConfig?.enabled ?? true;
  if (showGit && ctx.gitStatus) {
    const gitParts = [ctx.gitStatus.branch];
    if ((gitConfig?.showDirty ?? true) && ctx.gitStatus.isDirty) {
      gitParts.push("*");
    }
    if (gitConfig?.showAheadBehind) {
      if (ctx.gitStatus.ahead > 0) gitParts.push(` \u2191 ${ctx.gitStatus.ahead}`);
      if (ctx.gitStatus.behind > 0) gitParts.push(` \u2193 ${ctx.gitStatus.behind}`);
    }
    if (gitConfig?.showFileStats && ctx.gitStatus.fileStats) {
      const { modified, added, deleted, untracked } = ctx.gitStatus.fileStats;
      const statParts = [];
      if (modified > 0) statParts.push(`!${modified}`);
      if (added > 0) statParts.push(`+${added}`);
      if (deleted > 0) statParts.push(`\u2718 ${deleted}`);
      if (untracked > 0) statParts.push(`?${untracked}`);
      if (statParts.length > 0) gitParts.push(` ${statParts.join(" ")}`);
    }
    gitPart = gitConfig?.compact ? gitBranch(gitParts.join(""), colors) : `${git("git:(", colors)}${gitBranch(gitParts.join(""), colors)}${git(")", colors)}`;
  }
  if (projectPart && gitPart) {
    parts.push(`${projectPart} ${gitPart}`);
  } else if (projectPart) {
    parts.push(projectPart);
  } else if (gitPart) {
    parts.push(gitPart);
  }
  if (display?.showCost === true) {
    const reported = getReportedCost(ctx.stdin);
    if (reported !== null) {
      parts.push(label(`$${reported.toFixed(2)}`, colors));
    } else {
      const { cost } = estimateCost(ctx.stdin);
      if (cost !== null) {
        const modelName = ctx.stdin.model?.id ?? ctx.stdin.model?.display_name ?? "";
        const prefix = isRateKnown(modelName) ? "$" : "~$";
        parts.push(label(`${prefix}${cost.toFixed(2)}`, colors));
      }
    }
  }
  let mcpCountShown = false;
  if (display?.showConfigCounts !== false) {
    const totalCounts = ctx.claudeMdCount + ctx.rulesCount + ctx.mcpCount + ctx.hooksCount;
    const envThreshold = display?.environmentThreshold ?? 0;
    if (totalCounts > 0 && totalCounts >= envThreshold) {
      if (ctx.claudeMdCount > 0) parts.push(label(`${ctx.claudeMdCount} CLAUDE.md`, colors));
      if (ctx.rulesCount > 0) parts.push(label(`${ctx.rulesCount} rules`, colors));
      if (ctx.mcpCount > 0) {
        const failures = formatMcpFailures(ctx, false);
        parts.push(label(`${ctx.mcpCount} MCPs`, colors) + (failures ? ` ${failures}` : ""));
        mcpCountShown = true;
      }
      if (ctx.hooksCount > 0) parts.push(label(`${ctx.hooksCount} hooks`, colors));
    }
  }
  if (!mcpCountShown) {
    const failures = formatMcpFailures(ctx, true);
    if (failures) parts.push(failures);
  }
  if (display?.showUsage !== false && ctx.usageData && !providerLabel) {
    if (isLimitReached(ctx.usageData)) {
      const resetTime = ctx.usageData.fiveHour === 100 ? formatResetTime(ctx.usageData.fiveHourResetAt) : formatResetTime(ctx.usageData.sevenDayResetAt);
      parts.push(critical(`\u26A0 Limit reached${resetTime ? ` (resets ${resetTime})` : ""}`, colors));
    } else {
      const usageThreshold = display?.usageThreshold ?? 0;
      const fiveHour = ctx.usageData.fiveHour;
      const sevenDay = ctx.usageData.sevenDay;
      const effectiveUsage = Math.max(fiveHour ?? 0, sevenDay ?? 0);
      const showQuotaWindows = fiveHour !== null || sevenDay !== null || !ctx.usageData.spend;
      if (showQuotaWindows && effectiveUsage >= usageThreshold) {
        const usageBarEnabled = display?.usageBarEnabled ?? true;
        const showPace = display?.showUsagePace === true;
        const fiveHourPace = showPace ? projectWindowPercent(fiveHour, ctx.usageData.fiveHourResetAt, FIVE_HOUR_WINDOW_MS) : null;
        const sevenDayPace = showPace ? projectWindowPercent(sevenDay, ctx.usageData.sevenDayResetAt, SEVEN_DAY_WINDOW_MS) : null;
        if (fiveHour === null && sevenDay !== null) {
          parts.push(formatUsageWindowPart({
            label: "Weekly",
            percent: sevenDay,
            resetAt: ctx.usageData.sevenDayResetAt,
            colors,
            usageBarEnabled,
            barWidth,
            forceLabel: true
          }) + formatPace(sevenDayPace, colors));
        } else {
          const fiveHourPart = formatUsageWindowPart({
            label: "5h",
            percent: fiveHour,
            resetAt: ctx.usageData.fiveHourResetAt,
            colors,
            usageBarEnabled,
            barWidth
          }) + formatPace(fiveHourPace, colors);
          const sevenDayThreshold = display?.sevenDayThreshold ?? 80;
          if (sevenDay !== null && (sevenDay >= sevenDayThreshold || (sevenDayPace ?? 0) >= PACE_WARNING_PERCENT)) {
            const sevenDayPart = formatUsageWindowPart({
              label: "Weekly",
              percent: sevenDay,
              resetAt: ctx.usageData.sevenDayResetAt,
              colors,
              usageBarEnabled,
              barWidth,
              forceLabel: true
            }) + formatPace(sevenDayPace, colors);
            parts.push(`${label("Usage", colors)} ${fiveHourPart}`);
            parts.push(sevenDayPart);
          } else {
            parts.push(`${label("Usage", colors)} ${fiveHourPart}`);
          }
        }
      }
      const spend = ctx.usageData.spend;
      if (spend) {
        parts.push(formatUsageWindowPart({
          label: "$",
          percent: spend.percent,
          resetAt: spend.resetAt,
          colors,
          usageBarEnabled: display?.usageBarEnabled ?? true,
          barWidth,
          forceLabel: true
        }));
      }
    }
  }
  if (display?.showSessionTokens && ctx.transcript.sessionTokens) {
    const st = ctx.transcript.sessionTokens;
    const total = st.inputTokens + st.outputTokens + st.cacheCreationTokens + st.cacheReadTokens;
    if (total > 0) {
      const tokText = `tok: ${formatTokens(total)} (in: ${formatTokens(st.inputTokens)}, out: ${formatTokens(st.outputTokens)})`;
      const heatOn = display?.showBurnHeat === true && ctx.burnRate != null;
      parts.push(heatOn ? `${burnHeatColor(ctx.burnRate, colors)}${tokText}${RESET}` : label(tokText, colors));
    }
  }
  if (display?.showDuration === true && ctx.sessionDuration) {
    parts.push(label(ctx.sessionDuration, colors));
  }
  if (ctx.extraLabel) {
    parts.push(label(ctx.extraLabel, colors));
  }
  const customLine = display?.customLine;
  if (customLine) {
    parts.push(custom(customLine, colors));
  }
  let line = parts.join(" \u2502 ");
  if (display?.showTokenBreakdown !== false && percent >= 85) {
    const usage = ctx.stdin.context_window?.current_usage;
    if (usage) {
      const input = formatTokens(usage.input_tokens ?? 0);
      const cache = formatTokens((usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0));
      line += label(` (in: ${input}, cache: ${cache})`, colors);
    }
  }
  return line;
}

// src/render/tools-line.ts
var SHOW_ELAPSED_AFTER_MS = 3e3;
var MAX_ERROR_TOOLS = 4;
var RECENT_ERROR_MS = 10 * 60 * 1e3;
function renderToolsLine(ctx) {
  const { tools: tools2 } = ctx.transcript;
  const colors = ctx.config?.colors;
  if (tools2.length === 0) {
    return null;
  }
  const parts = [];
  const runningTools = tools2.filter((t) => t.status === "running");
  const completedTools = tools2.filter((t) => t.status === "completed" || t.status === "error");
  const now = Date.now();
  for (const tool of runningTools.slice(-2)) {
    const target = tool.target ? formatTarget(tool.name, tool.target) : "";
    const elapsedMs = now - tool.startTime.getTime();
    const elapsed = elapsedMs >= SHOW_ELAPSED_AFTER_MS ? ` ${yellow(formatDurationMs(elapsedMs))}` : "";
    parts.push(`${yellow("\u25D0")} ${cyan(tool.name)}${elapsed}${target ? label(`: ${target}`, colors) : ""}`);
  }
  const errorCounts = /* @__PURE__ */ new Map();
  for (const tool of completedTools) {
    const failedAt = (tool.endTime ?? tool.startTime).getTime();
    if (tool.status === "error" && now - failedAt <= RECENT_ERROR_MS) {
      errorCounts.set(tool.name, (errorCounts.get(tool.name) ?? 0) + 1);
    }
  }
  const errorParts = Array.from(errorCounts.entries()).sort((a, b) => b[1] - a[1]).slice(0, MAX_ERROR_TOOLS).map(([name, errors]) => `${tools(name, colors)} ${red(`${errors}\u2717`)}`);
  if (errorParts.length > 0) {
    parts.push(errorParts.join("  "));
  }
  if (parts.length === 0) {
    return null;
  }
  return parts.join("  ");
}
var PATH_TOOLS = /* @__PURE__ */ new Set(["Read", "Write", "Edit"]);
var MAX_TARGET = 30;
function formatTarget(toolName, target) {
  if (PATH_TOOLS.has(toolName)) return truncatePath(target);
  const alreadyCut = target.endsWith("...");
  const oneLine = target.replace(/\s+/g, " ").replace(/\.\.\.$/, "");
  if (!alreadyCut && oneLine.length <= MAX_TARGET) return oneLine;
  return `${oneLine.slice(0, MAX_TARGET - 1)}\u2026`;
}
function truncatePath(path14, maxLen = 20) {
  const normalizedPath = path14.replace(/\\/g, "/");
  if (normalizedPath.length <= maxLen) return normalizedPath;
  const parts = normalizedPath.split("/");
  const filename = parts.pop() || normalizedPath;
  if (filename.length >= maxLen) {
    return filename.slice(0, maxLen - 3) + "...";
  }
  return ".../" + filename;
}

// src/render/agents-line.ts
var MAX_RECENT_COMPLETED = 2;
var MAX_AGENTS_SHOWN = 3;
var STALE_RUNNING_AGENT_MS = 6 * 60 * 60 * 1e3;
var COMPLETED_AGENT_LINGER_MS = 10 * 60 * 1e3;
function renderAgentsLine(ctx) {
  const { agents } = ctx.transcript;
  const colors = ctx.config?.colors;
  const now = Date.now();
  const runningAgents = agents.filter(
    (a) => a.status === "running" && now - a.startTime.getTime() < STALE_RUNNING_AGENT_MS
  );
  const recentCompleted = agents.filter((a) => a.status === "completed" && now - (a.endTime ?? a.startTime).getTime() < COMPLETED_AGENT_LINGER_MS).slice(-MAX_RECENT_COMPLETED);
  const seen = /* @__PURE__ */ new Set();
  const toShow = [...runningAgents, ...recentCompleted].filter((a) => {
    if (seen.has(a.id)) return false;
    seen.add(a.id);
    return true;
  }).slice(-MAX_AGENTS_SHOWN);
  if (toShow.length === 0) {
    return null;
  }
  const lines = [];
  for (const agent of toShow) {
    lines.push(formatAgent(agent, colors));
  }
  return lines.join("\n");
}
function getStatusIcon(status) {
  switch (status) {
    case "running":
      return yellow("\u25D0");
    case "completed":
    default:
      return green("\u2713");
  }
}
function formatAgent(agent, colors) {
  const statusIcon = getStatusIcon(agent.status);
  const type = magenta(agent.type);
  const modelText = agent.model?.startsWith("claude-") ? modelLabel(agent.model) : agent.model;
  const model2 = modelText ? label(`[${modelText}]`, colors) : "";
  const desc = agent.description ? label(`: ${truncateDesc(agent.description)}`, colors) : "";
  const elapsed = formatElapsed(agent);
  return `${statusIcon} ${type}${model2 ? ` ${model2}` : ""}${desc} ${label(`(${elapsed})`, colors)}`;
}
function truncateDesc(desc, maxLen = 40) {
  if (desc.length <= maxLen) return desc;
  return desc.slice(0, maxLen - 3) + "...";
}
function formatElapsed(agent) {
  const now = Date.now();
  const start = agent.startTime.getTime();
  const end = agent.endTime?.getTime() ?? now;
  return formatDurationMs(Math.max(0, end - start));
}

// src/render/todos-line.ts
var TODO_BAR_WIDTH = 5;
function renderTodosLine(ctx) {
  const { todos } = ctx.transcript;
  const colors = ctx.config?.colors;
  if (!todos || todos.length === 0) {
    return null;
  }
  const inProgress = todos.find((todo) => todo.status === "in_progress");
  const completed = todos.filter((todo) => todo.status === "completed").length;
  const total = todos.length;
  if (!inProgress) {
    if (completed === total && total > 0) {
      return `${green("\u2713")} All todos complete ${label(`(${completed}/${total})`, colors)}`;
    }
    return null;
  }
  const content = truncateContent(inProgress.content);
  const bar = quotaBar(total > 0 ? completed / total * 100 : 0, TODO_BAR_WIDTH, colors);
  const progress = `${bar} ${label(`${completed}/${total}`, colors)}`;
  return `${yellow("\u25B8")} ${content} ${progress}`;
}
function truncateContent(content, maxLen = 50) {
  if (content.length <= maxLen) return content;
  return content.slice(0, maxLen - 3) + "...";
}

// src/render/lines/identity.ts
var DEBUG2 = process.env.DEBUG?.includes("claude-hud") || process.env.DEBUG === "*";
var COMPACT_WARNING_MIN = 15;
var COMPACT_CRITICAL_MIN = 5;
var CACHE_EXPIRY_WARN_SEC = 120;
function formatCacheExpiry(ctx, nowMs) {
  const cache = ctx.stdin.prompt_cache;
  if (!cache?.warm || typeof cache.expires_at !== "number") return null;
  const remainingSec = cache.expires_at - nowMs / 1e3;
  if (remainingSec <= 0 || remainingSec > CACHE_EXPIRY_WARN_SEC) return null;
  return remainingSec < 60 ? `cache ${Math.ceil(remainingSec)}s` : `cache ${Math.ceil(remainingSec / 60)}m`;
}
function renderIdentityLine(ctx) {
  const rawPercent = getContextPercent(ctx.stdin);
  const bufferedPercent = getBufferedPercent(ctx.stdin);
  const autocompactMode = ctx.config?.display?.autocompactBuffer ?? "enabled";
  const percent = autocompactMode === "disabled" ? rawPercent : bufferedPercent;
  const colors = ctx.config?.colors;
  if (DEBUG2 && autocompactMode === "disabled") {
    console.error(
      `[claude-hud:context] autocompactBuffer=disabled, showing raw ${rawPercent}% (buffered would be ${bufferedPercent}%)`
    );
  }
  const display = ctx.config?.display;
  const contextValueMode = display?.contextValue ?? "percent";
  const contextValue = formatContextValue(ctx, percent, contextValueMode);
  const cacheGlyph = buildCacheGlyph(ctx, display?.showCacheGlyph === true);
  const contextValueDisplay = `${getContextColor(percent, colors)}${contextValue}${RESET}${cacheGlyph}`;
  const barWidth = getAdaptiveBarWidth(ctx.terminalWidth);
  const markerPercent = (1 - AUTOCOMPACT_BUFFER_PERCENT) * 100;
  const contextBar = display?.showAutocompactMarker === true ? coloredBarWithMarker(rawPercent, barWidth, markerPercent, void 0, colors) : coloredBar(percent, barWidth, colors);
  let line = display?.showContextBar !== false && percent >= (display?.contextBarFrom ?? 0) ? `${label("Context", colors)} ${contextBar} ${contextValueDisplay}` : `${label("Context", colors)} ${contextValueDisplay}`;
  if (display?.showCompactEta !== false && ctx.compactEtaMin != null && ctx.compactEtaMin >= 0 && ctx.compactEtaMin <= 120) {
    const etaText = ` compact in ~${formatMinutes(ctx.compactEtaMin)}`;
    line += ctx.compactEtaMin <= COMPACT_CRITICAL_MIN ? critical(etaText, colors) : ctx.compactEtaMin <= COMPACT_WARNING_MIN ? warning(etaText, colors) : label(etaText, colors);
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
        (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0)
      );
      line += label(` (in: ${input}, cache: ${cache})`, colors);
    }
  }
  return line;
}

// src/render/lines/environment.ts
function renderEnvironmentLine(ctx) {
  const display = ctx.config?.display;
  const totalCounts = ctx.claudeMdCount + ctx.rulesCount + ctx.mcpCount + ctx.hooksCount;
  const threshold = display?.environmentThreshold ?? 0;
  const showCounts = display?.showConfigCounts !== false;
  const showOutputStyle = display?.showOutputStyle === true;
  const colors = ctx.config?.colors;
  const parts = [];
  let mcpCountShown = false;
  if (showCounts && totalCounts >= threshold && totalCounts > 0) {
    if (ctx.claudeMdCount > 0) {
      parts.push(label(`${ctx.claudeMdCount} CLAUDE.md`, colors));
    }
    if (ctx.rulesCount > 0) {
      parts.push(label(`${ctx.rulesCount} rules`, colors));
    }
    if (ctx.mcpCount > 0) {
      const failures = formatMcpFailures(ctx, false);
      parts.push(label(`${ctx.mcpCount} MCPs`, colors) + (failures ? ` ${failures}` : ""));
      mcpCountShown = true;
    }
    if (ctx.hooksCount > 0) {
      parts.push(label(`${ctx.hooksCount} hooks`, colors));
    }
  }
  if (showOutputStyle && ctx.outputStyle) {
    parts.push(label(`style: ${ctx.outputStyle}`, colors));
  }
  if (!mcpCountShown) {
    const failures = formatMcpFailures(ctx, true);
    if (failures) parts.push(failures);
  }
  if (parts.length === 0) {
    return null;
  }
  return parts.join(label(" \u2502 ", colors));
}

// src/render/lines/usage.ts
var MIN_SESSIONS_SHOWN = 2;
function renderUsageLine(ctx) {
  const quota = renderQuotaWindows(ctx);
  const sessions = quota && (ctx.activeSessions ?? 0) >= MIN_SESSIONS_SHOWN ? label(`${ctx.activeSessions} sessions`, ctx.config?.colors) : null;
  const windows = [quota, sessions].filter(Boolean).join(" \u2502 ") || null;
  const spend = ctx.config?.display?.showUsage === false || !ctx.usageData?.spend ? null : formatSpendPart(ctx, ctx.usageData.spend);
  if (windows && spend) return `${windows} \u2502 ${spend}`;
  return windows ?? spend;
}
function formatSpendPart(ctx, spend) {
  const colors = ctx.config?.colors;
  const barWidth = Math.min(getAdaptiveBarWidth(ctx.terminalWidth), 8);
  const part = formatUsageWindowPart({
    label: "[$]",
    percent: spend.percent,
    resetAt: spend.resetAt,
    colors,
    usageBarEnabled: ctx.config?.display?.usageBarEnabled ?? true,
    barWidth,
    forceLabel: true
  });
  if (spend.usedUsd === null || spend.limitUsd === null) return part;
  return `${part} ${label(`$${Math.round(spend.usedUsd)}/$${Math.round(spend.limitUsd)}`, colors)}`;
}
function renderQuotaWindows(ctx) {
  const display = ctx.config?.display;
  const colors = ctx.config?.colors;
  if (display?.showUsage === false) return null;
  if (!ctx.usageData) return null;
  if (getProviderLabel(ctx.stdin)) return null;
  if (isLimitReached(ctx.usageData)) {
    const resetTime = ctx.usageData.fiveHour === 100 ? formatResetTime(ctx.usageData.fiveHourResetAt) : formatResetTime(ctx.usageData.sevenDayResetAt);
    return critical(`\u26A0 Limit reached${resetTime ? ` (resets ${resetTime})` : ""}`, colors);
  }
  const fiveHour = ctx.usageData.fiveHour;
  const sevenDay = ctx.usageData.sevenDay;
  const showFiveHour = fiveHour !== null && fiveHour >= (display?.usageThreshold ?? 0);
  const { fiveHourResetAt, sevenDayResetAt } = ctx.usageData;
  const showPace = display?.showUsagePace === true;
  const fiveHourPace = showPace ? projectWindowPercent(fiveHour, fiveHourResetAt, FIVE_HOUR_WINDOW_MS) : null;
  const sevenDayPace = showPace ? projectWindowPercent(sevenDay, sevenDayResetAt, SEVEN_DAY_WINDOW_MS) : null;
  const showSevenDay = sevenDay !== null && (fiveHour === null || sevenDay >= (display?.sevenDayThreshold ?? 80) || (sevenDayPace ?? 0) >= PACE_WARNING_PERCENT);
  const usageBarEnabled = display?.usageBarEnabled ?? true;
  const barWidth = Math.min(getAdaptiveBarWidth(ctx.terminalWidth), 8);
  const windowPart = (label2, percent, resetAt) => formatUsageWindowPart({ label: label2, percent, resetAt, colors, usageBarEnabled, barWidth, forceLabel: true });
  const parts = [];
  if (showFiveHour) {
    parts.push(windowPart("[5h]", fiveHour, fiveHourResetAt) + formatPace(fiveHourPace, colors));
  } else if (fiveHour !== null) {
    parts.push(`${label("5h", colors)} ${formatUsagePercent(fiveHour, colors)}${formatPace(fiveHourPace, colors)}`);
  }
  if (showSevenDay) parts.push(windowPart("[wk]", sevenDay, sevenDayResetAt) + formatPace(sevenDayPace, colors));
  return parts.length > 0 ? parts.join(" \u2502 ") : null;
}

// src/memory.ts
import os2 from "node:os";
function parseVmStat(output) {
  const pageSizeMatch = output.match(/page size of (\d+) bytes/);
  if (!pageSizeMatch) return null;
  const activeMatch = output.match(/Pages active:\s+(\d+)/);
  const wiredMatch = output.match(/Pages wired down:\s+(\d+)/);
  if (!activeMatch || !wiredMatch) return null;
  return {
    pageSize: Number(pageSizeMatch[1]),
    active: Number(activeMatch[1]),
    wired: Number(wiredMatch[1])
  };
}
var readDefaultMemory = () => ({
  totalBytes: os2.totalmem(),
  freeBytes: os2.freemem()
});
var readMacOSMemory = async () => {
  try {
    const { execFileSync } = await import("node:child_process");
    const output = execFileSync("/usr/bin/vm_stat", {
      encoding: "utf8",
      timeout: 5e3
    });
    const parsed = parseVmStat(output);
    if (!parsed) return readDefaultMemory();
    const totalBytes = os2.totalmem();
    const usedBytes = (parsed.active + parsed.wired) * parsed.pageSize;
    return { totalBytes, freeBytes: totalBytes - usedBytes };
  } catch {
    return readDefaultMemory();
  }
};
var readMemory = process.platform === "darwin" ? readMacOSMemory : readDefaultMemory;
async function getMemoryUsage() {
  try {
    const { totalBytes, freeBytes } = await readMemory();
    if (!Number.isFinite(totalBytes) || totalBytes <= 0) {
      return null;
    }
    const safeFreeBytes = Number.isFinite(freeBytes) ? Math.min(Math.max(freeBytes, 0), totalBytes) : 0;
    const usedBytes = totalBytes - safeFreeBytes;
    const usedPercent = Math.round(usedBytes / totalBytes * 100);
    return {
      totalBytes,
      usedBytes,
      freeBytes: safeFreeBytes,
      usedPercent: Math.min(Math.max(usedPercent, 0), 100)
    };
  } catch {
    return null;
  }
}
function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const fractionDigits = value >= 10 || unitIndex === 0 ? 0 : 1;
  return `${value.toFixed(fractionDigits)} ${units[unitIndex]}`;
}

// src/render/lines/memory.ts
function renderMemoryLine(ctx) {
  const display = ctx.config?.display;
  const colors = ctx.config?.colors;
  if (ctx.config?.lineLayout !== "expanded") {
    return null;
  }
  if (display?.showMemoryUsage !== true) {
    return null;
  }
  if (!ctx.memoryUsage) {
    return null;
  }
  const memoryLabel = label("Approx RAM", colors);
  const percentColor = getQuotaColor(ctx.memoryUsage.usedPercent, colors);
  const percent = `${percentColor}${ctx.memoryUsage.usedPercent}%${RESET}`;
  const bar = quotaBar(
    ctx.memoryUsage.usedPercent,
    getAdaptiveBarWidth(ctx.terminalWidth),
    colors
  );
  return `${memoryLabel} ${bar} ${formatBytes(ctx.memoryUsage.usedBytes)} / ${formatBytes(ctx.memoryUsage.totalBytes)} (${percent})`;
}

// src/render/lines/session.ts
var LIMIT_CRITICAL_MIN = 15;
var MIN_RATE_DURATION_MS = 10 * 60 * 1e3;
var MS_PER_HOUR = 60 * 60 * 1e3;
function formatSpendRate(cost, durationMs) {
  if (typeof durationMs !== "number" || durationMs < MIN_RATE_DURATION_MS) return "";
  return `$${Math.round(cost / (durationMs / MS_PER_HOUR))}/h`;
}
function formatReportedCost(cost, ctx, colors) {
  const rate = formatSpendRate(cost, ctx.stdin?.cost?.total_duration_ms);
  return `$${cost.toFixed(2)}${rate ? label(` \xB7 ${rate}`, colors) : ""}`;
}
function hasTranscriptTokens(ctx) {
  const usage = ctx.transcript.modelUsage;
  if (!usage) return false;
  return Object.entries(usage).some(([id, st]) => /claude/i.test(id) && st.inputTokens + st.outputTokens > 0);
}
function formatTokenCount(total) {
  if (total >= 1e6) return `${(total / 1e6).toFixed(1)}M`;
  if (total >= 1e3) return `${(total / 1e3).toFixed(1)}k`;
  return `${total}`;
}
function renderSessionStatsLine(ctx) {
  const display = ctx.config?.display;
  const colors = ctx.config?.colors;
  const parts = [];
  const sessionName = ctx.stdin?.session_name ?? ctx.transcript.sessionName;
  if (display?.showSessionName === true && sessionName) {
    parts.push(truncateName(sessionName, ctx.terminalWidth));
  }
  if (display?.showDuration !== false && ctx.sessionDuration) {
    parts.push(ctx.sessionDuration);
  }
  if (display?.showUsageForecast !== false && ctx.fiveHourExhaustMin != null && ctx.fiveHourExhaustMin >= 0) {
    const limitText = `limit in ~${formatMinutes(ctx.fiveHourExhaustMin)}`;
    parts.push(ctx.fiveHourExhaustMin <= LIMIT_CRITICAL_MIN ? critical(limitText, colors) : warning(limitText, colors));
  }
  const reported = display?.showCost === true ? getReportedCost(ctx.stdin) : null;
  const costShownFromStdin = reported !== null && !hasTranscriptTokens(ctx);
  if (costShownFromStdin) {
    parts.push(formatReportedCost(reported, ctx, colors));
  }
  if (display?.showCost === true && ctx.transcript.modelUsage && !costShownFromStdin) {
    const usage = ctx.transcript.modelUsage;
    const ids = Object.keys(usage).filter((id) => /claude/i.test(id));
    const models = [...new Set(ids.map(modelLabel))];
    if (models.length > 1) {
      parts.push(`${label("via", colors)} ${models.join(", ")}`);
    }
    let totalTokens = 0;
    let totalCost = 0;
    let costKnown = false;
    let rateUncertain = false;
    for (const id of ids) {
      const st = usage[id];
      totalTokens += st.inputTokens + st.outputTokens;
      const cost = estimateCostFromTokens(id, st.inputTokens, st.outputTokens, st.cacheReadTokens, st.cacheCreationTokens, st.cacheCreation1hTokens);
      if (cost !== null) {
        totalCost += cost;
        costKnown = true;
        if (!isRateKnown(id)) rateUncertain = true;
      }
    }
    if (totalTokens > 0) {
      const tokStr = formatTokenCount(totalTokens);
      const tokDisplay = display?.showBurnHeat === true && ctx.burnRate != null ? `${burnHeatColor(ctx.burnRate, colors)}${tokStr}${RESET}` : tokStr;
      const costStr = reported !== null ? ` ${formatReportedCost(reported, ctx, colors)}` : costKnown ? ` \u2248 ${rateUncertain ? "~$" : "$"}${totalCost.toFixed(2)}` : "";
      const sparkPart = display?.showSparkline === true && ctx.burnTrend != null && ctx.burnTrend.length > 0 ? ` ${sparkline(ctx.burnTrend)}` : "";
      parts.push(costStr ? `${costStr.trimStart()}${sparkPart}` : `${tokDisplay} tok${sparkPart}`);
    }
  }
  if (display?.showLinesChanged === true) {
    const added = ctx.stdin?.cost?.total_lines_added ?? 0;
    const removed = ctx.stdin?.cost?.total_lines_removed ?? 0;
    if (added > 0 || removed > 0) {
      parts.push(`${green(`+${added}`)} ${red(`-${removed}`)}`);
    }
  }
  if (parts.length === 0) return null;
  const named = display?.showSessionName === true && Boolean(sessionName);
  return named ? parts.join(" \u2502 ") : `${label("Session", colors)} ${parts.join(" \u2502 ")}`;
}
var MIN_SESSION_NAME = 20;
var MAX_SESSION_NAME = 60;
var SESSION_NAME_WIDTH_SHARE = 0.3;
function truncateName(name, terminalWidth) {
  const budget = terminalWidth > 0 ? Math.min(MAX_SESSION_NAME, Math.max(MIN_SESSION_NAME, Math.floor(terminalWidth * SESSION_NAME_WIDTH_SHARE))) : MIN_SESSION_NAME;
  return name.length <= budget ? name : `${name.slice(0, budget - 1)}\u2026`;
}

// src/render/pet.ts
var PET_SPRITE_WIDTH = 12;
var PET_MIN_AREA = PET_SPRITE_WIDTH + 1;
var FRAME_MS = 900;
var WALK_STEP_MS = 700;
var PALETTE = {
  K: [94, 102, 122],
  // outline blue slate
  B: [138, 148, 170],
  // body blue-gray
  F: [184, 193, 214],
  // face plate light blue-gray
  I: [152, 160, 182],
  // inner ear
  E: [108, 150, 228],
  // blue eyes (light)
  W: [255, 255, 255],
  // eye highlight
  M: [84, 90, 110],
  // mouth
  A: [240, 180, 80],
  // amber — alert speech accent only (coat stays normal)
  H: [242, 125, 60],
  // hot orange — alert speech accent only
  R: [240, 112, 144],
  // red (panic outline)
  r: [250, 150, 170],
  // red-ish body (panic)
  C: [130, 205, 245],
  // cyan (sweat / tear)
  G: [255, 205, 95],
  // gold (crown, sparkle, gem)
  Z: [88, 88, 94],
  // gray dark (melted)
  z: [190, 190, 190],
  // gray light (whisker, zzz)
  V: [138, 148, 170],
  // sick body = normal coat (message carries the alert)
  v: [184, 193, 214],
  // sick face = normal coat
  O: [240, 236, 228],
  // eggshell
  P: [244, 168, 188],
  // pink blush (kawaii)
  o: [217, 119, 87],
  // terracotta body (#D97757)
  e: [20, 18, 16],
  // eye gaps (near-black, like the CLI logo)
  m: [130, 62, 44]
  // mouth / closed eyes (dark rust)
};
var SPRITES = {
  egg: [
    "............",
    "....KKKK....",
    "...KOOOOK...",
    "..KOOEOOOK..",
    "..KOOOEOOK..",
    "...KOOOOK..."
  ],
  kitten: [
    "...K....K...",
    "..KIK..KIK..",
    "..KBFFFFBK..",
    "..KEWFFEWK..",
    "..KEEFFEEK..",
    "...KFMMFK..."
  ],
  calm: [
    "..K......K..",
    ".KIK....KIK.",
    ".KBFFFFFFBKK",
    "zKFEWFFEWFKK",
    ".KFEEFFEEFKK",
    "..KFFMMFFK.."
  ],
  working: [
    "..K......K..",
    ".KIK....KIK.",
    ".KBFFFFFFBK.",
    "zKFFEWFFEWKK",
    ".KFFEEFFEEKK",
    "..KFFMMFFK.."
  ],
  focused: [
    "............",
    ".KK......KK.",
    ".KBFFFFFFBK.",
    "zKFFFFFFFFKK",
    ".KFEEFFEEFKK",
    "..KFFMMFFK.."
  ],
  thinking: [
    "..K......K..",
    ".KIK....KIK.",
    ".KBFFFFFFBK.",
    "zKEWFFEWFFKK",
    ".KEEFFEEFFKK",
    "..KFFMMFFK.."
  ],
  cheering: [
    "G.K......K.G",
    ".KIK....KIK.",
    ".KBFFFFFFBK.",
    "zKFEWFFEWFKK",
    ".KFEEFFEEFKK",
    "..KFFMMFFK.."
  ],
  waiting: [
    "..K......K..",
    ".KIK....KIK.",
    ".KBFFFFFFBK.",
    "zKFEWFFEWFKK",
    ".KFEEFFEEFKK",
    "..KFFMMFFK.."
  ],
  bored: [
    "..K......K..",
    ".KIK....KIK.",
    ".KBFFFFFFBK.",
    "zKFEEFFEEFKK",
    ".KFEEFFEEFKK",
    "..KFFMMFFK.."
  ],
  sleeping: [
    "............",
    ".KK......KKz",
    ".KBFFFFFFBK.",
    "zKFFFFFFFFK.",
    ".KFEEFFEEFK.",
    "..KFFFFFFK.."
  ],
  eating: [
    "..K......K..",
    ".KIK....KIK.",
    ".KBFFFFFFBKK",
    "zKFEEFFEEFKK",
    ".KFFFMMFFFKK",
    "..KFFMMFFK.."
  ],
  stressed: [
    "..K......K..",
    ".KIK....KIKC",
    ".KBFFFFFFBK.",
    "zKFEEFFEEFKC",
    ".KFEEFFEEFKK",
    "..KFFMMFFK.."
  ],
  burning: [
    "..K.R....K..",
    ".KIK....KIKC",
    ".KBFFFFFFBK.",
    "zKFEEFFEEFKC",
    ".KFEEFFEEFKK",
    "..KFFMMFFK.."
  ],
  panic: [
    "..K......K..",
    ".KIK....KIK.",
    ".KBFFFFFFBKK",
    "zKFWWFFWWFKK",
    ".KFWWFFWWFKK",
    "..KFFMMFFK.."
  ],
  error: [
    "............",
    ".KK......KK.",
    ".KBFFFFFFBKK",
    "zKFMMFFMMFKK",
    ".KFFFMMFFFK.",
    "..KFFMMFFK.."
  ],
  dizzy: [
    "..K......K..",
    ".KIK....KIK.",
    ".KBFFFFFFBK.",
    "zKFEWFFEWFK.",
    ".KFWEFFWEFKK",
    "..KFMFFMFK.."
  ],
  melted: [
    "............",
    "............",
    ".....B......",
    "..K......K..",
    ".KBBBBBBBBK.",
    "KBBEEBBEEBBK"
  ],
  startled: [
    "..K......K..",
    ".KIK....KIK.",
    ".KBFFFFFFBKK",
    "zKFEEFFEEFKK",
    ".KFFFMMFFFKK",
    "..KFFMMFFK.."
  ],
  sad: [
    "............",
    ".KK......KK.",
    ".KBFFFFFFBK.",
    "zKFEWFFEWFK.",
    "CKFFFMMFFFK.",
    "..KFMFFMFK.."
  ],
  sick: [
    "............",
    ".KK......KK.",
    ".KVvvvvvvVK.",
    "zKvFFvvEWvKV",
    ".KvEEvvEEvK.",
    "..KvFMMFvK.."
  ],
  levelup: [
    "..K......K..",
    "GKIK....KIKK",
    ".KBFFFFFFBKK",
    "zKFWWFFWWFKG",
    ".KFWWFFWWFK.",
    "..KFFMMFFK.."
  ],
  legend: [
    "..K..GG..K..",
    ".KIK.GG.KIK.",
    ".KBFFFFFFBKK",
    "zKFGWFFGWFKK",
    ".KFGGFFGGFKK",
    "..KFFMMFFK.."
  ],
  kawaii: [
    "..K......K..",
    ".KIK....KIK.",
    ".KBFFFFFFBKK",
    "zKFEEFFEEFKK",
    ".KPFFMMFFPKK",
    "..KFFMMFFK.."
  ]
};
var ALT_FRAMES = {
  calm: [
    "..K......K..",
    ".KIK....KIKK",
    ".KBFFFFFFBKK",
    "zKFEWFFEWFKK",
    ".KFEEFFEEFK.",
    "..KFFMMFFK.."
  ],
  kitten: [
    "...K....K...",
    "..KIK..KIK..",
    "..KBFFFFBK..",
    "..KEWFFEWK..",
    "..KEEFFEEK..",
    "..KFFMMFFK.."
  ],
  kawaii: [
    "..K......K.R",
    ".KIK....KIK.",
    ".KBFFFFFFBKK",
    "zKFEEFFEEFKK",
    ".KPFFMMFFPKK",
    "..KFFMMFFK.."
  ],
  legend: [
    "G.K..GG..K..",
    ".KIK.GG.KIKK",
    ".KBFFFFFFBKK",
    "zKFGWFFGWFKK",
    ".KFGGFFGGFK.",
    "..KFFMMFFK.."
  ],
  working: [
    "..K......K..",
    ".KIK....KIK.",
    ".KBFFFFFFBKK",
    "zKFFEWFFEWKK",
    ".KFFEEFFEEK.",
    "..KFFMMFFK.."
  ],
  focused: [
    "............",
    ".KK......KK.",
    ".KBFFFFFFBKK",
    "zKFFFFFFFFKK",
    ".KFEEFFEEFK.",
    "..KFFMMFFK.."
  ],
  thinking: [
    "..K......K..",
    ".KIK....KIK.",
    ".KBFFFFFFBKK",
    "zKFFEWFFEWKK",
    ".KFFEEFFEEK.",
    "..KFFMMFFK.."
  ],
  cheering: [
    "..K..GG..K..",
    "GKIK....KIKG",
    ".KBFFFFFFBKK",
    "zKFWWFFWWFKK",
    ".KFEEFFEEFK.",
    "..KFFMMFFK.."
  ],
  waiting: [
    "..K......K..",
    ".KIK....KIKK",
    ".KBFFFFFFBK.",
    "zKFEWFFEWFKK",
    ".KFEEFFEEFK.",
    "..KFFMMFFK.."
  ],
  bored: [
    "..K......K..",
    ".KIK....KIK.",
    ".KBFFFFFFBKK",
    "zKFMMFFMMFKK",
    ".KFFMMMMFFK.",
    "..KFFMMFFK.."
  ],
  sleeping: [
    "...........z",
    ".KK......KK.",
    ".KBFFFFFFBK.",
    "zKFFFFFFFFK.",
    ".KFEEFFEEFK.",
    "..KFFFFFFK.."
  ],
  eating: [
    "..K......K..",
    ".KIK....KIK.",
    ".KBFFFFFFBKK",
    "zKFEEFFEEFKK",
    ".KFFFFFFFFKK",
    "..KFFMMFFK.."
  ],
  stressed: [
    "..K......K..",
    ".KIK....KIK.",
    ".KBFFFFFFBKC",
    "zKFEEFFEEFKK",
    ".KFEEFFEEFKC",
    "..KFMMMMFK.."
  ],
  burning: [
    "..K....R.K..",
    ".KIK....KIK.",
    ".KBFFFFFFBKC",
    "zKFEEFFEEFKK",
    ".KFEEFFEEFKC",
    "..KFFMMFFK.."
  ],
  dizzy: [
    "..K......K..",
    ".KIK....KIK.",
    ".KBFFFFFFBK.",
    "zKFWEFFWEFK.",
    ".KFEWFFEWFKK",
    "..KFMFFMFK.."
  ],
  sad: [
    "............",
    ".KK......KK.",
    ".KBFFFFFFBK.",
    "zKFEWFFEWFK.",
    ".KFFFMMFFFK.",
    "C.KFMFFMFK.."
  ],
  melted: [
    "............",
    "............",
    "............",
    "..K..B...K.B",
    ".KBBBBBBBBK.",
    "KBBEEBBEEBBK"
  ],
  egg: [
    "............",
    ".....KKKK...",
    "....KOOOOK..",
    "...KOOEOOOK.",
    "...KOOOEOOK.",
    "....KOOOOK.."
  ],
  panic: [
    "..K......K..",
    ".KIK.KK.KIK.",
    ".KBFFFFFFBKK",
    "zKFWWFFWWFKK",
    ".KFWWFFWWFK.",
    "..KFMMMMFK.."
  ],
  startled: [
    "..K......K..",
    ".KIK.KK.KIK.",
    ".KBFFFFFFBKK",
    "zKFEEFFEEFKK",
    ".KFFFMMFFFK.",
    "..KFFMMFFK.."
  ],
  sick: [
    "............",
    ".KK......KK.",
    ".KVvvvvvvVK.",
    "zKvFFvvEWvK.",
    ".KvEEvvEEvKV",
    "..KvFMMFvK.."
  ],
  levelup: [
    "..K......K.G",
    ".KIK....KIKK",
    "GKBFFFFFFBKK",
    "zKFWWFFWWFKK",
    ".KFWWFFWWFKG",
    "..KFFMMFFK.."
  ]
};
ALT_FRAMES.error = SPRITES.error.map((row) => [...row].reverse().join(""));
var CALM_BLINK = [
  "..K......K..",
  ".KIK....KIK.",
  ".KBFFFFFFBKK",
  "zKFFFFFFFFKK",
  ".KFEEFFEEFKK",
  "..KFFMMFFK.."
];
var CLAUDE_SPRITES = {
  egg: [
    "........................",
    "..........oooo..........",
    ".........oooooo.........",
    ".........oeooeo.........",
    ".........oooooo.........",
    "........................"
  ],
  kitten: [
    "........................",
    "........oooooooo........",
    "........oeooooeo........",
    "......oooooooooooo......",
    "........oooooooo........",
    ".........o....o........."
  ],
  calm: [
    "......oooooooooooo......",
    "......ooeooooooeoo......",
    "....oooooooooooooooo....",
    "......oooooooooooo......",
    ".......o.o....o.o.......",
    "........................"
  ],
  legend: [
    "......ooooGGGGoooo......",
    "......ooeooooooeoo......",
    "....oooooooooooooooo....",
    "......oooooooooooo......",
    ".......o.o....o.o.......",
    "........................"
  ],
  working: [
    "......oooooooooooo......",
    "......oooeooooooeo......",
    "....oooooooooooooooo....",
    "......oooooooooooo......",
    ".......o.o....o.o.......",
    "........................"
  ],
  focused: [
    "......oooooooooooo......",
    "......oomoooooomoo......",
    "....oooooooooooooooo....",
    "......oooooooooooo......",
    ".......o.o....o.o.......",
    "........................"
  ],
  thinking: [
    "......oooooooooooo......",
    "......oeooooooeooo......",
    "....oooooooooooooooo....",
    "......oooooooooooo......",
    ".......o.o....o.o.......",
    "........................"
  ],
  cheering: [
    "..G...oooooooooooo...G..",
    "......ooeooooooeoo......",
    "....oooooooooooooooo....",
    "......oooooooooooo......",
    ".......o.o....o.o.......",
    "........................"
  ],
  waiting: [
    "......oooooooooooo......",
    "......ooeooooooeoo......",
    "....oooooooooooooooo....",
    "......oooooooooooo......",
    ".......o.o....o.o.......",
    "........................"
  ],
  bored: [
    "......oooooooooooo......",
    "......ooeooooooeoo......",
    "....oooooooooooooooo....",
    "......oooooommoooo......",
    ".......o.o....o.o.......",
    "........................"
  ],
  sleeping: [
    "......oooooooooooo....z.",
    "......oomoooooomoo......",
    "....oooooooooooooooo....",
    "......oooooooooooo......",
    ".......o.o....o.o.......",
    "........................"
  ],
  eating: [
    "......oooooooooooo......",
    "......ooeooooooeoo......",
    "....oooooommmmoooooo....",
    "......oooommmmoooo......",
    ".......o.o....o.o.......",
    "........................"
  ],
  stressed: [
    "......oooooooooooo....C.",
    "......ooeooooooeoo......",
    "....oooooooooooooooo..C.",
    "......oooooooooooo......",
    ".......o.o....o.o.......",
    "........................"
  ],
  burning: [
    "...R..oooooooooooo......",
    "......ooeooooooeoo......",
    "....oooooooooooooooo..C.",
    "......oooooooooooo......",
    ".......o.o....o.o.......",
    "........................"
  ],
  panic: [
    "......oooooooooooo......",
    "......ooWooooooWoo......",
    "....oooooooooooooooo....",
    "......oooooooooooo......",
    ".......o.o....o.o.......",
    "........................"
  ],
  error: [
    "......oooooooooooo......",
    "......ooeoooooomoo......",
    "....oooooooooooooooo....",
    "......oooooooooooo......",
    ".......o.o....o.o.......",
    "........................"
  ],
  dizzy: [
    "......oooooooooooo......",
    "......ooWooooooeoo......",
    "....oooooooooooooooo....",
    "......oooooooooooo......",
    ".......o.o....o.o.......",
    "........................"
  ],
  melted: [
    "........................",
    "........................",
    "........................",
    "........................",
    "......oooooooooooo......",
    "....ooooeoooooooeooo...."
  ],
  startled: [
    "......oooooooooooo......",
    "......ooWooooooWoo......",
    "....oooooooooooooooo....",
    "......oooooooooooo......",
    ".......o.o....o.o.......",
    "........................"
  ],
  sad: [
    "......oooooooooooo......",
    "......oooooooooooo......",
    "....ooooeooooooeooooC...",
    "......oooommmmoooo......",
    ".......o.o....o.o.......",
    "........................"
  ],
  sick: [
    "......oooooooooooo......",
    "......ommoooooommo......",
    "....oooooooooooooooo....",
    "......oooooooooooo..C...",
    ".......o.o....o.o.......",
    "........................"
  ],
  levelup: [
    "G.....oooooooooooo.....G",
    "......ooWooooooWoo......",
    "..G.oooooooooooooooo.G..",
    "......oooommmmoooo......",
    ".G.....o.o....o.o.....G.",
    "........................"
  ],
  kawaii: [
    "......oooooooooooo......",
    "......ooeooooooeoo......",
    "....ooPPooooooooPPoo....",
    "......oooommmmoooo......",
    ".......o.o....o.o.......",
    "........................"
  ]
};
var CLAUDE_ALTS = {
  egg: [
    "........................",
    "...........oooo.........",
    "..........oooooo........",
    "..........oeooeo........",
    "..........oooooo........",
    "........................"
  ],
  kitten: [
    "........................",
    "........oooooooo........",
    "........oeooooeo........",
    "......oooooooooooo......",
    "........oooooooo........",
    "..........o..o.........."
  ],
  calm: [
    "......oooooooooooo......",
    "......ooeooooooeoo......",
    "....oooooooooooooooo....",
    "......oooooooooooo......",
    "......o.o......o.o......",
    "........................"
  ],
  legend: [
    "......ooooGGGGoooo......",
    "......ooeooooooeoo......",
    "....oooooooooooooooo....",
    "......oooooooooooo......",
    "......o.o......o.o......",
    "........................"
  ],
  working: [
    "......oooooooooooo......",
    "......ooeooooooeoo......",
    "....oooooooooooooooo....",
    "......oooooooooooo......",
    ".......o.o....o.o.......",
    "........................"
  ],
  focused: [
    "......oooooooooooo......",
    "......ooeooooooeoo......",
    "....oooooooooooooooo....",
    "......oooooooooooo......",
    ".......o.o....o.o.......",
    "........................"
  ],
  thinking: [
    "......oooooooooooo......",
    "......oooeooooooeo......",
    "....oooooooooooooooo....",
    "......oooooooooooo......",
    ".......o.o....o.o.......",
    "........................"
  ],
  cheering: [
    "........................",
    "..G...oooooooooooo...G..",
    "......ooWooooooWoo......",
    "....oooooooooooooooo....",
    "......o.o......o.o......",
    "........................"
  ],
  waiting: [
    "......oooooooooooo......",
    "......ooeooooooeoo......",
    "....oooooooooooooooo....",
    "......oooooooooooo......",
    "......o.o......o.o......",
    "........................"
  ],
  bored: [
    "......oooooooooooo......",
    "......oomoooooomoo......",
    "....oooooommmmoooooo....",
    "......oooommmmoooo......",
    ".......o.o....o.o.......",
    "........................"
  ],
  sleeping: [
    "......oooooooooooo..z...",
    "......oomoooooomoo......",
    "....oooooooooooooooo....",
    "......oooooooooooo......",
    ".......o.o....o.o.......",
    "........................"
  ],
  eating: [
    "......oooooooooooo......",
    "......ooeooooooeoo......",
    "....oooooooooooooooo....",
    "......oooommmmoooo......",
    ".......o.o....o.o.......",
    "........................"
  ],
  stressed: [
    "......oooooooooooo......",
    "......ooeooooooeoo......",
    "....oooooooooooooooo..C.",
    "......oooommoooooo......",
    ".......o.o....o.o.......",
    "........................"
  ],
  burning: [
    "......oooooooooooo..R...",
    "......ooeooooooeoo......",
    "....oooooooooooooooo....",
    "......oooooooooooo...C..",
    ".......o.o....o.o.......",
    "........................"
  ],
  panic: [
    "......oooooooooooo......",
    "......ooWooooooWoo......",
    "....oooooWWWWooooooo....",
    "......oooooooooooo......",
    ".......o.o....o.o.......",
    "........................"
  ],
  dizzy: [
    "......oooooooooooo......",
    "......ooeooooooWoo......",
    "....oooooooooooooooo....",
    "......oooooooooooo......",
    ".......o.o....o.o.......",
    "........................"
  ],
  startled: [
    "......oooooooooooo......",
    "......ooeooooooeoo......",
    "....oooooooooooooooo....",
    "......oooooooooooo......",
    ".......o.o....o.o.......",
    "........................"
  ],
  sad: [
    "......oooooooooooo......",
    "......oooooooooooo......",
    "....ooooeooooooeoooo....",
    "......oooommmmoooo..C...",
    ".......o.o....o.o.......",
    "........................"
  ],
  sick: [
    "......oooooooooooo......",
    "......ommoooooommo......",
    "....oooooooooooooooo....",
    "......oooooooooooo......",
    ".......o.o....o.o...C...",
    "........................"
  ],
  levelup: [
    ".G....oooooooooooo....G.",
    "......ooWooooooWoo......",
    ".G..oooooooooooooooo..G.",
    "......oooommmmoooo......",
    "G......o.o....o.o......G",
    "........................"
  ],
  kawaii: [
    "......oooooooooooo......",
    "......ooeooooooeoo......",
    "....ooPPooooooooPPoo....",
    "......ooommmmmmooo......",
    ".......o.o....o.o.......",
    "........................"
  ],
  melted: [
    "........................",
    "........................",
    ".........o..............",
    "........................",
    "......oooooooooooo......",
    "....ooooeoooooooeooo...."
  ]
};
CLAUDE_ALTS.error = CLAUDE_SPRITES.error.map((row) => [...row].reverse().join(""));
var CLAUDE_BLINK = [
  "......oooooooooooo......",
  "......oomoooooomoo......",
  "....oooooooooooooooo....",
  "......oooooooooooo......",
  ".......o.o....o.o.......",
  "........................"
];
var scale2 = (map) => map.map((row) => [...row].map((c) => c + c).join(""));
var scaleSet = (set) => Object.fromEntries(Object.entries(set).map(([k, m]) => [k, scale2(m)]));
var CAT_HD = {
  kawaii: [
    "....KK............KK....",
    "..KKIIKK........KKIIKK..",
    "..KKBBFFFFFFFFFFFFBBKKKK",
    "zzKKFFEFFFFFFFFFFEFFKKKK",
    "..KKPPFEFFFFFFFFEFPPKKKK",
    "....KKFFMMMMMMMMFFKK...."
  ]
};
var CAT_HD_ALTS = {
  kawaii: [
    "....KK............KK..R.",
    "..KKIIKK........KKIIKK..",
    "..KKBBFFFFFFFFFFFFBBKKKK",
    "zzKKFFEFFFFFFFFFFEFFKKKK",
    "..KKPPFEFFFFFFFFEFPPKKKK",
    "....KKFFMMMMMMMMFFKK...."
  ]
};
var STYLES = {
  cat: {
    sprites: { ...scaleSet(SPRITES), ...CAT_HD },
    alts: { ...scaleSet(ALT_FRAMES), ...CAT_HD_ALTS },
    blink: scale2(CALM_BLINK)
  },
  claude: {
    sprites: CLAUDE_SPRITES,
    alts: CLAUDE_ALTS,
    blink: CLAUDE_BLINK
  }
};
var RESET2 = "\x1B[0m";
var fgAnsi = ([r, g, b]) => `\x1B[38;2;${r};${g};${b}m`;
var bgAnsi = ([r, g, b]) => `\x1B[48;2;${r};${g};${b}m`;
var WALKING = /* @__PURE__ */ new Set(["calm", "thinking"]);
var JITTER = /* @__PURE__ */ new Set(["panic", "startled", "burning"]);
var SPEECH = {
  egg: "...",
  calm: "\u266A",
  thinking: "hmm...",
  working: "working...",
  focused: "focused...",
  cheering: "go go!",
  bored: "meh...",
  sleeping: "zzz",
  eating: "yum!",
  stressed: "context full!",
  burning: "burning fast!",
  panic: "5h almost out!",
  error: "oops!",
  dizzy: "so dizzy...",
  melted: "quota out...",
  startled: "compacted?!",
  sad: "missed you..",
  sick: "feeling sick",
  levelup: "LEVEL UP!",
  kawaii: "purr~"
};
var SPEECH_COLOR = {
  panic: PALETTE.R,
  melted: PALETTE.R,
  stressed: PALETTE.A,
  burning: PALETTE.H,
  levelup: PALETTE.G,
  cheering: PALETTE.G,
  kawaii: PALETTE.P
};
var SPEECH_MUTED = [150, 155, 168];
var SPEECH_BESIDE_MAX = 6;
var TOOL_SPEECH = [
  [/^(Read|Grep|Glob|NotebookRead)$/, "reading..."],
  [/^(Edit|Write|MultiEdit|NotebookEdit)$/, "editing..."],
  [/^(Bash|PowerShell)$/, "running..."],
  [/^(WebFetch|WebSearch)$/, "browsing..."],
  [/^(Task|Agent)$/, "delegating..."],
  [/^TodoWrite$/, "planning..."]
];
var SPEECH_TICK_MS = 600;
var HUM_FRAMES = ["\u266A ", "\u266B ", "\u266A\u266B"];
function animateSpeech(text, now) {
  const n = 1 + Math.floor(now / SPEECH_TICK_MS) % 3;
  if (text.endsWith("...")) {
    return `${text.slice(0, -3)}${".".repeat(n)}${" ".repeat(3 - n)}`;
  }
  if (text === "zzz") {
    return `${"z".repeat(n)}${" ".repeat(3 - n)}`;
  }
  if (text === "\u266A") {
    return HUM_FRAMES[Math.floor(now / SPEECH_TICK_MS) % HUM_FRAMES.length];
  }
  return text;
}
function speechFor(state, now, runningTool) {
  if ((state === "working" || state === "focused") && runningTool) {
    for (const [re, text2] of TOOL_SPEECH) {
      if (re.test(runningTool)) return animateSpeech(text2, now);
    }
  }
  const text = SPEECH[state];
  if (!text) return null;
  if (state === "calm" && Math.floor(now / 2700) % 3 !== 0) return null;
  return animateSpeech(text, now);
}
function resolveSpriteKey(state, level) {
  if (state === "calm") {
    if (level === "kitten") return "kitten";
    if (level === "legend") return "legend";
  }
  return state;
}
function isBlinkFrame(now) {
  return Math.floor(now / FRAME_MS) % 7 === 0;
}
function pickFrame(key, state, now, style) {
  if (state === "calm" && key === "calm" && isBlinkFrame(now)) {
    return style.blink;
  }
  const alt = style.alts[key];
  if (alt && Math.floor(now / FRAME_MS) % 2 === 1) {
    return alt;
  }
  return style.sprites[key] ?? style.sprites.calm;
}
function mirrorMap(map) {
  return map.map((row) => [...row].reverse().join(""));
}
var QUAD = [" ", "\u2597", "\u2596", "\u2584", "\u259D", "\u2590", "\u259E", "\u259F", "\u2598", "\u259A", "\u258C", "\u2599", "\u2580", "\u259C", "\u259B", "\u2588"];
var dist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
function renderCell(px) {
  const counts = /* @__PURE__ */ new Map();
  for (const c of px) {
    if (c && c !== "." && PALETTE[c]) counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  let colors = [...counts.entries()].sort((x, y) => y[1] - x[1]).map(([c]) => c);
  if (colors.length === 0) return " ";
  const transparent = px.some((c) => !c || c === "." || !PALETTE[c]);
  if (transparent && colors.length > 1) colors = [colors[0]];
  if (colors.length > 2) colors = colors.slice(0, 2);
  const snap = (c) => {
    if (!c || c === "." || !PALETTE[c]) return null;
    if (colors.includes(c)) return c;
    return colors.reduce((best, k) => dist2(PALETTE[c], PALETTE[k]) < dist2(PALETTE[c], PALETTE[best]) ? k : best, colors[0]);
  };
  let mask = 0;
  px.forEach((c, i) => {
    if (snap(c) === colors[0]) mask |= 8 >> i;
  });
  if (colors.length === 1) return `${fgAnsi(PALETTE[colors[0]])}${QUAD[mask]}${RESET2}`;
  return `${fgAnsi(PALETTE[colors[0]])}${bgAnsi(PALETTE[colors[1]])}${QUAD[mask]}${RESET2}`;
}
function renderSpriteCells(map) {
  const rows = [];
  for (let row = 0; row < map.length; row += 2) {
    const top = map[row] ?? "";
    const bottom = map[row + 1] ?? "";
    let line = "";
    for (let col = 0; col < PET_SPRITE_WIDTH * 2; col += 2) {
      line += renderCell([top[col], top[col + 1], bottom[col], bottom[col + 1]]);
    }
    rows.push(line);
  }
  return rows;
}
function resolveOffset(state, level, now, span, align) {
  const home = align === "right" ? span : 0;
  if (span > 0 && level !== "egg" && WALKING.has(state)) {
    const cycle = span * 2;
    const phase = Math.floor(now / WALK_STEP_MS) % cycle;
    const pos = phase < span ? phase : cycle - phase;
    const movingUp = phase < span;
    const offset = align === "right" ? span - pos : pos;
    const movingAwayFromHome = movingUp;
    const mirrored = align === "right" ? movingAwayFromHome : !movingAwayFromHome;
    return { offset, mirrored };
  }
  if (JITTER.has(state) && span > 0 && Math.floor(now / 300) % 2 === 1) {
    return { offset: align === "right" ? home - 1 : home + 1, mirrored: false };
  }
  return { offset: home, mirrored: false };
}
var GLIDE_STEP_MS = 350;
var GLIDE_RESET_MS = 3e4;
function resolvePetMotion(state, level, now, areaWidth, align = "right", prev) {
  const width = Math.max(PET_MIN_AREA, areaWidth);
  const span = width - PET_SPRITE_WIDTH;
  const target = resolveOffset(state, level, now, span, align);
  if (!prev || prev.atMs >= now || now - prev.atMs > GLIDE_RESET_MS) {
    return { ...target, atMs: now };
  }
  const from = Math.max(0, Math.min(span, prev.offset));
  const delta = target.offset - from;
  if (delta === 0) return { ...target, atMs: now };
  const maxStep = Math.max(1, Math.round((now - prev.atMs) / GLIDE_STEP_MS));
  const step = Math.sign(delta) * Math.min(Math.abs(delta), maxStep);
  const offset = from + step;
  if (offset === target.offset) return { ...target, atMs: now };
  const movingAway = align === "right" ? step < 0 : step > 0;
  return { offset, mirrored: movingAway, atMs: now };
}
function renderPetArea(state, level, now, areaWidth, align = "right", styleName = "cat", runningTool, alert, motion) {
  const style = STYLES[styleName] ?? STYLES.cat;
  const width = Math.max(PET_MIN_AREA, areaWidth);
  const span = width - PET_SPRITE_WIDTH;
  const key = resolveSpriteKey(state, level);
  let map = pickFrame(key, state, now, style);
  const { offset, mirrored } = motion ?? resolveOffset(state, level, now, span, align);
  if (mirrored) {
    map = mirrorMap(map);
  }
  const leftPad = Math.min(span, Math.max(0, offset));
  const rightPad = width - PET_SPRITE_WIDTH - leftPad;
  const cells = renderSpriteCells(map);
  const rows = cells.map((row) => `${" ".repeat(leftPad)}${row}${" ".repeat(rightPad)}`);
  let speechState = state;
  let speech = speechFor(state, now, runningTool);
  if (alert && alert !== state && SPEECH[alert] && Math.floor(now / 3e3) % 2 === 1) {
    speechState = alert;
    speech = animateSpeech(SPEECH[alert], now);
  }
  if (speech) {
    const speechColor = SPEECH_COLOR[speechState] ?? SPEECH_MUTED;
    const colored = `${fgAnsi(speechColor)}${speech}${RESET2}`;
    const need = speech.length + 1;
    const short = speech.length <= SPEECH_BESIDE_MAX;
    const headLeft = (cells[0].match(/^ */) ?? [""])[0].length;
    const headRight = (cells[0].match(/ *$/) ?? [""])[0].length;
    if (short && leftPad + headLeft >= need) {
      const trimmed = speech.trimEnd();
      const pad = speech.length - trimmed.length;
      const coloredTrim = `${fgAnsi(speechColor)}${trimmed}${RESET2}`;
      rows[0] = `${" ".repeat(leftPad - need + pad + headLeft)}${coloredTrim} ${cells[0].slice(headLeft)}${" ".repeat(rightPad)}`;
    } else if (short && rightPad + headRight >= need) {
      const cut = headRight > 0 ? cells[0].slice(0, -headRight) : cells[0];
      rows[0] = `${" ".repeat(leftPad)}${cut} ${colored}${" ".repeat(rightPad - need + headRight)}`;
    } else if (speech.length <= width) {
      const center = leftPad + Math.floor(PET_SPRITE_WIDTH / 2);
      const start = Math.max(0, Math.min(width - speech.length, center - Math.floor(speech.length / 2)));
      rows.push(`${" ".repeat(start)}${colored}${" ".repeat(width - speech.length - start)}`);
    }
  }
  return rows;
}
function petBlankRow(areaWidth) {
  return " ".repeat(Math.max(PET_MIN_AREA, areaWidth));
}

// src/state/pet-anim.ts
import * as fs6 from "node:fs";
import * as path5 from "node:path";
import { createHash as createHash2 } from "node:crypto";
var ANIM_RETENTION_MS = 24 * 60 * 60 * 1e3;
function getAnimPath() {
  return path5.join(getHudPluginDir(getHomeDir()), "pet-anim.json");
}
function keyFor(transcriptPath) {
  return createHash2("sha256").update(path5.resolve(transcriptPath)).digest("hex").slice(0, 16);
}
function loadFile() {
  try {
    const raw = JSON.parse(fs6.readFileSync(getAnimPath(), "utf8"));
    if (raw && raw.entries && typeof raw.entries === "object") return raw;
  } catch {
  }
  return { version: 1, entries: {} };
}
function readPetAnim(transcriptPath) {
  const entry = loadFile().entries[keyFor(transcriptPath)];
  if (!entry || typeof entry.offset !== "number" || typeof entry.atMs !== "number") return null;
  return entry;
}
function writePetAnim(transcriptPath, anim) {
  try {
    const file = loadFile();
    file.entries[keyFor(transcriptPath)] = anim;
    for (const [key, entry] of Object.entries(file.entries)) {
      if (anim.atMs - entry.atMs > ANIM_RETENTION_MS) delete file.entries[key];
    }
    const filePath = getAnimPath();
    fs6.mkdirSync(path5.dirname(filePath), { recursive: true });
    fs6.writeFileSync(filePath, JSON.stringify(file), "utf8");
  } catch {
  }
}

// src/render/index.ts
var ANSI_ESCAPE_STICKY = /(?:\x1b\[[0-9;]*m|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\))/y;
function matchAnsiAt(str, index) {
  ANSI_ESCAPE_STICKY.lastIndex = index;
  const match = ANSI_ESCAPE_STICKY.exec(str);
  return match ? match[0] : null;
}
var ANSI_ESCAPE_GLOBAL = /(?:\x1b\[[0-9;]*m|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\))/g;
var ONE_CHAR_GRAPHEMES = /^[\x20-\x7e\xa0-\u02ff\u2010-\u2027\u2190-\u23ff\u2460-\u28ff]*$/;
var graphemeSegmenter = null;
function stripAnsi(str) {
  return str.replace(ANSI_ESCAPE_GLOBAL, "");
}
function splitAnsiTokens(str) {
  const tokens = [];
  let i = 0;
  while (i < str.length) {
    const ansiMatch = matchAnsiAt(str, i);
    if (ansiMatch) {
      tokens.push({ type: "ansi", value: ansiMatch });
      i += ansiMatch.length;
      continue;
    }
    let j = i;
    while (j < str.length) {
      const nextAnsi = matchAnsiAt(str, j);
      if (nextAnsi) {
        break;
      }
      j += 1;
    }
    tokens.push({ type: "text", value: str.slice(i, j) });
    i = j;
  }
  return tokens;
}
function segmentGraphemes(text) {
  if (!text) {
    return [];
  }
  if (ONE_CHAR_GRAPHEMES.test(text)) {
    return text.split("");
  }
  if (typeof Intl.Segmenter !== "function") {
    return Array.from(text);
  }
  graphemeSegmenter ??= new Intl.Segmenter(void 0, { granularity: "grapheme" });
  return Array.from(graphemeSegmenter.segment(text), (segment) => segment.segment);
}
function isWideCodePoint(codePoint) {
  return codePoint >= 4352 && (codePoint <= 4447 || codePoint === 9001 || codePoint === 9002 || codePoint >= 11904 && codePoint <= 42191 && codePoint !== 12351 || codePoint >= 44032 && codePoint <= 55203 || codePoint >= 63744 && codePoint <= 64255 || codePoint >= 65040 && codePoint <= 65049 || codePoint >= 65072 && codePoint <= 65135 || codePoint >= 65280 && codePoint <= 65376 || codePoint >= 65504 && codePoint <= 65510 || codePoint >= 127744 && codePoint <= 129791 || codePoint >= 131072 && codePoint <= 262141);
}
function graphemeWidth(grapheme) {
  if (!grapheme || new RegExp("^\\p{Control}$", "u").test(grapheme)) {
    return 0;
  }
  if (new RegExp("\\p{Extended_Pictographic}", "u").test(grapheme)) {
    return 2;
  }
  let hasVisibleBase = false;
  let width = 0;
  for (const char of Array.from(grapheme)) {
    if (new RegExp("^\\p{Mark}$", "u").test(char) || char === "\u200D" || char === "\uFE0F") {
      continue;
    }
    hasVisibleBase = true;
    const codePoint = char.codePointAt(0);
    if (codePoint !== void 0 && isWideCodePoint(codePoint)) {
      width = Math.max(width, 2);
    } else {
      width = Math.max(width, 1);
    }
  }
  return hasVisibleBase ? width : 0;
}
function visualLength(str) {
  let width = 0;
  for (const token of splitAnsiTokens(str)) {
    if (token.type === "ansi") {
      continue;
    }
    for (const grapheme of segmentGraphemes(token.value)) {
      width += graphemeWidth(grapheme);
    }
  }
  return width;
}
function sliceVisible(str, maxVisible) {
  if (maxVisible <= 0) {
    return "";
  }
  let result = "";
  let visibleWidth = 0;
  let done = false;
  let i = 0;
  while (i < str.length && !done) {
    const ansiMatch = matchAnsiAt(str, i);
    if (ansiMatch) {
      result += ansiMatch;
      i += ansiMatch.length;
      continue;
    }
    let j = i;
    while (j < str.length) {
      const nextAnsi = matchAnsiAt(str, j);
      if (nextAnsi) {
        break;
      }
      j += 1;
    }
    const plainChunk = str.slice(i, j);
    for (const grapheme of segmentGraphemes(plainChunk)) {
      const graphemeCellWidth = graphemeWidth(grapheme);
      if (visibleWidth + graphemeCellWidth > maxVisible) {
        done = true;
        break;
      }
      result += grapheme;
      visibleWidth += graphemeCellWidth;
    }
    i = j;
  }
  return result;
}
function truncateToWidth(str, maxWidth) {
  if (maxWidth <= 0 || visualLength(str) <= maxWidth) {
    return str;
  }
  const suffix = maxWidth >= 3 ? "..." : ".".repeat(maxWidth);
  const keep = Math.max(0, maxWidth - suffix.length);
  const kept = sliceVisible(str, keep);
  return `${kept}${endsInsideLink(kept) ? LINK_CLOSE : ""}${suffix}${RESET}`;
}
var LINK_CLOSE = "\x1B]8;;\x1B\\";
var LINK_SEQUENCE = /^\x1b\]8;[^;]*;([^\x07\x1b]*)/;
function linkState(ansi) {
  const match = LINK_SEQUENCE.exec(ansi);
  return match ? match[1] !== "" : null;
}
function endsInsideLink(str) {
  let open = false;
  for (const [sequence] of str.matchAll(ANSI_ESCAPE_GLOBAL)) {
    open = linkState(sequence) ?? open;
  }
  return open;
}
function splitLineBySeparators(line) {
  const segments = [];
  const separators = [];
  let currentStart = 0;
  let insideLink = false;
  let i = 0;
  while (i < line.length) {
    const ansiMatch = matchAnsiAt(line, i);
    if (ansiMatch) {
      insideLink = linkState(ansiMatch) ?? insideLink;
      i += ansiMatch.length;
      continue;
    }
    let separator = null;
    if (!insideLink) {
      if (line.startsWith(" | ", i)) separator = " | ";
      else if (line.startsWith(" \u2502 ", i)) separator = " \u2502 ";
    }
    if (separator) {
      segments.push(line.slice(currentStart, i));
      separators.push(separator);
      i += separator.length;
      currentStart = i;
      continue;
    }
    i += 1;
  }
  segments.push(line.slice(currentStart));
  return { segments, separators };
}
function splitWrapParts(line) {
  const { segments, separators } = splitLineBySeparators(line);
  if (segments.length === 0) {
    return [];
  }
  let parts = [{
    separator: "",
    segment: segments[0]
  }];
  for (let segmentIndex = 1; segmentIndex < segments.length; segmentIndex += 1) {
    parts.push({
      separator: separators[segmentIndex - 1] ?? " | ",
      segment: segments[segmentIndex]
    });
  }
  const firstVisible = stripAnsi(parts[0].segment).trimStart();
  const firstHasOpeningBracket = firstVisible.startsWith("[");
  const firstHasClosingBracket = stripAnsi(parts[0].segment).includes("]");
  if (firstHasOpeningBracket && !firstHasClosingBracket && parts.length > 1) {
    let mergedSegment = parts[0].segment;
    let consumeIndex = 1;
    while (consumeIndex < parts.length) {
      const nextPart = parts[consumeIndex];
      mergedSegment += `${nextPart.separator}${nextPart.segment}`;
      consumeIndex += 1;
      if (stripAnsi(nextPart.segment).includes("]")) {
        break;
      }
    }
    parts = [
      { separator: "", segment: mergedSegment },
      ...parts.slice(consumeIndex)
    ];
  }
  return parts;
}
function wrapLineToWidth(line, maxWidth) {
  if (maxWidth <= 0 || visualLength(line) <= maxWidth) {
    return [line];
  }
  const parts = splitWrapParts(line);
  if (parts.length <= 1) {
    return [truncateToWidth(line, maxWidth)];
  }
  const wrapped = [];
  let current = parts[0].segment;
  for (const part of parts.slice(1)) {
    const candidate = `${current}${part.separator}${part.segment}`;
    if (visualLength(candidate) <= maxWidth) {
      current = candidate;
      continue;
    }
    wrapped.push(truncateToWidth(current, maxWidth));
    current = part.segment;
  }
  if (current) {
    wrapped.push(truncateToWidth(current, maxWidth));
  }
  return wrapped;
}
function makeSeparator(length) {
  return dim("\u2500".repeat(Math.max(length, 1)));
}
var ACTIVITY_ELEMENTS = /* @__PURE__ */ new Set(["tools", "agents", "todos"]);
var COMBINABLE_ELEMENTS = /* @__PURE__ */ new Set(["project", "context", "usage"]);
function collectActivityLines(ctx) {
  const activityLines = [];
  const display = ctx.config?.display;
  if (display?.showTools !== false) {
    const toolsLine = renderToolsLine(ctx);
    if (toolsLine) {
      activityLines.push(toolsLine);
    }
  }
  if (display?.showAgents !== false) {
    const agentsLine = renderAgentsLine(ctx);
    if (agentsLine) {
      activityLines.push(agentsLine);
    }
  }
  if (display?.showTodos !== false) {
    const todosLine = renderTodosLine(ctx);
    if (todosLine) {
      activityLines.push(todosLine);
    }
  }
  return activityLines;
}
function renderElementLine(ctx, element) {
  const display = ctx.config?.display;
  switch (element) {
    case "project":
      return renderProjectLine(ctx);
    case "context":
      return renderIdentityLine(ctx);
    case "usage":
      return renderUsageLine(ctx);
    case "session":
      return renderSessionStatsLine(ctx);
    case "memory":
      return renderMemoryLine(ctx);
    case "environment":
      return renderEnvironmentLine(ctx);
    case "tools":
      return display?.showTools === false ? null : renderToolsLine(ctx);
    case "agents":
      return display?.showAgents === false ? null : renderAgentsLine(ctx);
    case "todos":
      return display?.showTodos === false ? null : renderTodosLine(ctx);
  }
}
function renderCompact(ctx) {
  const lines = [];
  const sessionLine = renderSessionLine(ctx);
  if (sessionLine) {
    lines.push(sessionLine);
  }
  return lines;
}
function renderExpanded(ctx, terminalWidth = null) {
  const elementOrder = ctx.config?.elementOrder ?? DEFAULT_ELEMENT_ORDER;
  const seen = /* @__PURE__ */ new Set();
  const lines = [];
  for (let index = 0; index < elementOrder.length; index += 1) {
    const element = elementOrder[index];
    if (seen.has(element)) {
      continue;
    }
    if (COMBINABLE_ELEMENTS.has(element)) {
      let runEnd = index;
      while (runEnd < elementOrder.length && COMBINABLE_ELEMENTS.has(elementOrder[runEnd]) && !seen.has(elementOrder[runEnd])) {
        seen.add(elementOrder[runEnd]);
        runEnd += 1;
      }
      const segments = elementOrder.slice(index, runEnd).map((e) => renderElementLine(ctx, e)).filter((l) => Boolean(l));
      let current = "";
      for (const segment of segments) {
        if (!current) {
          current = segment;
          continue;
        }
        const candidate = `${current} \u2502 ${segment}`;
        if (!terminalWidth || visualLength(candidate) <= terminalWidth) {
          current = candidate;
        } else {
          lines.push({ line: current, isActivity: false });
          current = segment;
        }
      }
      if (current) {
        lines.push({ line: current, isActivity: false });
      }
      index = runEnd - 1;
      continue;
    }
    seen.add(element);
    const line = renderElementLine(ctx, element);
    if (!line) {
      continue;
    }
    lines.push({
      line,
      isActivity: ACTIVITY_ELEMENTS.has(element)
    });
  }
  const gitFilesLine = renderGitFilesLine(ctx, terminalWidth);
  if (gitFilesLine) {
    lines.push({ line: gitFilesLine, isActivity: false });
  }
  return lines;
}
function render(ctx) {
  const lineLayout = ctx.config?.lineLayout ?? "expanded";
  const showSeparators = ctx.config?.showSeparators ?? false;
  const fullWidth = ctx.config?.terminalWidth ?? getTerminalWidth();
  const petCfg = ctx.config?.pet;
  const petPosition = petCfg?.position ?? "right";
  const petMinWidth = petCfg?.minWidth ?? 80;
  const petActive = Boolean(
    ctx.pet && petCfg?.enabled && (petPosition === "right" ? fullWidth > 0 && fullWidth >= petMinWidth : !fullWidth || fullWidth >= petMinWidth)
  );
  const petAnchorWidth = petPosition === "right" && fullWidth ? Math.max(0, fullWidth - (petCfg?.rightMargin ?? 8)) : fullWidth;
  const petArea = petActive ? Math.max(
    PET_MIN_AREA,
    Math.min(petCfg?.roamWidth ?? 26, petAnchorWidth ? petAnchorWidth - 60 : PET_MIN_AREA)
  ) : 0;
  let petRows = null;
  if (petActive && ctx.pet) {
    const petNow = Date.now();
    const petState = ctx.pet.state;
    const petLevel = ctx.pet.level;
    const transcriptPath = ctx.stdin.transcript_path;
    const prevAnim = transcriptPath ? readPetAnim(transcriptPath) : null;
    const motion = resolvePetMotion(petState, petLevel, petNow, petArea, petPosition, prevAnim);
    if (transcriptPath) writePetAnim(transcriptPath, motion);
    petRows = renderPetArea(
      petState,
      petLevel,
      petNow,
      petArea,
      petPosition,
      petCfg?.style ?? "cat",
      ctx.transcript.tools.find((t) => t.status === "running")?.name ?? (ctx.transcript.agents.some((a) => a.status === "running") ? "Task" : null),
      ctx.pet.alert ?? null,
      motion
    );
  }
  if (petRows) {
    petRows.unshift(petBlankRow(petArea));
  }
  ctx.terminalWidth = petRows && petAnchorWidth ? Math.max(20, petAnchorWidth - petArea) : fullWidth;
  const terminalWidth = ctx.terminalWidth;
  let lines;
  if (lineLayout === "expanded") {
    const renderedLines = renderExpanded(ctx, terminalWidth);
    lines = renderedLines.map(({ line }) => line);
    if (showSeparators) {
      const firstActivityIndex = renderedLines.findIndex(({ isActivity }) => isActivity);
      if (firstActivityIndex > 0) {
        const separatorBaseWidth = Math.max(
          ...renderedLines.slice(0, firstActivityIndex).map(({ line }) => visualLength(line)),
          20
        );
        const separatorWidth = terminalWidth ? Math.min(separatorBaseWidth, terminalWidth) : separatorBaseWidth;
        lines.splice(firstActivityIndex, 0, makeSeparator(separatorWidth));
      }
    }
  } else {
    const headerLines = renderCompact(ctx);
    const activityLines = collectActivityLines(ctx);
    lines = [...headerLines];
    if (showSeparators && activityLines.length > 0) {
      const maxWidth = Math.max(...headerLines.map(visualLength), 20);
      const separatorWidth = terminalWidth ? Math.min(maxWidth, terminalWidth) : maxWidth;
      lines.push(makeSeparator(separatorWidth));
    }
    lines.push(...activityLines);
  }
  const physicalLines = lines.flatMap((line) => line.split("\n"));
  const visibleLines = physicalLines.flatMap((line) => wrapLineToWidth(line, terminalWidth));
  if (petRows) {
    while (visibleLines.length < petRows.length) {
      visibleLines.push("");
    }
  }
  if (petCfg?.debug) {
    const c = getWidthCandidates();
    visibleLines.push(dim(
      `pet dbg full=${fullWidth} anchor=${petAnchorWidth} content=${terminalWidth} env=${c.env ?? "-"} tty=${c.controlling ?? "-"} stdout=${c.stdout ?? "-"} stderr=${c.stderr ?? "-"} active=${petActive ? "y" : "n"} state=${ctx.pet?.state ?? "-"}/${ctx.pet?.level ?? "-"}`
    ));
  }
  const output = [];
  for (let i = 0; i < visibleLines.length; i++) {
    if (!petRows) {
      output.push(`${RESET}${visibleLines[i]}`);
    } else if (petPosition === "left") {
      const prefix = (i < petRows.length ? petRows[i] : petBlankRow(petArea)) + " ";
      output.push(`${RESET}${prefix}${visibleLines[i]}`);
    } else if (i < petRows.length) {
      const content = truncateToWidth(visibleLines[i], terminalWidth);
      const pad = " ".repeat(Math.max(0, terminalWidth - visualLength(content)));
      output.push(`${RESET}${content}${pad}${petRows[i]}`);
    } else {
      output.push(`${RESET}${visibleLines[i]}`);
    }
  }
  if (output.length > 0) {
    console.log(output.join("\n"));
  }
}

// src/config-reader.ts
import * as fs7 from "fs";
import * as path6 from "path";
import { createHash as createHash3 } from "node:crypto";

// src/debug.ts
var DEBUG3 = process.env.DEBUG?.includes("claude-hud") || process.env.DEBUG === "*";
function createDebug(namespace) {
  return function debug2(msg, ...args) {
    if (DEBUG3) {
      console.error(`[claude-hud:${namespace}] ${msg}`, ...args);
    }
  };
}

// src/config-reader.ts
var debug = createDebug("config");
function getMcpServerNames(filePath) {
  if (!fs7.existsSync(filePath)) return /* @__PURE__ */ new Set();
  try {
    const content = fs7.readFileSync(filePath, "utf8");
    const config = JSON.parse(content);
    if (config.mcpServers && typeof config.mcpServers === "object") {
      return new Set(Object.keys(config.mcpServers));
    }
  } catch (error) {
    debug(`Failed to read MCP servers from ${filePath}:`, error);
  }
  return /* @__PURE__ */ new Set();
}
function getDisabledMcpServers(filePath, key) {
  if (!fs7.existsSync(filePath)) return /* @__PURE__ */ new Set();
  try {
    const content = fs7.readFileSync(filePath, "utf8");
    const config = JSON.parse(content);
    if (Array.isArray(config[key])) {
      const validNames = config[key].filter((s) => typeof s === "string");
      if (validNames.length !== config[key].length) {
        debug(`${key} in ${filePath} contains non-string values, ignoring them`);
      }
      return new Set(validNames);
    }
  } catch (error) {
    debug(`Failed to read ${key} from ${filePath}:`, error);
  }
  return /* @__PURE__ */ new Set();
}
function countHookHandlers(hooks) {
  let count = 0;
  for (const groups of Object.values(hooks)) {
    if (!Array.isArray(groups)) continue;
    for (const group of groups) {
      const handlers = group?.hooks;
      if (Array.isArray(handlers)) count += handlers.length;
    }
  }
  return count;
}
function countHooksInFile(filePath) {
  if (!fs7.existsSync(filePath)) return 0;
  try {
    const content = fs7.readFileSync(filePath, "utf8");
    const config = JSON.parse(content);
    if (config.hooks && typeof config.hooks === "object") {
      return countHookHandlers(config.hooks);
    }
  } catch (error) {
    debug(`Failed to read hooks from ${filePath}:`, error);
  }
  return 0;
}
function readStringSetting(filePath, key) {
  if (!fs7.existsSync(filePath)) return void 0;
  try {
    const content = fs7.readFileSync(filePath, "utf8");
    const config = JSON.parse(content);
    if (typeof config[key] === "string") {
      const value = sanitizeText(config[key]).trim();
      return value.length > 0 ? value : void 0;
    }
  } catch (error) {
    debug(`Failed to read ${key} from ${filePath}:`, error);
  }
  return void 0;
}
function scanRules(rulesDir) {
  const scan = { count: 0, sentinels: [] };
  const visited = /* @__PURE__ */ new Set();
  const visit = (dir) => {
    let entries;
    try {
      const realDir = fs7.realpathSync(dir);
      if (visited.has(realDir)) return;
      visited.add(realDir);
      scan.sentinels.push(dir);
      entries = fs7.readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      debug(`Failed to read rules from ${dir}:`, error);
      return;
    }
    for (const entry of entries) {
      const fullPath = path6.join(dir, entry.name);
      let target = entry;
      if (entry.isSymbolicLink()) {
        try {
          target = fs7.statSync(fullPath);
        } catch {
          scan.sentinels.push(fullPath);
          continue;
        }
      }
      if (target.isDirectory()) {
        visit(fullPath);
      } else if (target.isFile() && entry.name.endsWith(".md")) {
        scan.count++;
      }
    }
  };
  if (fs7.existsSync(rulesDir)) visit(rulesDir);
  return scan;
}
function normalizePathForComparison(inputPath) {
  let normalized = path6.normalize(path6.resolve(inputPath));
  const root = path6.parse(normalized).root;
  while (normalized.length > root.length && normalized.endsWith(path6.sep)) {
    normalized = normalized.slice(0, -1);
  }
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}
function pathsReferToSameLocation(pathA, pathB) {
  if (normalizePathForComparison(pathA) === normalizePathForComparison(pathB)) {
    return true;
  }
  if (!fs7.existsSync(pathA) || !fs7.existsSync(pathB)) {
    return false;
  }
  try {
    const realPathA = fs7.realpathSync.native(pathA);
    const realPathB = fs7.realpathSync.native(pathB);
    return normalizePathForComparison(realPathA) === normalizePathForComparison(realPathB);
  } catch {
    return false;
  }
}
var CONFIG_CACHE_VERSION = 3;
function getConfigCachePath(cwd, claudeConfigDir, homeDir) {
  const identity = JSON.stringify({ v: CONFIG_CACHE_VERSION, cwd, claudeConfigDir });
  const hash = createHash3("sha256").update(identity).digest("hex");
  return path6.join(getHudPluginDir(homeDir), "config-cache", `${hash}.json`);
}
function statSentinel(filePath) {
  try {
    const stat = fs7.statSync(filePath);
    return { mtimeMs: stat.mtimeMs, size: stat.size };
  } catch {
    return null;
  }
}
function buildSentinelPaths(claudeDir, claudeConfigJsonPath, cwd) {
  const paths = [
    path6.join(claudeDir, "CLAUDE.md"),
    path6.join(claudeDir, "rules"),
    path6.join(claudeDir, "settings.json"),
    path6.join(claudeDir, "settings.local.json"),
    claudeConfigJsonPath
  ];
  if (cwd) {
    paths.push(
      cwd,
      path6.join(cwd, ".claude"),
      path6.join(cwd, ".claude", "rules"),
      path6.join(cwd, ".mcp.json"),
      path6.join(cwd, ".claude", "settings.json"),
      path6.join(cwd, ".claude", "settings.local.json")
    );
  }
  return paths;
}
function statSentinels(paths) {
  const result = {};
  for (const p of paths) {
    result[p] = statSentinel(p);
  }
  return result;
}
function sentinelsMatch(a, b) {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    const sa = a[key];
    const sb = b[key];
    if (sa === null && sb === null) continue;
    if (sa === null || sb === null) return false;
    if (sa.mtimeMs !== sb.mtimeMs || sa.size !== sb.size) return false;
  }
  return true;
}
function isConfigCounts(value) {
  if (!value || typeof value !== "object") {
    return false;
  }
  const counts = value;
  return typeof counts.claudeMdCount === "number" && Number.isFinite(counts.claudeMdCount) && counts.claudeMdCount >= 0 && typeof counts.rulesCount === "number" && Number.isFinite(counts.rulesCount) && counts.rulesCount >= 0 && typeof counts.mcpCount === "number" && Number.isFinite(counts.mcpCount) && counts.mcpCount >= 0 && typeof counts.hooksCount === "number" && Number.isFinite(counts.hooksCount) && counts.hooksCount >= 0 && (counts.outputStyle === void 0 || typeof counts.outputStyle === "string");
}
function readConfigCache(cacheKey, homeDir) {
  try {
    const cachePath = getConfigCachePath(cacheKey.cwd, cacheKey.claudeConfigDir, homeDir);
    const raw = fs7.readFileSync(cachePath, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed.key?.cwd !== cacheKey.cwd || parsed.key?.claudeConfigDir !== cacheKey.claudeConfigDir) {
      return null;
    }
    if (!isConfigCounts(parsed.data)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
function writeConfigCache(key, data, homeDir) {
  try {
    const cachePath = getConfigCachePath(key.cwd, key.claudeConfigDir, homeDir);
    fs7.mkdirSync(path6.dirname(cachePath), { recursive: true });
    const payload = { key, data };
    fs7.writeFileSync(cachePath, JSON.stringify(payload), "utf8");
  } catch {
  }
}
function computeConfigCountsFresh(cwd) {
  let claudeMdCount = 0;
  let rulesCount = 0;
  let hooksCount = 0;
  let outputStyle;
  const homeDir = getHomeDir();
  const claudeDir = getClaudeConfigDir(homeDir);
  const userMcpServers = /* @__PURE__ */ new Set();
  const projectMcpServers = /* @__PURE__ */ new Set();
  if (fs7.existsSync(path6.join(claudeDir, "CLAUDE.md"))) {
    claudeMdCount++;
  }
  rulesCount += scanRules(path6.join(claudeDir, "rules")).count;
  const userSettings = path6.join(claudeDir, "settings.json");
  for (const name of getMcpServerNames(userSettings)) {
    userMcpServers.add(name);
  }
  hooksCount += countHooksInFile(userSettings);
  outputStyle = readStringSetting(userSettings, "outputStyle");
  const userLocalSettings = path6.join(claudeDir, "settings.local.json");
  outputStyle = readStringSetting(userLocalSettings, "outputStyle") ?? outputStyle;
  const userClaudeJson = getClaudeConfigJsonPath(homeDir);
  for (const name of getMcpServerNames(userClaudeJson)) {
    userMcpServers.add(name);
  }
  const disabledUserMcps = getDisabledMcpServers(userClaudeJson, "disabledMcpServers");
  for (const name of disabledUserMcps) {
    userMcpServers.delete(name);
  }
  const projectClaudeDir = cwd ? path6.join(cwd, ".claude") : null;
  const projectClaudeOverlapsUserScope = projectClaudeDir ? pathsReferToSameLocation(projectClaudeDir, claudeDir) : false;
  if (cwd) {
    if (fs7.existsSync(path6.join(cwd, "CLAUDE.md"))) {
      claudeMdCount++;
    }
    if (fs7.existsSync(path6.join(cwd, "CLAUDE.local.md"))) {
      claudeMdCount++;
    }
    if (!projectClaudeOverlapsUserScope && fs7.existsSync(path6.join(cwd, ".claude", "CLAUDE.md"))) {
      claudeMdCount++;
    }
    if (fs7.existsSync(path6.join(cwd, ".claude", "CLAUDE.local.md"))) {
      claudeMdCount++;
    }
    if (!projectClaudeOverlapsUserScope) {
      rulesCount += scanRules(path6.join(cwd, ".claude", "rules")).count;
    }
    const mcpJsonServers = getMcpServerNames(path6.join(cwd, ".mcp.json"));
    const projectSettings = path6.join(cwd, ".claude", "settings.json");
    if (!projectClaudeOverlapsUserScope) {
      for (const name of getMcpServerNames(projectSettings)) {
        projectMcpServers.add(name);
      }
      hooksCount += countHooksInFile(projectSettings);
      outputStyle = readStringSetting(projectSettings, "outputStyle") ?? outputStyle;
    }
    const localSettings = path6.join(cwd, ".claude", "settings.local.json");
    for (const name of getMcpServerNames(localSettings)) {
      projectMcpServers.add(name);
    }
    hooksCount += countHooksInFile(localSettings);
    outputStyle = readStringSetting(localSettings, "outputStyle") ?? outputStyle;
    const disabledMcpJsonServers = getDisabledMcpServers(localSettings, "disabledMcpjsonServers");
    for (const name of disabledMcpJsonServers) {
      mcpJsonServers.delete(name);
    }
    for (const name of mcpJsonServers) {
      projectMcpServers.add(name);
    }
  }
  const mcpCount = userMcpServers.size + projectMcpServers.size;
  return { claudeMdCount, rulesCount, mcpCount, hooksCount, outputStyle };
}
async function countConfigs(cwd) {
  const homeDir = getHomeDir();
  const claudeDir = getClaudeConfigDir(homeDir);
  const claudeConfigJsonPath = getClaudeConfigJsonPath(homeDir);
  const normalizedCwd = cwd ? path6.resolve(cwd) : null;
  const staticSentinelPaths = buildSentinelPaths(claudeDir, claudeConfigJsonPath, normalizedCwd);
  const cached = readConfigCache({ cwd: normalizedCwd, claudeConfigDir: claudeDir }, homeDir);
  const cacheValidationPaths = cached ? Array.from(/* @__PURE__ */ new Set([...staticSentinelPaths, ...Object.keys(cached.key.sentinels)])) : staticSentinelPaths;
  const currentSentinels = statSentinels(cacheValidationPaths);
  if (cached && sentinelsMatch(cached.key.sentinels, currentSentinels)) {
    return cached.data;
  }
  const result = computeConfigCountsFresh(cwd);
  const ruleSentinelPaths = scanRules(path6.join(claudeDir, "rules")).sentinels;
  const projectClaudeDir = normalizedCwd ? path6.join(normalizedCwd, ".claude") : null;
  const projectClaudeOverlapsUserScope = projectClaudeDir ? pathsReferToSameLocation(projectClaudeDir, claudeDir) : false;
  if (normalizedCwd && !projectClaudeOverlapsUserScope) {
    ruleSentinelPaths.push(...scanRules(path6.join(normalizedCwd, ".claude", "rules")).sentinels);
  }
  const cacheSentinelPaths = Array.from(/* @__PURE__ */ new Set([...staticSentinelPaths, ...ruleSentinelPaths]));
  const cacheKey = {
    cwd: normalizedCwd,
    claudeConfigDir: claudeDir,
    sentinels: statSentinels(cacheSentinelPaths)
  };
  writeConfigCache(cacheKey, result, homeDir);
  return result;
}

// src/git.ts
import * as path7 from "node:path";
import { promisify } from "node:util";
var STATUS_TIMEOUT_MS = 1e3;
var NUMSTAT_TIMEOUT_MS = 2e3;
var SHORT_SHA_LENGTH = 7;
async function runGit(cwd, args, timeout) {
  const { execFile } = await import("node:child_process");
  const env = { ...process.env, GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "none" };
  return promisify(execFile)("git", ["-C", path7.resolve(cwd), ...args], {
    cwd: path7.dirname(process.execPath),
    timeout,
    encoding: "utf8",
    windowsHide: true,
    env
  });
}
var USER_CONFIG_SCOPES = /* @__PURE__ */ new Set(["system", "global", "command"]);
var FILTER_COMMAND_KEY = /^filter\.(.*)\.(?:clean|smudge|process)$/s;
async function safeConfigArgs(cwd) {
  const { stdout } = await runGit(
    cwd,
    ["config", "--list", "--name-only", "--show-scope", "-z"],
    STATUS_TIMEOUT_MS
  );
  const drivers = /* @__PURE__ */ new Set();
  const fields = stdout.split("\0");
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const driver = FILTER_COMMAND_KEY.exec(fields[i + 1])?.[1];
    if (driver !== void 0 && !USER_CONFIG_SCOPES.has(fields[i])) drivers.add(driver);
  }
  const args = ["-c", "core.fsmonitor="];
  for (const driver of drivers) {
    if (driver.includes("=") || driver.includes("\uFFFD")) {
      throw new Error("repo filter driver cannot be overridden");
    }
    for (const command of ["clean", "smudge", "process"]) {
      args.push("-c", `filter.${driver}.${command}=`);
    }
    args.push("-c", `filter.${driver}.required=false`);
  }
  return args;
}
async function getGitStatus(cwd, options = {}) {
  if (!cwd) return null;
  const repoUrl = repoBaseUrl(options.repo);
  const remotePromise = repoUrl ? Promise.resolve(repoUrl) : readOriginBaseUrl(cwd);
  let safeConfig;
  let statusOut;
  try {
    safeConfig = await safeConfigArgs(cwd);
    ({ stdout: statusOut } = await runGit(
      cwd,
      [...safeConfig, "--no-optional-locks", "status", "--porcelain=v2", "--branch", "-z", "--ignore-submodules=dirty"],
      STATUS_TIMEOUT_MS
    ));
  } catch {
    return branchOnlyStatus(cwd, remotePromise);
  }
  const parsed = parsePorcelainV2(statusOut);
  if (!parsed.branch) return null;
  const isDirty = parsed.fileStats !== void 0;
  let lineDiff;
  if (isDirty && (options.numstat ?? true) && parsed.hasCommits) {
    lineDiff = await readLineDiffs(cwd, safeConfig, parsed.fileStats);
  }
  const baseUrl = await remotePromise;
  const branchUrl = baseUrl && parsed.onBranch ? `${baseUrl}/tree/${parsed.branch}` : void 0;
  return {
    branch: parsed.branch,
    isDirty,
    ahead: parsed.ahead,
    behind: parsed.behind,
    fileStats: parsed.fileStats,
    lineDiff,
    branchUrl
  };
}
async function branchOnlyStatus(cwd, remotePromise) {
  try {
    const { stdout } = await runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"], STATUS_TIMEOUT_MS);
    const branch = sanitizeText(stdout.trim());
    if (!branch) return null;
    const baseUrl = await remotePromise;
    const branchUrl = baseUrl && branch !== "HEAD" ? `${baseUrl}/tree/${branch}` : void 0;
    return { branch, isDirty: false, ahead: 0, behind: 0, branchUrl, partial: true };
  } catch {
    return null;
  }
}
function repoBaseUrl(repo) {
  if (!repo?.host || !repo.owner || !repo.name) return null;
  return `https://${repo.host}/${repo.owner}/${repo.name}`;
}
async function readOriginBaseUrl(cwd) {
  try {
    const { stdout } = await runGit(cwd, ["remote", "get-url", "origin"], STATUS_TIMEOUT_MS);
    const httpsBase = stdout.trim().replace(/^git@([^:]+):/, "https://$1/").replace(/\.git$/, "");
    return httpsBase.startsWith("https://") ? httpsBase : null;
  } catch {
    return null;
  }
}
async function readLineDiffs(cwd, safeConfig, fileStats) {
  try {
    const { stdout } = await runGit(
      cwd,
      [
        ...safeConfig,
        "diff-index",
        "--numstat",
        "-z",
        "-M",
        "--ignore-submodules=dirty",
        "--no-ext-diff",
        "--no-textconv",
        "HEAD",
        "--"
      ],
      NUMSTAT_TIMEOUT_MS
    );
    const { totalDiff, perFileDiff } = parseNumstat(stdout);
    applyLineDiffsToFiles(fileStats.trackedFiles, perFileDiff);
    return totalDiff;
  } catch {
    return void 0;
  }
}
function parsePorcelainV2(output) {
  const result = { branch: "", onBranch: false, hasCommits: false, ahead: 0, behind: 0 };
  const stats = { modified: 0, added: 0, deleted: 0, untracked: 0, trackedFiles: [] };
  let oid = "";
  let head = "";
  let entries = 0;
  const records = output.split("\0");
  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    if (!record) continue;
    if (record.startsWith("# branch.oid ")) {
      oid = record.slice("# branch.oid ".length);
    } else if (record.startsWith("# branch.head ")) {
      head = record.slice("# branch.head ".length);
    } else if (record.startsWith("# branch.ab ")) {
      const match = /\+(\d+) -(\d+)/.exec(record);
      if (match) {
        result.ahead = Number.parseInt(match[1], 10) || 0;
        result.behind = Number.parseInt(match[2], 10) || 0;
      }
    } else if (record.startsWith("? ")) {
      stats.untracked++;
      entries++;
    } else if (record.startsWith("1 ") || record.startsWith("2 ") || record.startsWith("u ")) {
      const fieldCount = record[0] === "1" ? 8 : record[0] === "2" ? 9 : 10;
      addTrackedEntry(stats, record.slice(2, 4), pathAfterFields(record, fieldCount));
      entries++;
      if (record[0] === "2") i++;
    }
  }
  result.hasCommits = oid !== "" && oid !== "(initial)";
  result.onBranch = head !== "" && head !== "(detached)";
  result.branch = result.onBranch ? sanitizeText(head) : result.hasCommits ? oid.slice(0, SHORT_SHA_LENGTH) : "";
  if (entries > 0) result.fileStats = stats;
  return result;
}
function pathAfterFields(record, fieldCount) {
  let index = 0;
  for (let n = 0; n < fieldCount && index !== -1; n++) {
    index = record.indexOf(" ", index) + 1;
    if (index === 0) return "";
  }
  return record.slice(index);
}
function addTrackedEntry(stats, xy, fullPath) {
  const index = xy[0];
  const worktree = xy[1];
  const basename = sanitizeText(fullPath.split("/").pop() ?? fullPath);
  if (index === "A" || worktree === "A") {
    stats.added++;
    stats.trackedFiles.push({ basename, fullPath, type: "added" });
  } else if (index === "D" || worktree === "D") {
    stats.deleted++;
    stats.trackedFiles.push({ basename, fullPath, type: "deleted" });
  } else {
    stats.modified++;
    stats.trackedFiles.push({ basename, fullPath, type: "modified" });
  }
}
function parseNumstat(numstatOutput) {
  const totalDiff = { added: 0, deleted: 0 };
  const perFileDiff = /* @__PURE__ */ new Map();
  const records = numstatOutput.split("\0");
  for (let i = 0; i < records.length; i++) {
    const match = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(records[i]);
    if (!match) continue;
    const added = parseInt(match[1], 10);
    const deleted = parseInt(match[2], 10);
    let filePath = match[3];
    if (!filePath) {
      filePath = records[i + 2] ?? "";
      i += 2;
    }
    if (Number.isNaN(added) || Number.isNaN(deleted)) continue;
    totalDiff.added += added;
    totalDiff.deleted += deleted;
    perFileDiff.set(filePath, { added, deleted });
  }
  return { totalDiff, perFileDiff };
}
function applyLineDiffsToFiles(files, perFileDiff) {
  for (const file of files) {
    const diff = perFileDiff.get(file.fullPath);
    if (diff) {
      file.lineDiff = diff;
    }
  }
}

// src/index.ts
import { fileURLToPath } from "node:url";
import { realpathSync as realpathSync2, readFileSync as readFileSync9 } from "node:fs";
import { join as join13 } from "node:path";

// src/state/burn-samples.ts
import { readFileSync as readFileSync5, writeFileSync as writeFileSync4, mkdirSync as mkdirSync4 } from "node:fs";
import * as path8 from "node:path";
import { createHash as createHash4 } from "node:crypto";
var WINDOW_MS = 5 * 60 * 1e3;
var UTF8 = "utf8";
function getBurnSamplePath(transcriptPath) {
  const hash = createHash4("sha256").update(path8.resolve(transcriptPath)).digest("hex");
  return path8.join(getHudPluginDir(getHomeDir()), "burn-samples", `${hash}.json`);
}
function loadInWindowSamples(transcriptPath) {
  const filePath = getBurnSamplePath(transcriptPath);
  let samples;
  try {
    const raw = JSON.parse(readFileSync5(filePath, UTF8));
    samples = Array.isArray(raw.samples) ? raw.samples : [];
  } catch {
    return null;
  }
  const cutoff = Date.now() - WINDOW_MS;
  const inWindow = samples.filter((s) => s.timestamp >= cutoff);
  if (inWindow.length < 2) return null;
  let start = inWindow.length - 1;
  while (start > 0 && inWindow[start - 1].tokensTotal <= inWindow[start].tokensTotal) {
    start -= 1;
  }
  const monotone = inWindow.slice(start);
  if (monotone.length < 2) return null;
  return monotone;
}
function readBurnSamples(transcriptPath) {
  const inWindow = loadInWindowSamples(transcriptPath);
  if (!inWindow) return null;
  const oldest = inWindow[0];
  const newest = inWindow[inWindow.length - 1];
  const deltaTokens = newest.tokensTotal - oldest.tokensTotal;
  const deltaMinutes = (newest.timestamp - oldest.timestamp) / 6e4;
  const burnRate = deltaTokens / deltaMinutes;
  if (!Number.isFinite(burnRate) || burnRate < 0) return null;
  return burnRate;
}
function readBurnTrend(transcriptPath) {
  const inWindow = loadInWindowSamples(transcriptPath);
  if (!inWindow) return null;
  const series = [];
  for (let i = 1; i < inWindow.length; i++) {
    const deltaTokens = inWindow[i].tokensTotal - inWindow[i - 1].tokensTotal;
    const deltaMinutes = (inWindow[i].timestamp - inWindow[i - 1].timestamp) / 6e4;
    const rate = deltaTokens / deltaMinutes;
    if (!Number.isFinite(rate) || rate < 0) return null;
    series.push(rate);
  }
  if (series.length === 0) return null;
  return series;
}
function writeBurnSamples(transcriptPath, tokensTotal) {
  const filePath = getBurnSamplePath(transcriptPath);
  try {
    mkdirSync4(path8.dirname(filePath), { recursive: true });
    let samples = [];
    try {
      const raw = JSON.parse(readFileSync5(filePath, UTF8));
      samples = Array.isArray(raw.samples) ? raw.samples : [];
    } catch {
      samples = [];
    }
    const cutoff = Date.now() - WINDOW_MS;
    samples = samples.filter((s) => s.timestamp >= cutoff);
    samples = samples.filter((s) => s.tokensTotal <= tokensTotal);
    samples.push({ tokensTotal, timestamp: Date.now() });
    const data = { samples, updatedAt: (/* @__PURE__ */ new Date()).toISOString() };
    writeFileSync4(filePath, JSON.stringify(data), UTF8);
  } catch {
  }
}

// src/state/trend-samples.ts
import { readFileSync as readFileSync6, writeFileSync as writeFileSync5, mkdirSync as mkdirSync5 } from "node:fs";
import * as path9 from "node:path";
import { createHash as createHash5 } from "node:crypto";
var UTF82 = "utf8";
var MIN_SPAN_MS = 60 * 1e3;
function getTrendSamplePath(key) {
  const hash = createHash5("sha256").update(key).digest("hex");
  return path9.join(getHudPluginDir(getHomeDir()), "trend-samples", `${hash}.json`);
}
function loadSamples(filePath) {
  try {
    const raw = JSON.parse(readFileSync6(filePath, UTF82));
    return Array.isArray(raw.samples) ? raw.samples : [];
  } catch {
    return [];
  }
}
function recordTrendSample(key, value, windowMs) {
  const filePath = getTrendSamplePath(key);
  try {
    mkdirSync5(path9.dirname(filePath), { recursive: true });
    let samples = loadSamples(filePath);
    const cutoff = Date.now() - windowMs;
    samples = samples.filter((s) => s.timestamp >= cutoff && s.value <= value);
    samples.push({ value, timestamp: Date.now() });
    const data = { samples, updatedAt: (/* @__PURE__ */ new Date()).toISOString() };
    writeFileSync5(filePath, JSON.stringify(data), UTF82);
  } catch {
  }
}
function readTrendRatePerMin(key, windowMs) {
  const filePath = getTrendSamplePath(key);
  const cutoff = Date.now() - windowMs;
  const samples = loadSamples(filePath).filter((s) => s.timestamp >= cutoff);
  if (samples.length < 2) return null;
  const oldest = samples[0];
  const newest = samples[samples.length - 1];
  const spanMs = newest.timestamp - oldest.timestamp;
  if (spanMs < MIN_SPAN_MS) return null;
  const rate = (newest.value - oldest.value) / (spanMs / 6e4);
  if (!Number.isFinite(rate) || rate < 0) return null;
  return rate;
}

// src/state/git-cache.ts
import { readFileSync as readFileSync7, writeFileSync as writeFileSync6, mkdirSync as mkdirSync6, statSync as statSync5 } from "node:fs";
import * as path10 from "node:path";
import { createHash as createHash6 } from "node:crypto";
var TTL_MS = 3e4;
var PARTIAL_TTL_MS = 5e3;
function getGitCachePath(cwd) {
  const hash = createHash6("sha256").update(path10.resolve(cwd)).digest("hex");
  return path10.join(getHudPluginDir(getHomeDir()), "git-cache", `${hash}.json`);
}
function mtimeOf(file) {
  try {
    return statSync5(file).mtimeMs;
  } catch {
    return 0;
  }
}
function findGitDir(cwd) {
  let dir = path10.resolve(cwd);
  for (; ; ) {
    const dotGit = path10.join(dir, ".git");
    try {
      if (!statSync5(dotGit).isFile()) return dotGit;
      const match = /^gitdir:\s*(.+)$/m.exec(readFileSync7(dotGit, "utf8"));
      return match ? path10.resolve(dir, match[1].trim()) : null;
    } catch {
    }
    const parent = path10.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}
function gitStamp(cwd) {
  const gitDir = findGitDir(cwd);
  if (!gitDir) return null;
  return `${mtimeOf(path10.join(gitDir, "index"))}:${mtimeOf(path10.join(gitDir, "logs", "HEAD"))}`;
}
async function getGitStatusCached(cwd, fetcher, now = Date.now) {
  if (!cwd) return null;
  const stamp = gitStamp(cwd);
  if (stamp === null) return null;
  const cachePath = getGitCachePath(cwd);
  try {
    const raw = JSON.parse(readFileSync7(cachePath, "utf8"));
    const ttl = raw.status?.partial ? PARTIAL_TTL_MS : TTL_MS;
    if (typeof raw.cachedAt === "number" && now() - raw.cachedAt < ttl && raw.stamp === stamp) {
      return raw.status;
    }
  } catch {
  }
  const status = await fetcher(cwd);
  try {
    mkdirSync6(path10.dirname(cachePath), { recursive: true });
    writeFileSync6(cachePath, JSON.stringify({ cachedAt: now(), stamp, status }), "utf8");
  } catch {
  }
  return status;
}

// src/state/cache-sweep.ts
import * as fs8 from "node:fs";
import * as path11 from "node:path";
var SWEEP_INTERVAL_MS = 60 * 60 * 1e3;
var MAX_AGE_MS = 7 * 24 * 60 * 60 * 1e3;
var CACHE_DIRS = ["transcript-cache", "burn-samples", "trend-samples", "git-cache", "config-cache"];
function unlinkIfOlder(filePath, now, maxAgeMs) {
  try {
    const stat = fs8.statSync(filePath);
    if (stat.isFile() && now - stat.mtimeMs > maxAgeMs) {
      fs8.unlinkSync(filePath);
    }
  } catch {
  }
}
function listDir(dir) {
  try {
    return fs8.readdirSync(dir);
  } catch {
    return [];
  }
}
function sweepStaleCaches() {
  try {
    const dir = getHudPluginDir(getHomeDir());
    const marker = path11.join(dir, "last-sweep");
    const now = Date.now();
    try {
      const stat = fs8.statSync(marker);
      if (now - stat.mtimeMs < SWEEP_INTERVAL_MS) return;
    } catch {
    }
    fs8.mkdirSync(dir, { recursive: true });
    fs8.chmodSync(dir, 448);
    fs8.writeFileSync(marker, new Date(now).toISOString(), "utf8");
    for (const sub of CACHE_DIRS) {
      const subDir = path11.join(dir, sub);
      for (const name of listDir(subDir)) {
        unlinkIfOlder(path11.join(subDir, name), now, MAX_AGE_MS);
      }
    }
  } catch {
  }
}

// src/state/active-sessions.ts
import * as fs9 from "node:fs";
import * as path12 from "node:path";
var ACTIVE_WINDOW_MS = 5 * 60 * 1e3;
function countActiveSessions(nowMs = Date.now()) {
  const dir = path12.join(getHudPluginDir(getHomeDir()), "transcript-cache");
  let names;
  try {
    names = fs9.readdirSync(dir);
  } catch {
    return 0;
  }
  let active = 0;
  for (const name of names) {
    try {
      if (nowMs - fs9.statSync(path12.join(dir, name)).mtimeMs <= ACTIVE_WINDOW_MS) active++;
    } catch {
    }
  }
  return active;
}

// src/state/pet-state.ts
import * as fs10 from "node:fs";
import * as path13 from "node:path";
import { createHash as createHash7 } from "node:crypto";
var LEVEL_XP = [
  { level: "legend", min: 8e8 },
  { level: "adult", min: 5e7 },
  { level: "kitten", min: 2e6 },
  { level: "egg", min: 0 }
];
var TRANSCRIPT_RETENTION_MS = 14 * 24 * 60 * 60 * 1e3;
var SAD_GAP_MS = 3 * 24 * 60 * 60 * 1e3;
var SAD_SHOW_MS = 2 * 60 * 1e3;
var STARTLE_SHOW_MS = 2e3;
var EAT_SHOW_MS = 1500;
var LEVELUP_SHOW_MS = 5e3;
var ERROR_FLASH_MS = 5e3;
var DIZZY_WINDOW_MS = 6e4;
var FOCUSED_AFTER_MS = 3e4;
var AGENT_ACTIVE_MAX_MS = 30 * 60 * 1e3;
var THINKING_WINDOW_MS = 15e3;
var WAITING_UNTIL_MS = 6e4;
var BORED_AFTER_MS = 2.5 * 60 * 1e3;
var SLEEP_AFTER_MS = 4 * 60 * 1e3;
var SAVE_THROTTLE_MS = 1e4;
var USAGE_PANIC_PCT = 90;
var BURNING_EXHAUST_MIN = 30;
var KAWAII_SHOW_MS = 4e3;
var ALERT_CYCLE_MS = 8e3;
var ALERT_SLICE_MS = {
  panic: 4e3,
  burning: 2e3,
  stressed: 2e3
};
var IDLE_STATES = /* @__PURE__ */ new Set(["calm", "waiting", "bored", "sleeping", "sad", "sick"]);
function getPetStatePath() {
  return path13.join(getHudPluginDir(getHomeDir()), "pet-state.json");
}
function wasJustPetted(now) {
  try {
    const touch = path13.join(getHudPluginDir(getHomeDir()), "pet-touch");
    return now - fs10.statSync(touch).mtimeMs <= KAWAII_SHOW_MS;
  } catch {
    return false;
  }
}
function loadPetState() {
  try {
    const raw = JSON.parse(fs10.readFileSync(getPetStatePath(), "utf8"));
    if (raw && typeof raw.xpTokens === "number" && raw.transcripts) {
      return raw;
    }
  } catch {
  }
  return {
    version: 1,
    xpTokens: 0,
    level: "egg",
    lastSeenMs: 0,
    savedAtMs: 0,
    transcripts: {}
  };
}
function savePetState(state) {
  try {
    const filePath = getPetStatePath();
    fs10.mkdirSync(path13.dirname(filePath), { recursive: true });
    fs10.writeFileSync(filePath, JSON.stringify(state), "utf8");
  } catch {
  }
}
function levelFor(xp) {
  for (const { level, min } of LEVEL_XP) {
    if (xp >= min) return level;
  }
  return "egg";
}
function transcriptMtimeMs(transcriptPath) {
  try {
    return fs10.statSync(transcriptPath).mtimeMs;
  } catch {
    return null;
  }
}
function sessionTokensTotal(transcript) {
  const t = transcript.sessionTokens;
  if (!t) return 0;
  return t.inputTokens + t.outputTokens + t.cacheCreationTokens + t.cacheReadTokens;
}
function resolvePetStatus(input, now) {
  const file = loadPetState();
  const hash = createHash7("sha256").update(path13.resolve(input.transcriptPath)).digest("hex");
  const prev = file.transcripts[hash];
  if (file.lastSeenMs > 0 && now - file.lastSeenMs > SAD_GAP_MS) {
    file.sadUntilMs = now + SAD_SHOW_MS;
  }
  file.lastSeenMs = now;
  const totalTokens = sessionTokensTotal(input.transcript);
  const xpDelta = prev ? Math.max(0, totalTokens - prev.totalTokens) : totalTokens;
  file.xpTokens += xpDelta;
  const newLevel = levelFor(file.xpTokens);
  if (newLevel !== file.level) {
    file.level = newLevel;
    file.levelUpAtMs = now;
  }
  const contextTokens = getTotalTokens(input.stdin);
  if (prev && prev.contextTokens > 0 && contextTokens > 0 && contextTokens < prev.contextTokens * 0.7) {
    file.startledAtMs = now;
  }
  const todosCompleted = input.transcript.todos.filter((t) => t.status === "completed").length;
  if (prev && todosCompleted > prev.todosCompleted) {
    file.ateAtMs = now;
  }
  file.transcripts[hash] = {
    totalTokens,
    contextTokens,
    todosCompleted,
    updatedAtMs: now
  };
  for (const [key, entry] of Object.entries(file.transcripts)) {
    if (now - entry.updatedAtMs > TRANSCRIPT_RETENTION_MS) {
      delete file.transcripts[key];
    }
  }
  const materialEvent = xpDelta > 0 || file.levelUpAtMs === now || file.startledAtMs === now || file.ateAtMs === now;
  if (materialEvent || now - file.savedAtMs > SAVE_THROTTLE_MS) {
    file.savedAtMs = now;
    savePetState(file);
  }
  const { state, alert } = resolveExpression(input, file, now);
  return { state, level: file.level, alert };
}
function resolveAlert(input) {
  const { usageData, fiveHourExhaustMin, contextPercent } = input;
  if (usageData && isLimitReached(usageData)) return "melted";
  if (typeof usageData?.fiveHour === "number" && usageData.fiveHour >= USAGE_PANIC_PCT) return "panic";
  if (fiveHourExhaustMin !== null && fiveHourExhaustMin >= 0 && fiveHourExhaustMin <= BURNING_EXHAUST_MIN) {
    return "burning";
  }
  if (contextPercent >= 85) return "stressed";
  return null;
}
function resolveActivity(input, file, now) {
  const { transcript } = input;
  const errorTimes = transcript.tools.filter((t) => t.status === "error" && t.endTime).map((t) => t.endTime.getTime());
  if (errorTimes.some((t) => now - t <= ERROR_FLASH_MS)) return "error";
  if (errorTimes.filter((t) => now - t <= DIZZY_WINDOW_MS).length >= 3) return "dizzy";
  if (file.startledAtMs && now - file.startledAtMs <= STARTLE_SHOW_MS) return "startled";
  if (file.ateAtMs && now - file.ateAtMs <= EAT_SHOW_MS) return "eating";
  if (file.levelUpAtMs && now - file.levelUpAtMs <= LEVELUP_SHOW_MS) return "levelup";
  const running = transcript.tools.filter((t) => t.status === "running");
  if (running.length > 0) {
    const oldest = Math.min(...running.map((t) => t.startTime.getTime()));
    return now - oldest >= FOCUSED_AFTER_MS ? "focused" : "working";
  }
  const agentRunning = transcript.agents.some(
    (a) => a.status === "running" && now - a.startTime.getTime() <= AGENT_ACTIVE_MAX_MS
  );
  if (agentRunning) return "cheering";
  const mtime = transcriptMtimeMs(input.transcriptPath);
  if (mtime !== null) {
    const idle = now - mtime;
    if (idle <= THINKING_WINDOW_MS) return "thinking";
    if (idle <= WAITING_UNTIL_MS) return "waiting";
    if (idle >= SLEEP_AFTER_MS) return "sleeping";
    if (idle >= BORED_AFTER_MS) return "bored";
  }
  if (file.sadUntilMs && now < file.sadUntilMs) return "sad";
  const recentErrors = transcript.tools.filter((t) => t.status === "error").length;
  if (recentErrors >= 5) return "sick";
  return "calm";
}
function resolveExpression(input, file, now) {
  if (file.level === "egg") return { state: "egg", alert: null };
  if (wasJustPetted(now)) return { state: "kawaii", alert: null };
  let alert = resolveAlert(input);
  const activity = resolveActivity(input, file, now);
  if (alert === "burning" && IDLE_STATES.has(activity)) alert = null;
  if (!alert) return { state: activity, alert: null };
  if (alert === "melted") return { state: "melted", alert };
  const slice = ALERT_SLICE_MS[alert] ?? 2e3;
  const state = now % ALERT_CYCLE_MS < slice ? alert : activity;
  return { state, alert };
}

// src/index.ts
var CONTEXT_TREND_WINDOW_MS = 10 * 60 * 1e3;
var USAGE_TREND_WINDOW_MS = 30 * 60 * 1e3;
function computeCompactEta(stdin) {
  if (!stdin?.transcript_path) return null;
  const size = stdin.context_window?.context_window_size;
  if (!size || size <= 0) return null;
  const contextTokens = getTotalTokens(stdin);
  if (contextTokens <= 0) return null;
  const key = `context|${stdin.transcript_path}`;
  recordTrendSample(key, contextTokens, CONTEXT_TREND_WINDOW_MS);
  const ratePerMin = readTrendRatePerMin(key, CONTEXT_TREND_WINDOW_MS);
  if (ratePerMin === null || ratePerMin <= 0) return null;
  const compactThreshold = size * (1 - AUTOCOMPACT_BUFFER_PERCENT);
  const remaining = compactThreshold - contextTokens;
  if (remaining <= 0) return 0;
  const etaMin = remaining / ratePerMin;
  return Number.isFinite(etaMin) ? Math.round(etaMin) : null;
}
function computeFiveHourExhaust(usageData) {
  if (!usageData || usageData.fiveHour === null) return null;
  const percent = usageData.fiveHour;
  if (percent >= 100) return 0;
  const key = `usage|5h|${usageData.fiveHourResetAt?.toISOString() ?? ""}`;
  recordTrendSample(key, percent, USAGE_TREND_WINDOW_MS);
  const ratePerMin = readTrendRatePerMin(key, USAGE_TREND_WINDOW_MS);
  if (ratePerMin === null || ratePerMin <= 0) return null;
  const exhaustMin = (100 - percent) / ratePerMin;
  if (!Number.isFinite(exhaustMin)) return null;
  if (usageData.fiveHourResetAt) {
    const resetMin = (usageData.fiveHourResetAt.getTime() - Date.now()) / 6e4;
    if (resetMin > 0 && exhaustMin >= resetMin) return null;
  }
  return Math.round(exhaustMin);
}
function readEffortLevel(stdin) {
  const live = stdin.effort?.level;
  if (typeof live === "string" && live) return live;
  try {
    const settingsPath = join13(getClaudeConfigDir(getHomeDir()), "settings.json");
    const raw = JSON.parse(readFileSync9(settingsPath, "utf8"));
    return typeof raw.effortLevel === "string" ? raw.effortLevel : null;
  } catch {
    return null;
  }
}
async function main(overrides = {}) {
  if (process.argv.includes("--test")) {
    const mockStdin = {
      model: { display_name: "Sonnet" },
      context_window: {
        context_window_size: 2e5,
        current_usage: { input_tokens: 1e4 }
      }
    };
    try {
      const testDeps = {
        getUsageFromStdin,
        parseTranscript,
        countConfigs,
        getGitStatus,
        loadConfig,
        getMemoryUsage,
        render,
        now: () => Date.now(),
        log: console.log,
        ...overrides,
        readStdin: async () => mockStdin
      };
      const config = await testDeps.loadConfig();
      const transcript = await testDeps.parseTranscript("");
      const { claudeMdCount, rulesCount, mcpCount, hooksCount, outputStyle } = await testDeps.countConfigs(void 0);
      const ctx = {
        stdin: mockStdin,
        transcript,
        claudeMdCount,
        rulesCount,
        mcpCount,
        hooksCount,
        sessionDuration: "0m",
        extraLabel: null,
        gitStatus: null,
        usageData: null,
        memoryUsage: null,
        config,
        outputStyle,
        terminalWidth: 0
      };
      testDeps.render(ctx);
      process.exit(0);
    } catch (error) {
      process.stderr.write(
        `[claude-hud --test] Error: ${error instanceof Error ? error.message : String(error)}
`
      );
      process.exit(1);
    }
  }
  const deps = {
    readStdin,
    getUsageFromStdin,
    parseTranscript,
    countConfigs,
    getGitStatus,
    loadConfig,
    getMemoryUsage,
    render,
    now: () => Date.now(),
    log: console.log,
    ...overrides
  };
  try {
    const stdin = await deps.readStdin();
    if (!stdin) {
      const isMacOS = process.platform === "darwin";
      deps.log("[claude-hud] Initializing...");
      if (isMacOS) {
        deps.log("[claude-hud] Note: On macOS, you may need to restart Claude Code for the HUD to appear.");
      }
      return;
    }
    const transcriptPath = stdin.transcript_path ?? "";
    const transcript = await deps.parseTranscript(transcriptPath);
    const { claudeMdCount, rulesCount, mcpCount, hooksCount, outputStyle } = await deps.countConfigs(stdin.cwd);
    const config = await deps.loadConfig();
    const gitOptions = {
      numstat: config.gitStatus.showFileStats,
      repo: stdin.workspace?.repo ?? null
    };
    const fetchGitStatus = deps.getGitStatus === getGitStatus ? (cwd) => getGitStatusCached(cwd, (dir) => getGitStatus(dir, gitOptions)) : deps.getGitStatus;
    const gitStatus = config.gitStatus.enabled ? await fetchGitStatus(stdin.cwd) : null;
    let usageData = null;
    if (config.display.showUsage !== false) {
      usageData = deps.getUsageFromStdin(stdin);
    }
    const sessionDuration = formatSessionDuration(
      transcript.sessionStart,
      deps.now,
      stdin.cost?.total_duration_ms
    );
    const memoryUsage = config.display.showMemoryUsage && config.lineLayout === "expanded" ? await deps.getMemoryUsage() : null;
    let burnRate = null;
    let burnTrend = null;
    if (stdin.transcript_path) {
      const sessionTokens = transcript.sessionTokens;
      if (sessionTokens) {
        const tokensTotal = sessionTokens.inputTokens + sessionTokens.outputTokens + sessionTokens.cacheCreationTokens + sessionTokens.cacheReadTokens;
        writeBurnSamples(stdin.transcript_path, tokensTotal);
        burnRate = readBurnSamples(stdin.transcript_path);
        burnTrend = burnRate !== null ? readBurnTrend(stdin.transcript_path) : null;
      }
    }
    const compactEtaMin = config.display.showCompactEta ? computeCompactEta(stdin) : null;
    const fiveHourExhaustMin = config.display.showUsageForecast ? computeFiveHourExhaust(usageData) : null;
    let pet = null;
    if (config.pet?.enabled && stdin.transcript_path && !transcript.partial) {
      try {
        pet = resolvePetStatus(
          {
            transcriptPath: stdin.transcript_path,
            transcript,
            stdin,
            usageData,
            fiveHourExhaustMin,
            contextPercent: getBufferedPercent(stdin)
          },
          deps.now()
        );
      } catch {
        pet = null;
      }
    }
    const ctx = {
      stdin,
      transcript,
      claudeMdCount,
      rulesCount,
      mcpCount,
      hooksCount,
      sessionDuration,
      extraLabel: null,
      gitStatus,
      usageData,
      memoryUsage,
      config,
      outputStyle: stdin.output_style?.name ?? outputStyle,
      terminalWidth: 0,
      burnRate,
      burnTrend,
      effortLevel: config.display.showEffort ? readEffortLevel(stdin) : null,
      compactEtaMin,
      fiveHourExhaustMin,
      activeSessions: usageData ? countActiveSessions(deps.now()) : 0,
      pet
    };
    sweepStaleCaches();
    deps.render(ctx);
  } catch (error) {
    deps.log(
      "[claude-hud] Error:",
      error instanceof Error ? error.message : "Unknown error"
    );
  }
}
function formatSessionDuration(sessionStart, now = () => Date.now(), reportedMs) {
  let ms;
  if (typeof reportedMs === "number" && Number.isFinite(reportedMs) && reportedMs >= 0) {
    ms = reportedMs;
  } else if (sessionStart) {
    ms = now() - sessionStart.getTime();
  } else {
    return "";
  }
  const mins = Math.floor(ms / 6e4);
  if (mins < 1) return "<1m";
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  const remainingMins = mins % 60;
  return `${hours}h${remainingMins}m`;
}
var scriptPath = fileURLToPath(import.meta.url);
var argvPath = process.argv[1];
var isSamePath = (a, b) => {
  try {
    return realpathSync2(a) === realpathSync2(b);
  } catch {
    return a === b;
  }
};
if (argvPath && isSamePath(argvPath, scriptPath)) {
  const watchdog = setTimeout(() => process.exit(0), 5e3);
  watchdog.unref();
  void main();
}
export {
  formatSessionDuration,
  main
};
