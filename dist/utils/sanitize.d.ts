/**
 * Text the HUD prints but did not write (session names, commands, file and
 * branch names, task titles) may carry terminal control sequences: printed raw
 * they could retitle the window, forge links or hide output. Every such string
 * goes through here where it enters the HUD, so renderers can trust it.
 */
export declare function sanitizeText(text: string): string;
/** Clean string, or undefined when the value is not a string at all. */
export declare function sanitizeOptional(value: unknown): string | undefined;
/** Copy of a parsed JSON value with every string cleaned, except under `rawKeys`. */
export declare function sanitizeJson<T>(value: T, rawKeys: ReadonlySet<string>): T;
//# sourceMappingURL=sanitize.d.ts.map