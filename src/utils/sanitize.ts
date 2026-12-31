/**
 * Text the HUD prints but did not write (session names, commands, file and
 * branch names, task titles) may carry terminal control sequences: printed raw
 * they could retitle the window, forge links or hide output. Every such string
 * goes through here where it enters the HUD, so renderers can trust it.
 */

// Whole sequences go first, so "\x1b[31mred" leaves "red" and not "[31mred".
// The payload stops at any other introducer, which keeps the scan linear.
const STRING_SEQUENCE = /(?:\x1b[\]PX^_]|[\x90\x98\x9d-\x9f])[^\x07\x1b\x90\x98\x9c-\x9f]*(?:\x07|\x1b\\|\x9c)/g;
const CSI_SEQUENCE = /(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]/g;
const SHORT_ESCAPE = /\x1b[ -/]*[0-~]/g;
const WHITESPACE_CONTROL = /[\t\n\v\f\r\x85\u2028\u2029]+/g;
const CONTROL = /[\x00-\x1f\x7f-\x9f]/g;
/** Bidi marks reorder the text around them, so a name could disguise what follows. */
const BIDI_CONTROL = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

const NEEDS_CLEANING = /[\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/;

export function sanitizeText(text: string): string {
  if (!NEEDS_CLEANING.test(text)) return text;
  return text
    .replace(STRING_SEQUENCE, '')
    .replace(CSI_SEQUENCE, '')
    .replace(SHORT_ESCAPE, '')
    .replace(WHITESPACE_CONTROL, ' ')
    .replace(CONTROL, '')
    .replace(BIDI_CONTROL, '');
}

/** Clean string, or undefined when the value is not a string at all. */
export function sanitizeOptional(value: unknown): string | undefined {
  return typeof value === 'string' ? sanitizeText(value) : undefined;
}

/** Copy of a parsed JSON value with every string cleaned, except under `rawKeys`. */
export function sanitizeJson<T>(value: T, rawKeys: ReadonlySet<string>): T {
  if (typeof value === 'string') return sanitizeText(value) as T;
  if (Array.isArray(value)) return value.map((item) => sanitizeJson(item, rawKeys)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, rawKeys.has(key) ? item : sanitizeJson(item, rawKeys)]),
    ) as T;
  }
  return value;
}
