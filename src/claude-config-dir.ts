import * as path from 'node:path';
import * as os from 'node:os';
import * as fs from 'node:fs';

export function getHomeDir(): string {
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

function expandHomeDirPrefix(inputPath: string, homeDir: string): string {
  if (inputPath === '~') {
    return homeDir;
  }
  if (inputPath.startsWith('~/') || inputPath.startsWith('~\\')) {
    return path.join(homeDir, inputPath.slice(2));
  }
  return inputPath;
}

export function getClaudeConfigDir(homeDir: string): string {
  const envConfigDir = process.env.CLAUDE_CONFIG_DIR?.trim();
  if (!envConfigDir) {
    return path.join(homeDir, '.claude');
  }
  return path.resolve(expandHomeDirPrefix(envConfigDir, homeDir));
}

/** Claude Code's state file: `~/.claude.json`, or inside CLAUDE_CONFIG_DIR when that is set. */
export function getClaudeConfigJsonPath(homeDir: string): string {
  const baseDir = process.env.CLAUDE_CONFIG_DIR?.trim() ? getClaudeConfigDir(homeDir) : homeDir;
  return path.join(baseDir, '.claude.json');
}

export function getHudPluginDir(homeDir: string): string {
  return path.join(getClaudeConfigDir(homeDir), 'plugins', 'claude-hud');
}
