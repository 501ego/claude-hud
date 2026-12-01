import { readStdin, getUsageFromStdin } from "./stdin.js";
import { parseTranscript } from "./transcript.js";
import { render } from "./render/index.js";
import { countConfigs } from "./config-reader.js";
import { getGitStatus } from "./git.js";
import { loadConfig } from "./config.js";
import { getMemoryUsage } from "./memory.js";
export type MainDeps = {
    readStdin: typeof readStdin;
    getUsageFromStdin: typeof getUsageFromStdin;
    parseTranscript: typeof parseTranscript;
    countConfigs: typeof countConfigs;
    getGitStatus: typeof getGitStatus;
    loadConfig: typeof loadConfig;
    getMemoryUsage: typeof getMemoryUsage;
    render: typeof render;
    now: () => number;
    log: (...args: unknown[]) => void;
};
export declare function main(overrides?: Partial<MainDeps>): Promise<void>;
/**
 * Session wall time. Claude Code's `cost.total_duration_ms` wins: it accumulates
 * across resumes and skips the time the session was closed, which the
 * transcript's first timestamp cannot tell apart.
 */
export declare function formatSessionDuration(sessionStart?: Date, now?: () => number, reportedMs?: number | null): string;
//# sourceMappingURL=index.d.ts.map