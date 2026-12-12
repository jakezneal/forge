import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { ToolUpdateOptions } from '../src/tools';
import { askGroups, askTools } from '../src/tools/shield/ask';
import {
    loadShieldCatalogue,
    runShield,
    shieldVersion,
    spawnShield,
} from '../src/tools/shield/run';
import { shieldTool } from '../src/tools/shield/tool';
import { cleanupProjects, createProject } from './helpers/project';
import { fakeGroups, fakeShield } from './helpers/shield';
import {
    addMemory,
    fakeMemory,
    fakeUpdater,
    installed,
} from './helpers/shield-update';

vi.mock('../src/tools/shield/ask', () => ({
    askGroups: vi.fn(),
    askTools: vi.fn(),
}));

vi.mock('../src/tools/shield/run', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../src/tools/shield/run')>()),
    runShield: vi.fn(),
    loadShieldCatalogue: vi.fn(),
    shieldVersion: vi.fn(),
    spawnShield: vi.fn(),
}));

afterEach(() => {
    cleanupProjects();
    vi.resetAllMocks();
});

/** An error like the ones cli-kit's prompts throw. */
const promptError = (name: string): Error => {
    const error = new Error(name);

    error.name = name;

    return error;
};

const FORBIDDEN = ['--force', '--update', '--uninstall', '--add-roles'];

const setUp = () => {
    const cwd = createProject({ manifest: false, lockfile: false });
    const shield = fakeShield();

    mkdirSync(join(cwd, '.claude'));
    vi.mocked(runShield).mockImplementation(shield.run);
    vi.mocked(loadShieldCatalogue).mockResolvedValue(fakeGroups);
    vi.mocked(shieldVersion).mockReturnValue('0.27.0');
    vi.mocked(askGroups).mockResolvedValue(['design', 'engineering']);
    vi.mocked(askTools).mockResolvedValue(['claude']);

    return { cwd, shield };
};

describe('shieldTool (AC3, AC4, AC10)', () => {
    test('with --yes, asks nothing and uses the defaults', async () => {
        const { cwd, shield } = setUp();

        const messages = await shieldTool.run({ cwd, force: false });

        expect(askGroups).not.toHaveBeenCalled();
        expect(askTools).not.toHaveBeenCalled();
        expect(loadShieldCatalogue).not.toHaveBeenCalled();
        expect(shield.calls.map(({ args }) => args[3])).toEqual([
            'engineering',
            'engineering',
        ]);
        expect(messages[0]).toEqual({
            level: 'success',
            text: 'Set up shield 0.27.0 (33 changes)',
        });
    });

    test('interactively, asks both questions and confirms the described plan', async () => {
        const { cwd, shield } = setUp();
        const confirm = vi.fn(async () => true);

        await shieldTool.run({ cwd, force: false, confirm });

        expect(askGroups).toHaveBeenCalledWith(fakeGroups);
        expect(askTools).toHaveBeenCalledWith(['claude']);
        expect(confirm).toHaveBeenCalledWith({
            lines: expect.arrayContaining([
                'Install shield 0.27.0 for Claude Code with the Engineering, Design roles',
            ]),
            destructive: false,
        });
        expect(shield.calls.map(({ args }) => args[3])).toEqual([
            'engineering,design',
            'engineering,design',
        ]);
    });

    test('declining reports Left shield unchanged', async () => {
        const { cwd, shield } = setUp();

        await expect(
            shieldTool.run({ cwd, force: false, confirm: async () => false }),
        ).resolves.toEqual([{ level: 'info', text: 'Left shield unchanged' }]);
        expect(shield.calls).toHaveLength(1);
    });

    test('--force has no effect on what shield is given', async () => {
        const { cwd, shield } = setUp();

        await shieldTool.run({ cwd, force: true });
        await shieldTool.run({ cwd, force: true, confirm: async () => true });

        expect(shield.calls).toHaveLength(4);

        for (const { args } of shield.calls) {
            for (const flag of FORBIDDEN) {
                expect(args).not.toContain(flag);
            }
        }
    });
});

describe('shieldTool.run never touches memory (update AC20)', () => {
    test('forge add shield never starts the memory script', async () => {
        const { cwd, shield } = setUp();

        addMemory(cwd);
        await shieldTool.run({ cwd, force: false });
        await shieldTool.run({ cwd, force: false, confirm: async () => true });

        expect(spawnShield).not.toHaveBeenCalled();

        for (const { args } of shield.calls) {
            expect(args).not.toContain('migrate');
        }
    });
});

describe('shieldTool.update (update AC1, AC11, AC25, AC27)', () => {
    const update = shieldTool.update;

    const setUpUpdate = (memory = true) => {
        const cwd = installed({ memory });
        const updater = fakeUpdater();
        const migrate = fakeMemory();

        vi.mocked(runShield).mockImplementation(updater.run);
        vi.mocked(shieldVersion).mockReturnValue('0.31.1');
        vi.mocked(spawnShield).mockImplementation(
            async (bin, args, at, env) => {
                // Forge raises the memory script's output cap (R1).
                expect(env).toEqual({ SHIELD_MEMORY_MAX_BYTES: '1000000' });
                expect(bin).toMatch(
                    /[/\\]\.agents[/\\]scripts[/\\]shield-memory\.mjs$/,
                );
                expect(bin).not.toBe(
                    join(cwd, '.agents/scripts/shield-memory.mjs'),
                );

                return migrate.run(args, at);
            },
        );

        return { cwd, updater, migrate };
    };

    test('with --yes, updates without asking and never moves memory', async () => {
        const { cwd, updater, migrate } = setUpUpdate();
        const log = readFileSync(join(cwd, '.memory/decisions.md'));

        const messages = await update?.run({ cwd });

        expect(updater.calls).toHaveLength(2);
        expect(migrate.calls.map(({ args }) => args)).toEqual([['migrate']]);
        expect(messages).toEqual([
            {
                level: 'success',
                text: 'Updated shield 0.28.0 to 0.31.1 (6 changes)',
            },
            {
                level: 'warn',
                text: 'Kept 1 file you edited. Merge each <file>.shield-new into its file, then delete the copy: .agents/handoffs.md',
            },
            {
                level: 'info',
                text: "shield's older memory logs have 2 entries to move into .memory/records/. Forge moves them only after you confirm: rerun forge update shield without --yes.",
            },
            {
                level: 'info',
                text: 'Next: review and commit the changes, then start a new session in your agent tool.',
            },
        ]);
        expect(readFileSync(join(cwd, '.memory/decisions.md'))).toEqual(log);
    });

    test('interactively, confirms the update, then asks about memory with its own title and question', async () => {
        const { cwd, migrate } = setUpUpdate();
        const confirm = vi.fn(async () => true);

        await update?.run({ cwd, confirm });

        expect(confirm).toHaveBeenCalledTimes(2);
        expect(confirm).toHaveBeenNthCalledWith(1, {
            lines: expect.arrayContaining([
                'Update shield 0.28.0 to 0.31.1 for Claude Code, keeping its roles (architect, developer, reviewer, tester)',
            ]) as string[],
            destructive: false,
        });
        expect(confirm).toHaveBeenNthCalledWith(2, {
            title: 'shield memory',
            question: "Move shield's older memory logs into records?",
            lines: expect.arrayContaining([
                '.memory/decisions.md: move 2 entries into .memory/records/, then delete the log',
            ]) as string[],
            destructive: true,
        });
        expect(migrate.calls.map(({ args }) => args)).toEqual([
            ['migrate'],
            ['migrate', '--write'],
        ]);
    });

    test('declining the update asks nothing else', async () => {
        const { cwd, updater, migrate } = setUpUpdate();
        const confirm = vi.fn(async () => false);

        await expect(update?.run({ cwd, confirm })).resolves.toEqual([
            { level: 'info', text: 'Left shield unchanged' },
        ]);
        expect(confirm).toHaveBeenCalledOnce();
        expect(updater.calls).toHaveLength(1);
        expect(migrate.calls).toEqual([]);
    });

    test('cancelling the memory question counts as No, and the update is still reported (R2)', async () => {
        const { cwd, migrate } = setUpUpdate();
        const before = readFileSync(join(cwd, '.memory/decisions.md'));
        const confirm = vi
            .fn<NonNullable<ToolUpdateOptions['confirm']>>()
            .mockResolvedValueOnce(true)
            .mockRejectedValueOnce(promptError('PROMPT_CANCELLED'));

        await expect(update?.run({ cwd, confirm })).resolves.toEqual([
            {
                level: 'success',
                text: 'Updated shield 0.28.0 to 0.31.1 (6 changes)',
            },
            {
                level: 'warn',
                text: 'Kept 1 file you edited. Merge each <file>.shield-new into its file, then delete the copy: .agents/handoffs.md',
            },
            {
                level: 'info',
                text: "Left shield's older memory logs as they are. To move them later, rerun forge update shield.",
            },
            {
                level: 'info',
                text: 'Next: review and commit the changes, then start a new session in your agent tool.',
            },
        ]);
        expect(confirm).toHaveBeenCalledTimes(2);
        expect(migrate.calls.map(({ args }) => args)).toEqual([['migrate']]);
        expect(readFileSync(join(cwd, '.memory/decisions.md'))).toEqual(before);
    });

    test('other errors from the memory question are passed on', async () => {
        const { cwd, migrate } = setUpUpdate();
        const confirm = vi
            .fn<NonNullable<ToolUpdateOptions['confirm']>>()
            .mockResolvedValueOnce(true)
            .mockRejectedValueOnce(promptError('PROMPT_NEEDS_TERMINAL'));

        await expect(update?.run({ cwd, confirm })).rejects.toMatchObject({
            name: 'PROMPT_NEEDS_TERMINAL',
        });
        expect(migrate.calls.map(({ args }) => args)).toEqual([['migrate']]);
    });

    test('a project without older logs asks once', async () => {
        const { cwd, migrate } = setUpUpdate(false);
        const confirm = vi.fn(async () => true);

        await update?.run({ cwd, confirm });

        expect(confirm).toHaveBeenCalledOnce();
        expect(migrate.calls).toEqual([]);
    });
});
