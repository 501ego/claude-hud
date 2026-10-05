import type { HudConfig } from './config.js';
/** One row of the agent panel, as Claude Code sends it to `subagentStatusLine`. */
export interface SubagentTask {
    id: string;
    name?: string;
    type?: string;
    status?: string;
    description?: string;
    label?: string;
    startTime?: number | string;
    model?: string;
    effort?: string | number;
    contextWindowSize?: number;
    tokenCount?: number;
    tokenSamples?: number[];
    cwd?: string;
}
export interface SubagentInput {
    columns?: number;
    tasks?: SubagentTask[];
}
/**
 * Row body for one subagent: status, name, model, effort, context use,
 * elapsed time and description, cut to the panel width.
 */
export declare function renderSubagentRow(task: SubagentTask, columns: number, config: HudConfig, nowMs: number): string;
/** One JSON line per task, in the `{ id, content }` shape Claude Code reads back. */
export declare function renderSubagentLines(input: SubagentInput, config: HudConfig, nowMs: number): string[];
export declare function mainSubagents(): Promise<void>;
//# sourceMappingURL=subagent-line.d.ts.map