import { holaTool } from './hola/tool';
import { oxlintTool } from './oxlint/tool';
import { prettierTool } from './prettier/tool';
import { primerTool } from './primer/tool';
import type { Tool } from './types';

/**
 * Every tool `forge add` can set up, by name, in the order they run.
 * oxlint and Hola don't depend on Prettier or each other. Primer runs last,
 * so its detection sees the scripts the others add (such as oxlint's `lint`).
 */
export const tools: Record<string, Tool> = {
    prettier: prettierTool,
    oxlint: oxlintTool,
    hola: holaTool,
    primer: primerTool,
};

export const toolNames = Object.keys(tools);

export type {
    Tool,
    ToolMessage,
    ToolPlanSummary,
    ToolRunOptions,
} from './types';
