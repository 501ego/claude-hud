export type LineLayoutType = 'compact' | 'expanded';
export type AutocompactBufferMode = 'enabled' | 'disabled';
export type ContextValueMode = 'percent' | 'tokens' | 'remaining' | 'both';
/**
 * Controls how the model name is displayed in the HUD badge.
 *
 *   full:    Show the raw display name as-is (e.g. "Opus 4.6 (1M context)")
 *   compact: Strip redundant context-window suffix (e.g. "Opus 4.6")
 *   short:   Strip context suffix AND "Claude " prefix (e.g. "Opus 4.6")
 */
export type ModelFormatMode = 'full' | 'compact' | 'short';
export type HudElement = 'project' | 'context' | 'usage' | 'session' | 'memory' | 'environment' | 'tools' | 'agents' | 'todos';
export type HudColorName = 'dim' | 'red' | 'green' | 'yellow' | 'magenta' | 'cyan' | 'brightBlue' | 'brightMagenta';
/** A color value: named preset, 256-color index (0-255), or hex string (#rrggbb). */
export type HudColorValue = HudColorName | number | string;
export interface HudColorOverrides {
    context: HudColorValue;
    usage: HudColorValue;
    warning: HudColorValue;
    usageWarning: HudColorValue;
    critical: HudColorValue;
    model: HudColorValue;
    project: HudColorValue;
    git: HudColorValue;
    gitBranch: HudColorValue;
    label: HudColorValue;
    custom: HudColorValue;
    tools: HudColorValue;
    burnLow: HudColorValue;
    burnHigh: HudColorValue;
}
export declare const DEFAULT_ELEMENT_ORDER: HudElement[];
export interface PetConfig {
    enabled: boolean;
    style: 'cat' | 'claude';
    /** Which side of the HUD the pet column anchors to */
    position: 'left' | 'right';
    /** Hide the pet when the terminal is narrower than this many columns */
    minWidth: number;
    /**
     * Safety columns kept free at the terminal's right edge when right-anchored.
     * Claude Code indents the statusline and truncates overflow with an
     * ellipsis, so anchoring at the exact width gets the sprite cut off.
     */
    rightMargin: number;
    /**
     * Width of the strip the pet lives in. Anything beyond the 12-col sprite
     * is patrol room: in idle states the pet walks back and forth across it.
     */
    roamWidth: number;
    /** Append a diagnostic line with detected width / anchor / pet state */
    debug: boolean;
}
export interface HudConfig {
    lineLayout: LineLayoutType;
    showSeparators: boolean;
    pathLevels: 1 | 2 | 3;
    terminalWidth?: number;
    elementOrder: HudElement[];
    pet: PetConfig;
    gitStatus: {
        enabled: boolean;
        showDirty: boolean;
        showAheadBehind: boolean;
        showFileStats: boolean;
        pushWarningThreshold: number;
        pushCriticalThreshold: number;
        /** Show the branch as `main*` instead of `git:(main*)` */
        compact: boolean;
    };
    display: {
        showModel: boolean;
        showProject: boolean;
        showContextBar: boolean;
        contextValue: ContextValueMode;
        showConfigCounts: boolean;
        showCost: boolean;
        showDuration: boolean;
        showTokenBreakdown: boolean;
        showUsage: boolean;
        usageBarEnabled: boolean;
        showTools: boolean;
        showAgents: boolean;
        showTodos: boolean;
        showMemoryUsage: boolean;
        showSessionTokens: boolean;
        showOutputStyle: boolean;
        autocompactBuffer: AutocompactBufferMode;
        usageThreshold: number;
        sevenDayThreshold: number;
        environmentThreshold: number;
        modelFormat: ModelFormatMode;
        modelOverride: string;
        customLine: string;
        showBurnHeat: boolean;
        showCacheGlyph: boolean;
        showAutocompactMarker: boolean;
        showSparkline: boolean;
        showEffort: boolean;
        /** Session name from stdin `session_name` (/rename or AI title) on the Session line */
        showSessionName: boolean;
        /** Lines added/removed this session, from stdin `cost.total_lines_*` */
        showLinesChanged: boolean;
        /** Open PR / MR badge next to the git branch, from stdin `pr` */
        showPr: boolean;
        /** Context percent from which the bar is drawn; below it only the number shows */
        contextBarFrom: number;
        showCompactEta: boolean;
        showUsageForecast: boolean;
        /** Where each quota window ends up at its reset if usage keeps its average pace */
        showUsagePace: boolean;
        /** MCP servers Claude Code could not connect to, by name */
        showMcpFailures: boolean;
    };
    colors: HudColorOverrides;
}
export declare const DEFAULT_CONFIG: HudConfig;
export declare function getConfigPath(): string;
export declare function mergeConfig(userConfig: Partial<HudConfig>): HudConfig;
export declare function loadConfig(): Promise<HudConfig>;
//# sourceMappingURL=config.d.ts.map