import { eslintTool } from './eslint/tool';
import { prettierTool } from './prettier/tool';
import type { Tool } from './types';

/**
 * Every tool `forge add` can set up, by name, in the order they run.
 * Prettier comes before ESLint, so ESLint can turn off the rules that clash
 * with it.
 */
export const tools: Record<string, Tool> = {
    prettier: prettierTool,
    eslint: eslintTool,
};

export const toolNames = Object.keys(tools);

export type {
    Tool,
    ToolMessage,
    ToolPlanSummary,
    ToolRunOptions,
} from './types';
