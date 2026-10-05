import * as fs from 'node:fs';
import * as path from 'node:path';
import { getHudPluginDir, getHomeDir } from '../claude-config-dir.js';
/** A session counts as active if its transcript changed this recently. */
const ACTIVE_WINDOW_MS = 5 * 60 * 1000;
/**
 * Sessions sharing the quota right now: every session's HUD rewrites its
 * transcript cache file when the transcript grows, so recent cache files
 * are recent sessions. Cheap (one readdir + stats) and best-effort.
 */
export function countActiveSessions(nowMs = Date.now()) {
    const dir = path.join(getHudPluginDir(getHomeDir()), 'transcript-cache');
    let names;
    try {
        names = fs.readdirSync(dir);
    }
    catch {
        return 0;
    }
    let active = 0;
    for (const name of names) {
        try {
            if (nowMs - fs.statSync(path.join(dir, name)).mtimeMs <= ACTIVE_WINDOW_MS)
                active++;
        }
        catch {
        }
    }
    return active;
}
//# sourceMappingURL=active-sessions.js.map