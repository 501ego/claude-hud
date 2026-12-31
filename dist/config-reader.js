import * as fs from 'fs';
import * as path from 'path';
import { createHash } from 'node:crypto';
import { createDebug } from './debug.js';
import { getClaudeConfigDir, getClaudeConfigJsonPath, getHudPluginDir, getHomeDir } from './claude-config-dir.js';
import { sanitizeText } from './utils/sanitize.js';
const debug = createDebug('config');
function getMcpServerNames(filePath) {
    if (!fs.existsSync(filePath))
        return new Set();
    try {
        const content = fs.readFileSync(filePath, 'utf8');
        const config = JSON.parse(content);
        if (config.mcpServers && typeof config.mcpServers === 'object') {
            return new Set(Object.keys(config.mcpServers));
        }
    }
    catch (error) {
        debug(`Failed to read MCP servers from ${filePath}:`, error);
    }
    return new Set();
}
function getDisabledMcpServers(filePath, key) {
    if (!fs.existsSync(filePath))
        return new Set();
    try {
        const content = fs.readFileSync(filePath, 'utf8');
        const config = JSON.parse(content);
        if (Array.isArray(config[key])) {
            const validNames = config[key].filter((s) => typeof s === 'string');
            if (validNames.length !== config[key].length) {
                debug(`${key} in ${filePath} contains non-string values, ignoring them`);
            }
            return new Set(validNames);
        }
    }
    catch (error) {
        debug(`Failed to read ${key} from ${filePath}:`, error);
    }
    return new Set();
}
/**
 * Count configured handlers, not event keys: `{ "Stop": [] }` is zero hooks and
 * one matcher group holding two commands is two.
 */
function countHookHandlers(hooks) {
    let count = 0;
    for (const groups of Object.values(hooks)) {
        if (!Array.isArray(groups))
            continue;
        for (const group of groups) {
            const handlers = group?.hooks;
            if (Array.isArray(handlers))
                count += handlers.length;
        }
    }
    return count;
}
function countHooksInFile(filePath) {
    if (!fs.existsSync(filePath))
        return 0;
    try {
        const content = fs.readFileSync(filePath, 'utf8');
        const config = JSON.parse(content);
        if (config.hooks && typeof config.hooks === 'object') {
            return countHookHandlers(config.hooks);
        }
    }
    catch (error) {
        debug(`Failed to read hooks from ${filePath}:`, error);
    }
    return 0;
}
function readStringSetting(filePath, key) {
    if (!fs.existsSync(filePath))
        return undefined;
    try {
        const content = fs.readFileSync(filePath, 'utf8');
        const config = JSON.parse(content);
        if (typeof config[key] === 'string') {
            const value = sanitizeText(config[key]).trim();
            return value.length > 0 ? value : undefined;
        }
    }
    catch (error) {
        debug(`Failed to read ${key} from ${filePath}:`, error);
    }
    return undefined;
}
/**
 * Count `.md` rules below `rulesDir`, following symlinks as Claude Code does.
 * Each real directory is visited once, so a link back to a parent cannot loop.
 */
function scanRules(rulesDir) {
    const scan = { count: 0, sentinels: [] };
    const visited = new Set();
    const visit = (dir) => {
        let entries;
        try {
            const realDir = fs.realpathSync(dir);
            if (visited.has(realDir))
                return;
            visited.add(realDir);
            scan.sentinels.push(dir);
            entries = fs.readdirSync(dir, { withFileTypes: true });
        }
        catch (error) {
            debug(`Failed to read rules from ${dir}:`, error);
            return;
        }
        for (const entry of entries) {
            const fullPath = path.join(dir, entry.name);
            let target = entry;
            if (entry.isSymbolicLink()) {
                try {
                    target = fs.statSync(fullPath);
                }
                catch {
                    scan.sentinels.push(fullPath);
                    continue;
                }
            }
            if (target.isDirectory()) {
                visit(fullPath);
            }
            else if (target.isFile() && entry.name.endsWith('.md')) {
                scan.count++;
            }
        }
    };
    if (fs.existsSync(rulesDir))
        visit(rulesDir);
    return scan;
}
function normalizePathForComparison(inputPath) {
    let normalized = path.normalize(path.resolve(inputPath));
    const root = path.parse(normalized).root;
    while (normalized.length > root.length && normalized.endsWith(path.sep)) {
        normalized = normalized.slice(0, -1);
    }
    return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}
function pathsReferToSameLocation(pathA, pathB) {
    if (normalizePathForComparison(pathA) === normalizePathForComparison(pathB)) {
        return true;
    }
    if (!fs.existsSync(pathA) || !fs.existsSync(pathB)) {
        return false;
    }
    try {
        const realPathA = fs.realpathSync.native(pathA);
        const realPathB = fs.realpathSync.native(pathB);
        return normalizePathForComparison(realPathA) === normalizePathForComparison(realPathB);
    }
    catch {
        return false;
    }
}
// Bump when the counting rules change so entries cached under old rules are not reused.
// v2: hooks count handlers instead of event keys.
// v3: symlinked rules count; state file read from inside CLAUDE_CONFIG_DIR.
const CONFIG_CACHE_VERSION = 3;
function getConfigCachePath(cwd, claudeConfigDir, homeDir) {
    const identity = JSON.stringify({ v: CONFIG_CACHE_VERSION, cwd, claudeConfigDir });
    const hash = createHash('sha256').update(identity).digest('hex');
    return path.join(getHudPluginDir(homeDir), 'config-cache', `${hash}.json`);
}
function statSentinel(filePath) {
    try {
        const stat = fs.statSync(filePath);
        return { mtimeMs: stat.mtimeMs, size: stat.size };
    }
    catch {
        return null;
    }
}
function buildSentinelPaths(claudeDir, claudeConfigJsonPath, cwd) {
    const paths = [
        path.join(claudeDir, 'CLAUDE.md'),
        path.join(claudeDir, 'rules'),
        path.join(claudeDir, 'settings.json'),
        path.join(claudeDir, 'settings.local.json'),
        claudeConfigJsonPath,
    ];
    if (cwd) {
        paths.push(cwd, path.join(cwd, '.claude'), path.join(cwd, '.claude', 'rules'), path.join(cwd, '.mcp.json'), path.join(cwd, '.claude', 'settings.json'), path.join(cwd, '.claude', 'settings.local.json'));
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
    if (keysA.length !== keysB.length)
        return false;
    for (const key of keysA) {
        const sa = a[key];
        const sb = b[key];
        if (sa === null && sb === null)
            continue;
        if (sa === null || sb === null)
            return false;
        if (sa.mtimeMs !== sb.mtimeMs || sa.size !== sb.size)
            return false;
    }
    return true;
}
function isConfigCounts(value) {
    if (!value || typeof value !== 'object') {
        return false;
    }
    const counts = value;
    return (typeof counts.claudeMdCount === 'number'
        && Number.isFinite(counts.claudeMdCount)
        && counts.claudeMdCount >= 0
        && typeof counts.rulesCount === 'number'
        && Number.isFinite(counts.rulesCount)
        && counts.rulesCount >= 0
        && typeof counts.mcpCount === 'number'
        && Number.isFinite(counts.mcpCount)
        && counts.mcpCount >= 0
        && typeof counts.hooksCount === 'number'
        && Number.isFinite(counts.hooksCount)
        && counts.hooksCount >= 0
        && (counts.outputStyle === undefined || typeof counts.outputStyle === 'string'));
}
function readConfigCache(cacheKey, homeDir) {
    try {
        const cachePath = getConfigCachePath(cacheKey.cwd, cacheKey.claudeConfigDir, homeDir);
        const raw = fs.readFileSync(cachePath, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed.key?.cwd !== cacheKey.cwd || parsed.key?.claudeConfigDir !== cacheKey.claudeConfigDir) {
            return null;
        }
        if (!isConfigCounts(parsed.data)) {
            return null;
        }
        return parsed;
    }
    catch {
        return null;
    }
}
function writeConfigCache(key, data, homeDir) {
    try {
        const cachePath = getConfigCachePath(key.cwd, key.claudeConfigDir, homeDir);
        fs.mkdirSync(path.dirname(cachePath), { recursive: true });
        const payload = { key, data };
        fs.writeFileSync(cachePath, JSON.stringify(payload), 'utf8');
    }
    catch {
    }
}
function computeConfigCountsFresh(cwd) {
    let claudeMdCount = 0;
    let rulesCount = 0;
    let hooksCount = 0;
    let outputStyle;
    const homeDir = getHomeDir();
    const claudeDir = getClaudeConfigDir(homeDir);
    const userMcpServers = new Set();
    const projectMcpServers = new Set();
    if (fs.existsSync(path.join(claudeDir, 'CLAUDE.md'))) {
        claudeMdCount++;
    }
    rulesCount += scanRules(path.join(claudeDir, 'rules')).count;
    const userSettings = path.join(claudeDir, 'settings.json');
    for (const name of getMcpServerNames(userSettings)) {
        userMcpServers.add(name);
    }
    hooksCount += countHooksInFile(userSettings);
    outputStyle = readStringSetting(userSettings, 'outputStyle');
    const userLocalSettings = path.join(claudeDir, 'settings.local.json');
    outputStyle = readStringSetting(userLocalSettings, 'outputStyle') ?? outputStyle;
    const userClaudeJson = getClaudeConfigJsonPath(homeDir);
    for (const name of getMcpServerNames(userClaudeJson)) {
        userMcpServers.add(name);
    }
    const disabledUserMcps = getDisabledMcpServers(userClaudeJson, 'disabledMcpServers');
    for (const name of disabledUserMcps) {
        userMcpServers.delete(name);
    }
    const projectClaudeDir = cwd ? path.join(cwd, '.claude') : null;
    const projectClaudeOverlapsUserScope = projectClaudeDir
        ? pathsReferToSameLocation(projectClaudeDir, claudeDir)
        : false;
    if (cwd) {
        if (fs.existsSync(path.join(cwd, 'CLAUDE.md'))) {
            claudeMdCount++;
        }
        if (fs.existsSync(path.join(cwd, 'CLAUDE.local.md'))) {
            claudeMdCount++;
        }
        if (!projectClaudeOverlapsUserScope && fs.existsSync(path.join(cwd, '.claude', 'CLAUDE.md'))) {
            claudeMdCount++;
        }
        if (fs.existsSync(path.join(cwd, '.claude', 'CLAUDE.local.md'))) {
            claudeMdCount++;
        }
        if (!projectClaudeOverlapsUserScope) {
            rulesCount += scanRules(path.join(cwd, '.claude', 'rules')).count;
        }
        const mcpJsonServers = getMcpServerNames(path.join(cwd, '.mcp.json'));
        const projectSettings = path.join(cwd, '.claude', 'settings.json');
        if (!projectClaudeOverlapsUserScope) {
            for (const name of getMcpServerNames(projectSettings)) {
                projectMcpServers.add(name);
            }
            hooksCount += countHooksInFile(projectSettings);
            outputStyle = readStringSetting(projectSettings, 'outputStyle') ?? outputStyle;
        }
        const localSettings = path.join(cwd, '.claude', 'settings.local.json');
        for (const name of getMcpServerNames(localSettings)) {
            projectMcpServers.add(name);
        }
        hooksCount += countHooksInFile(localSettings);
        outputStyle = readStringSetting(localSettings, 'outputStyle') ?? outputStyle;
        const disabledMcpJsonServers = getDisabledMcpServers(localSettings, 'disabledMcpjsonServers');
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
export async function countConfigs(cwd) {
    const homeDir = getHomeDir();
    const claudeDir = getClaudeConfigDir(homeDir);
    const claudeConfigJsonPath = getClaudeConfigJsonPath(homeDir);
    const normalizedCwd = cwd ? path.resolve(cwd) : null;
    const staticSentinelPaths = buildSentinelPaths(claudeDir, claudeConfigJsonPath, normalizedCwd);
    const cached = readConfigCache({ cwd: normalizedCwd, claudeConfigDir: claudeDir }, homeDir);
    const cacheValidationPaths = cached
        ? Array.from(new Set([...staticSentinelPaths, ...Object.keys(cached.key.sentinels)]))
        : staticSentinelPaths;
    const currentSentinels = statSentinels(cacheValidationPaths);
    if (cached && sentinelsMatch(cached.key.sentinels, currentSentinels)) {
        return cached.data;
    }
    const result = computeConfigCountsFresh(cwd);
    const ruleSentinelPaths = scanRules(path.join(claudeDir, 'rules')).sentinels;
    const projectClaudeDir = normalizedCwd ? path.join(normalizedCwd, '.claude') : null;
    const projectClaudeOverlapsUserScope = projectClaudeDir
        ? pathsReferToSameLocation(projectClaudeDir, claudeDir)
        : false;
    if (normalizedCwd && !projectClaudeOverlapsUserScope) {
        ruleSentinelPaths.push(...scanRules(path.join(normalizedCwd, '.claude', 'rules')).sentinels);
    }
    const cacheSentinelPaths = Array.from(new Set([...staticSentinelPaths, ...ruleSentinelPaths]));
    const cacheKey = {
        cwd: normalizedCwd,
        claudeConfigDir: claudeDir,
        sentinels: statSentinels(cacheSentinelPaths),
    };
    writeConfigCache(cacheKey, result, homeDir);
    return result;
}
//# sourceMappingURL=config-reader.js.map