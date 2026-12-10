import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { askGroups, askTools } from '../src/tools/shield/ask';
import {
    loadShieldCatalogue,
    runShield,
    shieldVersion,
} from '../src/tools/shield/run';
import { shieldTool } from '../src/tools/shield/tool';
import { cleanupProjects, createProject } from './helpers/project';
import { fakeGroups, fakeShield } from './helpers/shield';

vi.mock('../src/tools/shield/ask', () => ({
    askGroups: vi.fn(),
    askTools: vi.fn(),
}));

vi.mock('../src/tools/shield/run', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../src/tools/shield/run')>()),
    runShield: vi.fn(),
    loadShieldCatalogue: vi.fn(),
    shieldVersion: vi.fn(),
}));

afterEach(() => {
    cleanupProjects();
    vi.resetAllMocks();
});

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
