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
  return await new Promise((resolve2) => {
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
      resolve2(value);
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

// src/config.ts
import * as fs2 from "node:fs";
import * as path2 from "node:path";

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
function getHudPluginDir(homeDir) {
  return path.join(getClaudeConfigDir(homeDir), "plugins", "claude-hud");
}

// src/config.ts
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
  return path2.join(getHudPluginDir(homeDir), "config.json");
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
    if (!fs2.existsSync(configPath)) {
      return mergeConfig({});
    }
    const content = fs2.readFileSync(configPath, "utf-8");
    const userConfig = JSON.parse(content);
    return mergeConfig(userConfig);
  } catch {
    return mergeConfig({});
  }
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
function magenta(text) {
  return colorize(text, MAGENTA);
}
function dim(text) {
  return colorize(text, DIM);
}
function label(text, colors) {
  return withOverride(text, colors?.label, DIM);
}
function getContextColor(percent, colors) {
  if (percent >= 85) return resolveAnsi(colors?.critical, RED);
  if (percent >= 70) return resolveAnsi(colors?.warning, YELLOW);
  return resolveAnsi(colors?.context, GREEN);
}
function coloredBar(percent, width = 10, colors) {
  const safeWidth = Number.isFinite(width) ? Math.max(0, Math.round(width)) : 0;
  const safePercent = Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 0;
  const filled = Math.round(safePercent / 100 * safeWidth);
  const empty = safeWidth - filled;
  const color = getContextColor(safePercent, colors);
  return `${color}${"\u2588".repeat(filled)}${DIM}${"\u2591".repeat(empty)}${RESET}`;
}

// src/render/format.ts
function formatTokens(n) {
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(0)}k`;
  return n.toString();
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
var HOUR_MS = 60 * 60 * 1e3;
var FIVE_HOUR_WINDOW_MS = 5 * HOUR_MS;
var SEVEN_DAY_WINDOW_MS = 7 * 24 * HOUR_MS;

// src/render/session-line.ts
var DEBUG = process.env.DEBUG?.includes("claude-hud") || process.env.DEBUG === "*";

// src/render/tools-line.ts
var RECENT_ERROR_MS = 10 * 60 * 1e3;

// src/render/agents-line.ts
var STALE_RUNNING_AGENT_MS = 6 * 60 * 60 * 1e3;
var COMPLETED_AGENT_LINGER_MS = 10 * 60 * 1e3;

// src/render/lines/identity.ts
var DEBUG2 = process.env.DEBUG?.includes("claude-hud") || process.env.DEBUG === "*";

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

// src/render/lines/session.ts
var MIN_RATE_DURATION_MS = 10 * 60 * 1e3;
var MS_PER_HOUR = 60 * 60 * 1e3;

// src/render/pet.ts
var PET_SPRITE_WIDTH = 12;
var PET_MIN_AREA = PET_SPRITE_WIDTH + 1;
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
var SPEECH_COLOR = {
  panic: PALETTE.R,
  melted: PALETTE.R,
  stressed: PALETTE.A,
  burning: PALETTE.H,
  levelup: PALETTE.G,
  cheering: PALETTE.G,
  kawaii: PALETTE.P
};

// src/state/pet-anim.ts
var ANIM_RETENTION_MS = 24 * 60 * 60 * 1e3;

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

// src/subagent-line.ts
var CONTEXT_BAR_WIDTH = 6;
var TREND_SAMPLES = 6;
var MIN_TREND_SAMPLES = 3;
var DEFAULT_COLUMNS = 100;
var EPOCH_SECONDS_LIMIT = 1e11;
function tokenTrend(samples) {
  if (!Array.isArray(samples) || samples.length < MIN_TREND_SAMPLES) return "";
  const recent = samples.slice(-(TREND_SAMPLES + 1)).filter((v) => typeof v === "number");
  const deltas = recent.slice(1).map((v, i) => Math.max(0, v - recent[i]));
  return deltas.length >= MIN_TREND_SAMPLES - 1 ? sparkline(deltas, deltas.length) : "";
}
function parseStartMs(value) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value < EPOCH_SECONDS_LIMIT ? value * 1e3 : value;
  }
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}
function contextSegment(task, colors) {
  const tokens = task.tokenCount;
  if (typeof tokens !== "number" || tokens <= 0) return "";
  const size = task.contextWindowSize;
  const tokenText = `${formatTokens(tokens)} tok`;
  if (typeof size !== "number" || size <= 0) return label(tokenText, colors);
  const percent = Math.min(100, Math.round(tokens / size * 100));
  return `${coloredBar(percent, CONTEXT_BAR_WIDTH, colors)} ${percent}% ${label(tokenText, colors)}`;
}
function renderSubagentRow(task, columns, config, nowMs) {
  const colors = config.colors;
  const isRunning = (task.status ?? "running") === "running";
  const title = task.name || task.description || task.type || task.label || "agent";
  const parts = [
    `${isRunning ? yellow("\u25D0") : green("\u2713")} ${magenta(title)}`
  ];
  const model2 = task.model ? task.model.startsWith("claude-") ? modelLabel(task.model) : task.model : "";
  if (model2) parts.push(label(`[${model2}]`, colors));
  if (task.effort !== void 0 && task.effort !== "") parts.push(dim(String(task.effort)));
  const context = contextSegment(task, colors);
  if (context) parts.push(context);
  const trend = isRunning ? tokenTrend(task.tokenSamples) : "";
  if (trend) parts.push(dim(trend));
  const startMs = parseStartMs(task.startTime);
  if (isRunning && startMs !== null) parts.push(label(formatDurationMs(Math.max(0, nowMs - startMs)), colors));
  let row = parts.join(" ");
  const detail = [task.label, task.description].find((text) => text && text !== title);
  if (detail) row += label(`: ${detail}`, colors);
  return truncateToWidth(row, columns);
}
function renderSubagentLines(input, config, nowMs) {
  const columns = typeof input.columns === "number" && input.columns > 0 ? input.columns : DEFAULT_COLUMNS;
  const tasks = Array.isArray(input.tasks) ? input.tasks : [];
  return tasks.filter((task) => typeof task?.id === "string" && task.id).map((task) => JSON.stringify({ id: task.id, content: renderSubagentRow(task, columns, config, nowMs) }));
}
async function mainSubagents() {
  try {
    const input = await readStdin();
    if (!input) return;
    const lines = renderSubagentLines(input, await loadConfig(), Date.now());
    if (lines.length > 0) console.log(lines.join("\n"));
  } catch {
  }
}
export {
  mainSubagents,
  renderSubagentLines,
  renderSubagentRow
};
