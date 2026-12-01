import type { RenderContext } from '../../types.js';
export declare function renderProjectLine(ctx: RenderContext): string | null;
/**
 * Session modes that change how the model runs, shown only when they depart
 * from the default: fast mode on, extended thinking off, a `--agent` persona.
 */
export declare function formatModelModifiers(ctx: RenderContext): string;
export declare function renderGitFilesLine(ctx: RenderContext, terminalWidth?: number | null): string | null;
//# sourceMappingURL=project.d.ts.map