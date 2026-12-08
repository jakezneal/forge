import * as fs from 'node:fs';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ForgeError } from '../src/errors';
import { addPrimer } from '../src/tools/primer';
import { renderPrimer } from '../src/tools/primer/render';
import type { PrimerSettings } from '../src/tools/primer/settings';
import {
    cleanupProjects,
    createProject,
    listFiles,
    readText,
} from './helpers/project';

// Only renameSync is replaced, and it calls the real one unless a test says otherwise.
vi.mock('node:fs', async (importOriginal) => {
    const actual = await importOriginal<typeof import('node:fs')>();

    return { ...actual, renameSync: vi.fn(actual.renameSync) };
});

afterEach(() => {
    vi.mocked(fs.renameSync).mockClear();
    cleanupProjects();
});

const settings: PrimerSettings = {
    name: 'demo-lib',
    description: 'a tiny maths library',
    techStack: ['TypeScript', 'Vitest'],
    projectEssentials: [],
    extraStopRules: [],
    baselineCommands: ['pnpm run test'],
    dodCommands: ['pnpm run build'],
};

describe('a failed CLAUDE.md replace (AC17)', () => {
    test('says what Forge did, and a rerun finishes', async () => {
        const cwd = createProject({
            manifest: false,
            files: { 'AGENTS.md': '# Notes\n', 'CLAUDE.md': '# Claude\n' },
        });

        const actual = await vi.importActual<typeof fs>('node:fs');

        // AGENTS.md is replaced for real, then CLAUDE.md's rename fails.
        vi.mocked(fs.renameSync)
            .mockImplementationOnce(actual.renameSync)
            .mockImplementationOnce(() => {
                throw Object.assign(new Error('rename failed.'), {
                    code: 'EIO',
                });
            });

        await expect(
            addPrimer({
                cwd,
                chooseAgents: () => 'replace',
                answer: () => settings,
            }),
        ).rejects.toThrow(
            new ForgeError(
                'rename failed. Forge stopped after it replaced AGENTS.md. Re-run Forge to finish.',
            ),
        );

        // Both writes reached the rename, and left no temp file behind.
        expect(fs.renameSync).toHaveBeenCalledTimes(2);
        expect(listFiles(cwd).filter((name) => name.endsWith('.tmp'))).toEqual(
            [],
        );
        expect(readText(cwd, 'AGENTS.md')).toBe(
            (await renderPrimer(settings)).agentsMd,
        );
        expect(readText(cwd, 'CLAUDE.md')).toBe('# Claude\n');

        await expect(addPrimer({ cwd })).resolves.toEqual({
            declined: false,
            agents: { action: 'kept', reason: 'existing' },
            claude: { action: 'prepended' },
            files: { written: [], changed: ['CLAUDE.md'] },
        });
        expect(readText(cwd, 'CLAUDE.md')).toBe('@AGENTS.md\n\n# Claude\n');
    });
});
