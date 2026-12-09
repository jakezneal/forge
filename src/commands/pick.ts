import { multiselect } from '@jakezneal/cli-kit';
import type { Tool, ToolStatus } from '../tools/types';

export const PICK_WITHOUT_TERMINAL =
    'Forge needs a terminal to pick tools. Name the tools and pass --yes instead, for example: forge add prettier oxlint --yes';

/** The tool's status, or ticked when its check fails. */
const statusOf = async (tool: Tool, cwd: string): Promise<ToolStatus> => {
    try {
        return await tool.status(cwd);
    } catch {
        return { ticked: true };
    }
};

/**
 * Asks which of the `available` tools to set up, with each tool's status
 * deciding whether it starts ticked. An empty answer is allowed. Returns the
 * chosen tools in the order given, so they run in registry order. Throws
 * `PROMPT_CANCELLED` or `PROMPT_NEEDS_TERMINAL` before any change.
 */
export const pickTools = async (
    cwd: string,
    available: Tool[],
): Promise<Tool[]> => {
    // The checks only read, so they can run side by side.
    const rows = await Promise.all(
        available.map(async (tool) => ({
            tool,
            status: await statusOf(tool, cwd),
        })),
    );

    const answer = await multiselect({
        message: 'Which tools should Forge set up?',
        options: rows.map(({ tool: { name, description }, status }) => ({
            value: name,
            label: name,
            hint: status.note ? `${description}, ${status.note}` : description,
        })),
        initialValues: rows
            .filter(({ status }) => status.ticked)
            .map(({ tool }) => tool.name),
        required: false,
        withoutTerminal: PICK_WITHOUT_TERMINAL,
    });

    return available.filter(({ name }) => answer.includes(name));
};
