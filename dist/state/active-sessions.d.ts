/**
 * Sessions sharing the quota right now: every session's HUD rewrites its
 * transcript cache file when the transcript grows, so recent cache files
 * are recent sessions. Cheap (one readdir + stats) and best-effort.
 */
export declare function countActiveSessions(nowMs?: number): number;
//# sourceMappingURL=active-sessions.d.ts.map