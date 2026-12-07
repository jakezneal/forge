import { prettierTool } from './prettier/tool';
import type { Tool } from './types';

/** Every tool `forge add` can set up, by name. */
export const tools: Record<string, Tool> = {
    prettier: prettierTool,
};

export const toolNames = Object.keys(tools);

export type {
    Tool,
    ToolMessage,
    ToolPlanSummary,
    ToolRunOptions,
} from './types';
