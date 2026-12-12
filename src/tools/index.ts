import { holaTool } from './hola/tool';
import { oxlintTool } from './oxlint/tool';
import { prettierTool } from './prettier/tool';
import { primerTool } from './primer/tool';
import { shieldTool } from './shield/tool';
import type { Tool } from './types';

/**
 * Every tool `forge add` can set up, by name, in the order they run.
 * oxlint and Hola don't depend on Prettier or each other. Primer runs after
 * them, so its detection sees the scripts the others add (such as oxlint's
 * `lint`). shield runs last, after Primer, so Primer creates `AGENTS.md` and
 * `CLAUDE.md` first and shield only adds its marked section to them.
 */
export const tools: Record<string, Tool> = {
    prettier: prettierTool,
    oxlint: oxlintTool,
    hola: holaTool,
    primer: primerTool,
    shield: shieldTool,
};

export const toolNames = Object.keys(tools);

/** The tools `forge update` can update, in registry order. */
export const updatableToolNames = toolNames.filter(
    (name) => tools[name]?.update !== undefined,
);

export type {
    Tool,
    ToolMessage,
    ToolPlanSummary,
    ToolRunOptions,
    ToolUpdateOptions,
    ToolUpdater,
} from './types';
