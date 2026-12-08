import { eslintTool } from './eslint/tool';
import { holaTool } from './hola/tool';
import { prettierTool } from './prettier/tool';
import { primerTool } from './primer/tool';
import type { Tool } from './types';

/**
 * Every tool `forge add` can set up, by name, in the order they run.
 * Prettier comes before ESLint, so ESLint can turn off the rules that clash
 * with it. Hola doesn't depend on either. Primer runs last, so its detection
 * sees the scripts the others add (such as ESLint's `lint`).
 */
export const tools: Record<string, Tool> = {
    prettier: prettierTool,
    eslint: eslintTool,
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
