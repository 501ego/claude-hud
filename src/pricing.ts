import type { StdinData } from './types.js';

export interface PricingRate {
  inputPerMTok: number;
  outputPerMTok: number;
  cacheReadPerMTok: number;
  cacheWritePerMTok: number;
}

// Anthropic first-party list prices per MTok (platform.claude.com pricing, 2026-10).
// cacheWrite = 5-minute cache write. Keys match by substring, longest key wins,
// so 'claude-opus-5-5' beats 'claude-opus-5' and 'claude-sonnet-5' covers 5.5.
const PRICING: Record<string, PricingRate> = {
  'claude-fable-5-1':     { inputPerMTok: 10,   outputPerMTok: 50,   cacheReadPerMTok: 0.25, cacheWritePerMTok: 12.5 },
  'claude-mythos-5-1':    { inputPerMTok: 10,   outputPerMTok: 50,   cacheReadPerMTok: 0.25, cacheWritePerMTok: 12.5 },
  'claude-fable-5':       { inputPerMTok: 10,   outputPerMTok: 50,   cacheReadPerMTok: 1.0,  cacheWritePerMTok: 12.5 },
  'claude-opus-5-5':      { inputPerMTok: 4,    outputPerMTok: 20,   cacheReadPerMTok: 0.2,  cacheWritePerMTok: 5 },
  'claude-opus-5':        { inputPerMTok: 5,    outputPerMTok: 25,   cacheReadPerMTok: 0.5,  cacheWritePerMTok: 6.25 },
  'claude-opus-4':        { inputPerMTok: 5,    outputPerMTok: 25,   cacheReadPerMTok: 0.5,  cacheWritePerMTok: 6.25 },
  'claude-opus-4-1':      { inputPerMTok: 15,   outputPerMTok: 75,   cacheReadPerMTok: 1.5,  cacheWritePerMTok: 18.75 },
  'claude-sonnet-5':      { inputPerMTok: 2,    outputPerMTok: 10,   cacheReadPerMTok: 0.2,  cacheWritePerMTok: 2.5 },
  'claude-sonnet-4':      { inputPerMTok: 3,    outputPerMTok: 15,   cacheReadPerMTok: 0.3,  cacheWritePerMTok: 3.75 },
  'claude-haiku-4':       { inputPerMTok: 1,    outputPerMTok: 5,    cacheReadPerMTok: 0.1,  cacheWritePerMTok: 1.25 },
  'claude-3-5-sonnet':    { inputPerMTok: 3,    outputPerMTok: 15,   cacheReadPerMTok: 0.3,  cacheWritePerMTok: 3.75 },
  'claude-3-5-haiku':     { inputPerMTok: 0.8,  outputPerMTok: 4,    cacheReadPerMTok: 0.08, cacheWritePerMTok: 1.0 },
};

const FAMILY_FALLBACK: Record<string, string> = {
  fable: 'claude-fable-5-1',
  mythos: 'claude-mythos-5-1',
  opus: 'claude-opus-5-5',
  sonnet: 'claude-sonnet-5',
  haiku: 'claude-haiku-4',
};

const DEFAULT_RATE: PricingRate = { inputPerMTok: 3, outputPerMTok: 15, cacheReadPerMTok: 0.3, cacheWritePerMTok: 3.75 };

export interface RateLookup {
  rate: PricingRate;
  /** false when the model couldn't be identified and DEFAULT_RATE was used */
  known: boolean;
}

export function lookupRateInfo(modelId: string): RateLookup {
  const lower = modelId.toLowerCase();
  let bestKey = '';
  for (const key of Object.keys(PRICING)) {
    if (lower.includes(key) && key.length > bestKey.length) {
      bestKey = key;
    }
  }
  if (bestKey) {
    return { rate: PRICING[bestKey], known: true };
  }
  for (const family of Object.keys(FAMILY_FALLBACK)) {
    if (lower.includes(family)) {
      // A family guess is an approximation: report it as unknown so the
      // renderer marks the figure with "~$".
      return { rate: PRICING[FAMILY_FALLBACK[family]], known: false };
    }
  }
  return { rate: DEFAULT_RATE, known: false };
}

export function lookupRate(modelId: string): PricingRate {
  return lookupRateInfo(modelId).rate;
}

export function isRateKnown(modelId: string): boolean {
  return lookupRateInfo(modelId).known;
}

function toFiniteNumber(value: number | null | undefined): number {
  return Number.isFinite(value as number) ? (value as number) : 0;
}

export function estimateCostFromTokens(modelName: string, inputTokens: number, outputTokens: number, cacheReadTokens: number, cacheWriteTokens: number): number | null {
  const rate = lookupRate(modelName);
  const cost = (inputTokens * rate.inputPerMTok + outputTokens * rate.outputPerMTok + cacheReadTokens * rate.cacheReadPerMTok + cacheWriteTokens * rate.cacheWritePerMTok) / 1_000_000;
  return Number.isFinite(cost) ? cost : null;
}

export function estimateCost(stdin: StdinData): { cost: number | null; totalTokens: number } {
  const modelName = stdin.model?.id ?? stdin.model?.display_name ?? '';
  const usage = stdin.context_window?.current_usage;

  const inputTokens = toFiniteNumber(usage?.input_tokens);
  const outputTokens = toFiniteNumber(usage?.output_tokens);
  const cacheReadTokens = toFiniteNumber(usage?.cache_read_input_tokens);
  const cacheWriteTokens = toFiniteNumber(usage?.cache_creation_input_tokens);
  const totalTokens = inputTokens + outputTokens;

  const rate = lookupRate(modelName);
  const cost = (inputTokens * rate.inputPerMTok + outputTokens * rate.outputPerMTok + cacheReadTokens * rate.cacheReadPerMTok + cacheWriteTokens * rate.cacheWritePerMTok) / 1_000_000;

  return { cost: Number.isFinite(cost) ? cost : null, totalTokens };
}

/**
 * Session cost as Claude Code reports it on stdin (`cost.total_cost_usd`,
 * list price or the user's `modelPricing`). Null when absent, so callers fall
 * back to the token-based estimate.
 */
export function getReportedCost(stdin: StdinData): number | null {
  const reported = stdin?.cost?.total_cost_usd;
  return typeof reported === 'number' && Number.isFinite(reported) && reported >= 0 ? reported : null;
}
