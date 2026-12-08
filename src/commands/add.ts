import { log } from '@clack/prompts';
import {
    confirm,
    PROMPT_CANCELLED,
    PROMPT_NEEDS_TERMINAL,
    promptScope,
} from '@jakezneal/cli-kit';
import { defineCommand } from 'citty';
import { toolNames, tools, type Tool, type ToolMessage } from '../tools';

const WITHOUT_TERMINAL =
    'Forge needs a terminal to confirm changes. Pass --yes to apply them without asking.';

/** Tools Forge no longer sets up, and what to say instead. */
const REPLACED: Record<string, string> = {
    eslint: 'Forge sets up oxlint instead of ESLint now.',
};

const report = (messages: ToolMessage[]): void => {
    for (const { level, text } of messages) {
        log[level](text);
    }
};

const isPromptError = (error: unknown): boolean =>
    error instanceof Error &&
    (error.name === PROMPT_CANCELLED || error.name === PROMPT_NEEDS_TERMINAL);

const fail = (error: unknown): void => {
    process.exitCode = 1;
    log.error(error instanceof Error ? error.message : String(error));
};

/**
 * Validates the requested tools and returns each once, in the registry's
 * order (whatever order they were given in), so Primer runs after the
 * tools whose scripts it describes.
 */
const requestedTools = (names: string[]): Tool[] | undefined => {
    const unique = [...new Set(names)];
    const unknown = unique.find((name) => !Object.hasOwn(tools, name));

    if (unknown !== undefined) {
        const replaced = Object.hasOwn(REPLACED, unknown)
            ? ` ${REPLACED[unknown]}`
            : '';

        fail(
            `Unknown tool "${unknown}". Available: ${toolNames.join(', ')}.${replaced}`,
        );

        return undefined;
    }

    return toolNames
        .filter((name) => unique.includes(name))
        .map((name) => tools[name] as Tool);
};

export const add = defineCommand({
    meta: {
        name: 'add',
        description: 'Set up tools and their configs in the current project',
    },
    args: {
        tools: {
            type: 'positional',
            description: `Tools to set up: ${toolNames.join(', ')}`,
            required: true,
        },
        yes: {
            type: 'boolean',
            alias: 'y',
            description: 'Apply the changes without asking',
            default: false,
        },
        force: {
            type: 'boolean',
            alias: 'f',
            description:
                'With --yes, allow deleting an old config after moving its options',
            default: false,
        },
    },
    async run({ args }) {
        const selected = requestedTools(args._.map(String));

        if (!selected) {
            return;
        }

        const cwd = process.cwd();

        if (args.yes) {
            for (const tool of selected) {
                try {
                    report(await tool.run({ cwd, force: args.force }));
                } catch (error) {
                    fail(error);

                    return;
                }
            }

            return;
        }

        await promptScope(async ({ intro, outro }) => {
            intro('Forge');

            for (const tool of selected) {
                try {
                    report(
                        await tool.run({
                            cwd,
                            force: args.force,
                            confirm: async ({ lines, destructive }) => {
                                log.step(tool.label);
                                log.message(lines.join('\n'));

                                return confirm({
                                    message: `Set up ${tool.label}?`,
                                    initialValue: !destructive,
                                    withoutTerminal: WITHOUT_TERMINAL,
                                });
                            },
                        }),
                    );
                } catch (error) {
                    if (isPromptError(error)) {
                        throw error;
                    }

                    fail(error);

                    return;
                }
            }

            outro('Done');
        });
    },
});
