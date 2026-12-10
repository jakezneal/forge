import { multiselect } from '@jakezneal/cli-kit';
import {
    AGENT_TOOL_LABELS,
    AGENT_TOOLS,
    DEFAULT_GROUPS,
    type AgentTool,
} from './package';
import type { ShieldGroup } from './run';

// Both questions use the same words, so a missing terminal reads the same
// whichever comes first.
const WITHOUT_TERMINAL =
    'Forge needs a terminal to ask which shield roles to install. Pass --yes to install the engineering roles.';

/**
 * Asks which of shield's role groups to install, with engineering ticked.
 * Returns the ticked ids. Throws `PROMPT_CANCELLED` or
 * `PROMPT_NEEDS_TERMINAL` before any change.
 */
export const askGroups = (groups: ShieldGroup[]): Promise<string[]> =>
    multiselect({
        message: 'Which shield roles should Forge install?',
        options: groups.map(({ id, roles }) => ({
            value: id,
            label: id,
            hint: roles.join(', '),
        })),
        initialValues: DEFAULT_GROUPS.map(({ id }) => id).filter((id) =>
            groups.some((group) => group.id === id),
        ),
        required: true,
        withoutTerminal: WITHOUT_TERMINAL,
    });

/**
 * Asks which agent tools shield should set up, with the detected ones
 * ticked. Returns the ticked ids. Throws `PROMPT_CANCELLED` or
 * `PROMPT_NEEDS_TERMINAL` before any change.
 */
export const askTools = (detected: AgentTool[]): Promise<AgentTool[]> =>
    multiselect({
        message: 'Which agent tools should shield set up?',
        options: AGENT_TOOLS.map((tool) => ({
            value: tool,
            label: tool,
            hint: AGENT_TOOL_LABELS[tool],
        })),
        initialValues: [...detected],
        required: true,
        withoutTerminal: WITHOUT_TERMINAL,
    });
