import type { RenderContext } from "../../types.js";
/** "cache 1m" while a warm prompt cache is about to expire, else null. */
export declare function formatCacheExpiry(ctx: RenderContext, nowMs: number): string | null;
export declare function renderIdentityLine(ctx: RenderContext): string;
//# sourceMappingURL=identity.d.ts.map