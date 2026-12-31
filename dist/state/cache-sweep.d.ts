/**
 * Opportunistic cleanup: cache files accumulate one hashed file per
 * session/cwd forever. At most once per hour, delete files untouched for
 * more than a week. Cheap and entirely best-effort.
 *
 * It also keeps the folder private to the user: the caches hold pieces of
 * commands and task titles taken from transcripts, which are private too.
 */
export declare function sweepStaleCaches(): void;
//# sourceMappingURL=cache-sweep.d.ts.map