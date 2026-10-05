#!/usr/bin/env node
// claude-hud statusline launcher.
// Lives outside the versioned plugin install (copied to ~/.claude/scripts by
// /claude-hud:setup) so settings.json never hardcodes a plugin version dir:
// it resolves the installed version at every invocation, surviving plugin
// updates without re-running setup.
// `--subagents` runs the subagentStatusLine renderer instead of the HUD.

import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { join, isAbsolute } from "node:path";
import { homedir } from "node:os";
import { pathToFileURL } from "node:url";

const watchdog = setTimeout(() => process.exit(0), 5000);
watchdog.unref();

const PLUGIN_KEY = "claude-hud@claude-hud";
const SUBAGENT_MODE = process.argv.includes("--subagents");
const ENTRY_FILE = SUBAGENT_MODE ? "subagent-line.js" : "index.js";

/** Single-file esbuild output loads ~25 ms faster than ~35 separate modules; fall back to them. */
function entryIn(distDir) {
  const bundled = join(distDir, "bundle", ENTRY_FILE);
  if (existsSync(bundled)) return bundled;
  const modular = join(distDir, ENTRY_FILE);
  return existsSync(modular) ? modular : null;
}
const VERSION_DIR = /^\d+(\.\d+)*$/;

function getHomeDir() {
  const envHome = process.env.HOME?.trim();
  if (envHome && isAbsolute(envHome)) {
    try {
      if (statSync(envHome).isDirectory()) {
        return envHome;
      }
    } catch {
      // fall through to os.homedir()
    }
  }
  return homedir();
}

function getClaudeConfigDir() {
  const envConfigDir = process.env.CLAUDE_CONFIG_DIR?.trim();
  if (envConfigDir) {
    return envConfigDir;
  }
  return join(getHomeDir(), ".claude");
}

function compareVersions(a, b) {
  const pa = a.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** The install Claude Code itself recorded; authoritative over a directory scan. */
function readRecordedInstall(claudeDir) {
  try {
    const raw = JSON.parse(readFileSync(join(claudeDir, "plugins", "installed_plugins.json"), "utf8"));
    const installPath = raw?.plugins?.[PLUGIN_KEY]?.[0]?.installPath;
    if (typeof installPath !== "string") return null;
    return entryIn(join(installPath, "dist"));
  } catch {
    return null;
  }
}

/**
 * Fallback: newest version-named cache dir. Commit-hash dirs would parse as
 * bogus versions, and `.orphaned_at` marks a dir Claude Code has retired.
 */
function scanCache(claudeDir) {
  const cacheRoot = join(claudeDir, "plugins", "cache", "claude-hud", "claude-hud");
  try {
    const versions = readdirSync(cacheRoot)
      .filter((v) => VERSION_DIR.test(v))
      .filter((v) => !existsSync(join(cacheRoot, v, ".orphaned_at")))
      .filter((v) => entryIn(join(cacheRoot, v, "dist")) !== null)
      .sort(compareVersions);
    if (versions.length > 0) {
      return entryIn(join(cacheRoot, versions[versions.length - 1], "dist"));
    }
  } catch {
    // no cache install; try the marketplace clone below
  }
  return null;
}

function resolveHudEntry() {
  const claudeDir = getClaudeConfigDir();
  const recorded = readRecordedInstall(claudeDir) ?? scanCache(claudeDir);
  if (recorded) {
    return recorded;
  }

  return entryIn(join(claudeDir, "plugins", "marketplaces", "claude-hud", "dist"));
}

const entry = resolveHudEntry();
if (!entry) {
  // In subagent mode printing nothing keeps Claude Code's default rows.
  if (!SUBAGENT_MODE) console.log("[claude-hud] No installed version found");
  process.exit(0);
}

const hud = await import(pathToFileURL(entry).href);
await (SUBAGENT_MODE ? hud.mainSubagents() : hud.main());
