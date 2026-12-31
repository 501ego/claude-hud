import type { HudConfig } from './config.js';
import type { GitStatus } from './git.js';
export interface StdinData {
    transcript_path?: string;
    cwd?: string;
    model?: {
        id?: string;
        display_name?: string;
    };
    context_window?: {
        context_window_size?: number;
        current_usage?: {
            input_tokens?: number;
            output_tokens?: number;
            cache_creation_input_tokens?: number;
            cache_read_input_tokens?: number;
        } | null;
        used_percentage?: number | null;
        remaining_percentage?: number | null;
    };
    cost?: {
        total_cost_usd?: number | null;
        total_duration_ms?: number | null;
        total_api_duration_ms?: number | null;
        total_lines_added?: number | null;
        total_lines_removed?: number | null;
    } | null;
    rate_limits?: {
        five_hour?: {
            used_percentage?: number | null;
            resets_at?: number | null;
        } | null;
        seven_day?: {
            used_percentage?: number | null;
            resets_at?: number | null;
        } | null;
        /** Claude apps gateway spend limit (Claude Code v2.1.251+; USD fields v2.1.284+). */
        spend_limit?: {
            used_percentage?: number | null;
            resets_at?: number | null;
            used_usd?: number | null;
            limit_usd?: number | null;
            period?: string | null;
        } | null;
    } | null;
    session_name?: string;
    workspace?: {
        current_dir?: string;
        project_dir?: string;
        git_worktree?: string;
        repo?: {
            host?: string;
            owner?: string;
            name?: string;
        };
    };
    output_style?: {
        name?: string;
    };
    /** Live session effort, including mid-session /effort changes. */
    effort?: {
        level?: string;
    };
    prompt_cache?: {
        warm?: boolean;
        hit_ratio?: number | null;
        /** Unix epoch seconds when the warm cache expires. */
        expires_at?: number | null;
    } | null;
    agent?: {
        name?: string;
    };
    fast_mode?: boolean;
    thinking?: {
        enabled?: boolean;
    };
    pr?: {
        number?: number;
        url?: string;
        review_state?: string;
        kind?: string;
    };
    worktree?: {
        name?: string;
        branch?: string;
    };
}
export interface ToolEntry {
    id: string;
    name: string;
    target?: string;
    status: 'running' | 'completed' | 'error';
    startTime: Date;
    endTime?: Date;
}
export interface AgentEntry {
    id: string;
    type: string;
    model?: string;
    description?: string;
    status: 'running' | 'completed';
    startTime: Date;
    endTime?: Date;
}
export interface TodoItem {
    content: string;
    status: 'pending' | 'in_progress' | 'completed';
}
export interface UsageData {
    fiveHour: number | null;
    sevenDay: number | null;
    fiveHourResetAt: Date | null;
    sevenDayResetAt: Date | null;
    /** Gateway spend limit; absent outside a Claude apps gateway. */
    spend?: SpendLimitData | null;
}
export interface SpendLimitData {
    percent: number;
    resetAt: Date | null;
    usedUsd: number | null;
    limitUsd: number | null;
    period: string | null;
}
export interface MemoryInfo {
    totalBytes: number;
    usedBytes: number;
    freeBytes: number;
    usedPercent: number;
}
/** Check if usage limit is reached (either window at 100%) */
export declare function isLimitReached(data: UsageData): boolean;
export interface SessionTokenUsage {
    inputTokens: number;
    outputTokens: number;
    cacheCreationTokens: number;
    /** Part of cacheCreationTokens written with the 1-hour TTL, which costs more. Absent when none. */
    cacheCreation1hTokens?: number;
    cacheReadTokens: number;
}
export interface TranscriptData {
    tools: ToolEntry[];
    agents: AgentEntry[];
    todos: TodoItem[];
    sessionStart?: Date;
    sessionName?: string;
    sessionTokens?: SessionTokenUsage;
    modelUsage?: Record<string, SessionTokenUsage>;
    /** MCP servers Claude Code could not connect to; absent when all connected. */
    failedMcpServers?: string[];
    /** Still catching up with a large transcript: only the session start and name are filled in. */
    partial?: boolean;
}
export interface RenderContext {
    stdin: StdinData;
    transcript: TranscriptData;
    claudeMdCount: number;
    rulesCount: number;
    mcpCount: number;
    hooksCount: number;
    sessionDuration: string;
    extraLabel: string | null;
    gitStatus: GitStatus | null;
    usageData: UsageData | null;
    memoryUsage: MemoryInfo | null;
    config: HudConfig;
    outputStyle?: string;
    terminalWidth: number;
    burnRate?: number | null;
    burnTrend?: number[] | null;
    effortLevel?: string | null;
    /** Estimated minutes until the context window hits the autocompact threshold */
    compactEtaMin?: number | null;
    /** Estimated minutes until the 5h quota hits 100% (only set when before reset) */
    fiveHourExhaustMin?: number | null;
    /** Claude sessions whose transcript changed in the last few minutes (shared quota). */
    activeSessions?: number;
    /** Resolved pet status (null/undefined = pet disabled) */
    pet?: {
        state: string;
        level: string;
        alert?: string | null;
    } | null;
}
//# sourceMappingURL=types.d.ts.map