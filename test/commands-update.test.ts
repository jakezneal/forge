import { log } from '@clack/prompts';
import { confirm, promptScope } from '@jakezneal/cli-kit';
import { runCommand } from 'citty';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { add } from '../src/commands/add';
import { update } from '../src/commands/update';
import type { Tool, ToolPlanSummary } from '../src/tools/types';

// The update command with stand-in tools and prompts, so these tests check
// only how it picks, asks and reports.

const fakes = vi.hoisted(() => {
    const updatable = (name: string) => ({
        name,
        label: name.toUpperCase(),
        description: `${name} description`,
        status: async () => ({ ticked: true }),
        run: async () => [],
        update: { isInstalled: () => true, run: async () => [] },
    });
    const plain = (name: string) => ({
        name,
        label: name.toUpperCase(),
        description: `${name} description`,
        status: async () => ({ ticked: true }),
        run: async () => [],
    });

    return {
        tools: {
            prettier: plain('prettier'),
            shield: updatable('shield'),
            later: updatable('later'),
        } as Record<string, unknown>,
    };
});

vi.mock('../src/tools', () => ({
    tools: fakes.tools,
    toolNames: Object.keys(fakes.tools),
    updatableToolNames: ['shield', 'later'],
}));

vi.mock('@jakezneal/cli-kit', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@jakezneal/cli-kit')>()),
    confirm: vi.fn(),
    multiselect: vi.fn(),
    promptScope: vi.fn(),
}));

vi.mock('@clack/prompts', () => ({
    log: {
        success: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        step: vi.fn(),
        message: vi.fn(),
    },
}));

const tool = (name: string) => fakes.tools[name] as Tool;

const updater = (name: string) => {
    const found = tool(name).update;

    if (!found) {
        throw new Error(`${name} can't be updated`);
    }

    return found;
};

const WITHOUT_TERMINAL =
    'Forge needs a terminal to confirm changes. Pass --yes to apply them without asking.';

beforeEach(() => {
    process.exitCode = undefined;
    vi.mocked(promptScope).mockImplementation(async (run) => {
        await run({ intro: vi.fn(), outro: vi.fn() as never });

        return true;
    });

    for (const name of ['shield', 'later']) {
        const found = updater(name);

        found.isInstalled = vi.fn(() => true);
        found.run = vi.fn(async () => [
            { level: 'success' as const, text: `${name} updated` },
        ]);
    }

    tool('prettier').run = vi.fn(async () => []);
});

afterEach(() => {
    vi.clearAllMocks();
    process.exitCode = undefined;
});

const forge = (rawArgs: string[]) => runCommand(update, { rawArgs });

describe('tool names (AC2)', () => {
    test('an unknown name exits 1 and runs nothing', async () => {
        await forge(['shield', 'nope', '--yes']);

        expect(process.exitCode).toBe(1);
        expect(log.error).toHaveBeenCalledWith(
            'Unknown tool "nope". Available: prettier, shield, later.',
        );
        expect(updater('shield').run).not.toHaveBeenCalled();
    });

    test('a tool Forge cannot update exits 1 and runs nothing', async () => {
        await forge(['shield', 'prettier', '--yes']);

        expect(process.exitCode).toBe(1);
        expect(log.error).toHaveBeenCalledWith(
            "Forge can't update prettier yet. Tools Forge can update: shield, later.",
        );
        expect(updater('shield').run).not.toHaveBeenCalled();
        expect(tool('prettier').run).not.toHaveBeenCalled();
    });

    test('runs named tools once each, in registry order', async () => {
        await forge(['later', 'shield', 'later', '--yes']);

        expect(updater('shield').run).toHaveBeenCalledWith({
            cwd: process.cwd(),
        });
        expect(
            vi.mocked(updater('shield').run).mock.invocationCallOrder[0],
        ).toBeLessThan(
            vi.mocked(updater('later').run).mock.invocationCallOrder[0] ?? 0,
        );
        expect(updater('later').run).toHaveBeenCalledOnce();
        expect(updater('shield').isInstalled).not.toHaveBeenCalled();
        expect(log.success).toHaveBeenCalledWith('shield updated');
        expect(process.exitCode).toBeUndefined();
    });
});

describe('no names (AC3)', () => {
    test('updates every tool that is set up, in registry order', async () => {
        vi.mocked(updater('later').isInstalled).mockReturnValue(false);

        await forge(['--yes']);

        expect(updater('shield').run).toHaveBeenCalledOnce();
        expect(updater('later').run).not.toHaveBeenCalled();
    });

    test('a check that throws counts as set up', async () => {
        vi.mocked(updater('shield').isInstalled).mockImplementation(() => {
            throw new Error('nope');
        });
        vi.mocked(updater('later').isInstalled).mockReturnValue(false);

        await forge(['--yes']);

        expect(updater('shield').run).toHaveBeenCalledOnce();
    });

    test('says there is nothing to update and exits 0, without asking', async () => {
        vi.mocked(updater('shield').isInstalled).mockReturnValue(false);
        vi.mocked(updater('later').isInstalled).mockResolvedValue(false);

        await forge([]);

        expect(log.info).toHaveBeenCalledWith(
            'Nothing to update: Forge can update shield and later, and neither is set up here.',
        );
        expect(promptScope).not.toHaveBeenCalled();
        expect(process.exitCode).toBeUndefined();
    });
});

describe('with --yes', () => {
    test('a failing tool exits 1 and stops the run', async () => {
        vi.mocked(updater('shield').run).mockRejectedValue(
            new Error('shield failed'),
        );

        await forge(['shield', 'later', '--yes']);

        expect(process.exitCode).toBe(1);
        expect(log.error).toHaveBeenCalledWith('shield failed');
        expect(updater('later').run).not.toHaveBeenCalled();
        expect(promptScope).not.toHaveBeenCalled();
    });
});

describe('interactively (AC1, AC11)', () => {
    test("asks with the tool's label, or the plan's own title and question", async () => {
        vi.mocked(confirm).mockResolvedValue(true);
        vi.mocked(updater('shield').run).mockImplementation(
            async ({ confirm: ask }) => {
                await ask?.({ lines: ['one', 'two'], destructive: false });
                await ask?.({
                    title: 'shield memory',
                    question: 'Move them?',
                    lines: ['three'],
                    destructive: true,
                });

                return [];
            },
        );

        await forge(['shield']);

        expect(promptScope).toHaveBeenCalledOnce();
        expect(log.step).toHaveBeenNthCalledWith(1, 'SHIELD');
        expect(log.message).toHaveBeenNthCalledWith(1, 'one\ntwo');
        expect(confirm).toHaveBeenNthCalledWith(1, {
            message: 'Update SHIELD?',
            initialValue: true,
            withoutTerminal: WITHOUT_TERMINAL,
        });
        expect(log.step).toHaveBeenNthCalledWith(2, 'shield memory');
        expect(log.message).toHaveBeenNthCalledWith(2, 'three');
        expect(confirm).toHaveBeenNthCalledWith(2, {
            message: 'Move them?',
            initialValue: false,
            withoutTerminal: WITHOUT_TERMINAL,
        });
    });

    test('a prompt error is passed to promptScope', async () => {
        const error = new Error(WITHOUT_TERMINAL);

        error.name = 'PROMPT_NEEDS_TERMINAL';
        vi.mocked(updater('shield').run).mockRejectedValue(error);

        let caught: unknown;

        vi.mocked(promptScope).mockImplementation(async (run) => {
            try {
                await run({ intro: vi.fn(), outro: vi.fn() as never });
            } catch (thrown) {
                caught = thrown;
            }

            return false;
        });

        await forge(['shield']);

        expect(caught).toBe(error);
        expect(updater('later').run).not.toHaveBeenCalled();
    });

    test('any other error exits 1 and stops the run', async () => {
        vi.mocked(updater('shield').run).mockRejectedValue(new Error('broken'));

        await forge(['shield', 'later']);

        expect(process.exitCode).toBe(1);
        expect(log.error).toHaveBeenCalledWith('broken');
        expect(updater('later').run).not.toHaveBeenCalled();
    });
});

describe('forge add ignores a title and question (update AC1)', () => {
    test("asks Set up <label>? under the tool's label", async () => {
        vi.mocked(confirm).mockResolvedValue(true);
        vi.mocked(tool('prettier').run).mockImplementation(
            async ({ confirm: ask }) => {
                await ask?.({
                    title: 'other title',
                    question: 'Other question?',
                    lines: ['one'],
                    destructive: false,
                } satisfies ToolPlanSummary);

                return [];
            },
        );

        await runCommand(add, { rawArgs: ['prettier'] });

        expect(log.step).toHaveBeenCalledWith('PRETTIER');
        expect(confirm).toHaveBeenCalledWith({
            message: 'Set up PRETTIER?',
            initialValue: true,
            withoutTerminal: WITHOUT_TERMINAL,
        });
    });
});
