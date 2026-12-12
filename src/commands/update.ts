import { log } from '@clack/prompts';
import { confirm, promptScope } from '@jakezneal/cli-kit';
import { defineCommand } from 'citty';
import { toolNames, tools, updatableToolNames, type Tool } from '../tools';
import { fail, isPromptError, report, WITHOUT_TERMINAL } from './shared';

/** A tool `forge update` can update, with its updater. */
type Updatable = Tool & { update: NonNullable<Tool['update']> };

/** `a`, `a and b`, or `a, b and c`. */
const listNames = (names: string[]): string =>
    names.length === 1
        ? (names[0] ?? '')
        : `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`;

const updatable = (name: string): Updatable => tools[name] as Updatable;

/**
 * Validates the requested tools and returns each once, in the registry's
 * order. Reports (exit 1) the first unknown name, or else the first tool
 * Forge can't update, and returns undefined; nothing runs then.
 */
const requestedTools = (names: string[]): Updatable[] | undefined => {
    const unique = [...new Set(names)];
    const unknown = unique.find((name) => !Object.hasOwn(tools, name));

    if (unknown !== undefined) {
        fail(`Unknown tool "${unknown}". Available: ${toolNames.join(', ')}.`);

        return undefined;
    }

    const fixed = unique.find((name) => !updatableToolNames.includes(name));

    if (fixed !== undefined) {
        fail(
            `Forge can't update ${fixed} yet. Tools Forge can update: ${updatableToolNames.join(', ')}.`,
        );

        return undefined;
    }

    return updatableToolNames
        .filter((name) => unique.includes(name))
        .map(updatable);
};

/** Whether the tool is set up in `cwd`. A check that throws counts as set up. */
const isInstalled = async (tool: Updatable, cwd: string): Promise<boolean> => {
    try {
        return await tool.update.isInstalled(cwd);
    } catch {
        return true;
    }
};

/**
 * Every tool Forge can update that is set up in `cwd`, in registry order.
 * Reports `Nothing to update` when there is none.
 */
const installedTools = async (cwd: string): Promise<Updatable[]> => {
    const all = updatableToolNames.map(updatable);
    const set = await Promise.all(all.map((tool) => isInstalled(tool, cwd)));
    const found = all.filter((_, index) => set[index]);

    if (found.length === 0) {
        const none =
            all.length === 1
                ? "it isn't"
                : all.length === 2
                  ? 'neither is'
                  : 'none of them is';

        log.info(
            `Nothing to update: Forge can update ${listNames(updatableToolNames)}, and ${none} set up here.`,
        );
    }

    return found;
};

/**
 * Updates each tool in turn, confirming each plan it shows. A prompt error
 * is passed on (to `promptScope`); any other error stops the run with exit
 * 1. Returns false when a tool failed.
 */
const runInteractive = async (
    selected: Updatable[],
    cwd: string,
): Promise<boolean> => {
    for (const tool of selected) {
        try {
            report(
                await tool.update.run({
                    cwd,
                    confirm: async ({
                        title,
                        question,
                        lines,
                        destructive,
                    }) => {
                        log.step(title ?? tool.label);
                        log.message(lines.join('\n'));

                        return confirm({
                            message: question ?? `Update ${tool.label}?`,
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

export const update = defineCommand({
    meta: {
        name: 'update',
        description:
            'Update tools Forge set up earlier to the versions this Forge includes',
    },
    args: {
        tools: {
            type: 'positional',
            description: `Tools to update: ${updatableToolNames.join(', ')}. Leave out to update every one set up here`,
            required: false,
        },
        yes: {
            type: 'boolean',
            alias: 'y',
            description: 'Apply the updates without asking',
            default: false,
        },
    },
    async run({ args }) {
        const cwd = process.cwd();
        const selected =
            args._.length === 0
                ? await installedTools(cwd)
                : requestedTools(args._.map(String));

        if (!selected || selected.length === 0) {
            return;
        }

        if (args.yes) {
            for (const tool of selected) {
                try {
                    report(await tool.update.run({ cwd }));
                } catch (error) {
                    fail(error);

                    return;
                }
            }

            return;
        }

        await promptScope(async ({ intro, outro }) => {
            intro('Forge');

            if (await runInteractive(selected, cwd)) {
                outro('Done');
            }
        });
    },
});
