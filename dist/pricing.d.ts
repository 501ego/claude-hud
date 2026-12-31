import type { StdinData } from './types.js';
export interface PricingRate {
    inputPerMTok: number;
    outputPerMTok: number;
    cacheReadPerMTok: number;
    cacheWritePerMTok: number;
    /** The real price depends on something the HUD cannot see: shown with "~$". */
    approximate?: boolean;
}
export interface RateLookup {
    rate: PricingRate;
    /** false when the model couldn't be identified and DEFAULT_RATE was used */
    known: boolean;
}
export declare function lookupRateInfo(modelId: string): RateLookup;
export declare function lookupRate(modelId: string): PricingRate;
export declare function isRateKnown(modelId: string): boolean;
/** `cacheWrite1hTokens` is the part of `cacheWriteTokens` written with the 1-hour TTL. */
export declare function estimateCostFromTokens(modelName: string, inputTokens: number, outputTokens: number, cacheReadTokens: number, cacheWriteTokens: number, cacheWrite1hTokens?: number): number | null;
export declare function estimateCost(stdin: StdinData): {
    cost: number | null;
    totalTokens: number;
};
/**
 * Session cost as Claude Code reports it on stdin (`cost.total_cost_usd`,
 * list price or the user's `modelPricing`). Null when absent, so callers fall
 * back to the token-based estimate.
 */
export declare function getReportedCost(stdin: StdinData): number | null;
//# sourceMappingURL=pricing.d.ts.map