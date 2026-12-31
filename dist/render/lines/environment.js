import { label } from "../colors.js";
import { formatMcpFailures } from "../format.js";
export function renderEnvironmentLine(ctx) {
    const display = ctx.config?.display;
    const totalCounts = ctx.claudeMdCount + ctx.rulesCount + ctx.mcpCount + ctx.hooksCount;
    const threshold = display?.environmentThreshold ?? 0;
    const showCounts = display?.showConfigCounts !== false;
    const showOutputStyle = display?.showOutputStyle === true;
    const colors = ctx.config?.colors;
    const parts = [];
    let mcpCountShown = false;
    if (showCounts && totalCounts >= threshold && totalCounts > 0) {
        if (ctx.claudeMdCount > 0) {
            parts.push(label(`${ctx.claudeMdCount} CLAUDE.md`, colors));
        }
        if (ctx.rulesCount > 0) {
            parts.push(label(`${ctx.rulesCount} rules`, colors));
        }
        if (ctx.mcpCount > 0) {
            const failures = formatMcpFailures(ctx, false);
            parts.push(label(`${ctx.mcpCount} MCPs`, colors) + (failures ? ` ${failures}` : ""));
            mcpCountShown = true;
        }
        if (ctx.hooksCount > 0) {
            parts.push(label(`${ctx.hooksCount} hooks`, colors));
        }
    }
    if (showOutputStyle && ctx.outputStyle) {
        parts.push(label(`style: ${ctx.outputStyle}`, colors));
    }
    // A server that is down is worth a line even with the counts hidden.
    if (!mcpCountShown) {
        const failures = formatMcpFailures(ctx, true);
        if (failures)
            parts.push(failures);
    }
    if (parts.length === 0) {
        return null;
    }
    return parts.join(label(" │ ", colors));
}
//# sourceMappingURL=environment.js.map