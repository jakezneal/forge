import { log } from '@clack/prompts';
import {
    confirm,
    PROMPT_CANCELLED,
    PROMPT_NEEDS_TERMINAL,
    promptScope,
} from '@jakezneal/cli-kit';
import { defineCommand } from 'citty';
import { readManifest } from '../project/package-json';
import { toolNames, tools, type Tool, type ToolMessage } from '../tools';
import { pickTools } from './pick';

const WITHOUT_TERMINAL =
    'Forge needs a terminal to confirm changes. Pass --yes to apply them without asking.';

const NAME_TOOLS =
    'Name the tools to set up with --yes, for example: forge add prettier oxlint --yes';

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

/**
 * Runs each tool in turn, asking its own questions and confirming its plan.
 * A prompt error is passed on (to `promptScope`); any other error stops the
 * run with exit 1. Returns false when a tool failed.
 */
const runInteractive = async (
    selected: Tool[],
    cwd: string,
    force: boolean,
): Promise<boolean> => {
    for (const tool of selected) {
        try {
            report(
                await tool.run({
                    cwd,
                    force,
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

            return false;
        }
    }

    return true;
};

/**
 * `forge add` (or bare `forge`) without tool names: checks package.json,
 * then asks which tools to set up and runs those. `--yes` needs tool names.
 */
const pickAndRun = async (cwd: string, yes: boolean, force: boolean) => {
    if (yes) {
        fail(NAME_TOOLS);

        return;
    }

    try {
        readManifest(cwd);
    } catch (error) {
        fail(error);

        return;
    }

    await promptScope(async ({ intro, outro }) => {
        intro('Forge');

        const selected = await pickTools(
            cwd,
            toolNames.map((name) => tools[name] as Tool),
        );

        if (selected.length === 0) {
            outro('No tools chosen');

            return;
        }

        if (await runInteractive(selected, cwd, force)) {
            outro('Done');
        }
    });
};

export const add = defineCommand({
    meta: {
        name: 'add',
        description: 'Set up tools and their configs in the current project',
    },
    args: {
        tools: {
            type: 'positional',
            description: `Tools to set up: ${toolNames.join(', ')}. Leave out to pick from a list`,
            required: false,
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
        const cwd = process.cwd();

        if (args._.length === 0) {
            await pickAndRun(cwd, args.yes, args.force);

            return;
        }

        const selected = requestedTools(args._.map(String));

        if (!selected) {
            return;
        }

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

            if (await runInteractive(selected, cwd, args.force)) {
                outro('Done');
            }
        });
    },
});
