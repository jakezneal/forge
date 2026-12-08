import * as fs from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ForgeError } from '../src/errors';
import { addPrimer } from '../src/tools/primer';
import type { PrimerSettings } from '../src/tools/primer/settings';
import { demoSettings, primedAgents } from './helpers/primer';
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

const settings: PrimerSettings = demoSettings;

describe('a failed CLAUDE.md replace (AC17)', () => {
    test('says what Forge did, and a rerun finishes', async () => {
        const cwd = createProject({
            manifest: false,
            files: { 'AGENTS.md': '# Notes\n', 'CLAUDE.md': '# Claude\n' },
        });
        const primed = await primedAgents(
            createProject({ manifest: false }),
            settings,
        );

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
        expect(readText(cwd, 'AGENTS.md')).toBe(primed);
        expect(readText(cwd, 'CLAUDE.md')).toBe('# Claude\n');

        await expect(addPrimer({ cwd })).resolves.toEqual({
            declined: false,
            agents: { action: 'kept', reason: 'existing' },
            claude: { action: 'prepended' },
            skills: { installed: [], suggested: [], blocked: false },
            files: { written: [], changed: ['CLAUDE.md'] },
        });
        expect(readText(cwd, 'CLAUDE.md')).toBe('@AGENTS.md\n\n# Claude\n');
    });
});

describe('a failed skill rename (AC13)', () => {
    test('says what Forge did, leaves no staging folder, and a rerun can finish', async () => {
        const cwd = createProject({
            manifest: {
                name: 'demo-lib',
                description: 'a tiny maths library',
                devDependencies: { typescript: '^5.9.0', vue: '^3.5.0' },
            },
        });

        vi.mocked(fs.renameSync).mockImplementationOnce(() => {
            throw Object.assign(new Error('rename failed.'), { code: 'EIO' });
        });

        await expect(
            addPrimer({
                cwd,
                answer: () => settings,
                chooseSkills: () => ['component-tests-and-stories'],
            }),
        ).rejects.toThrow(
            new ForgeError(
                'rename failed. Forge stopped after it created AGENTS.md, created CLAUDE.md. Re-run Forge to finish.',
            ),
        );
        expect(listFiles(cwd)).toEqual([
            '.claude',
            'AGENTS.md',
            'CLAUDE.md',
            'package.json',
            'pnpm-lock.yaml',
        ]);
        expect(listFiles(join(cwd, '.claude', 'skills'))).toEqual([]);

        await expect(
            addPrimer({
                cwd,
                chooseSkills: () => ['component-tests-and-stories'],
            }),
        ).resolves.toMatchObject({
            agents: { action: 'kept', reason: 'existing' },
            claude: { action: 'imports' },
            skills: { installed: ['component-tests-and-stories'] },
        });
    });

    test('a failure on the second skill names the first', async () => {
        const cwd = createProject({ manifest: false });
        const actual = await vi.importActual<typeof fs>('node:fs');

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
                answer: () => settings,
                chooseSkills: () => ['db-migration', 'make-component'],
            }),
        ).rejects.toThrow(
            new ForgeError(
                'rename failed. Forge stopped after it created AGENTS.md, created CLAUDE.md, installed skill db-migration. Re-run Forge to finish.',
            ),
        );
        expect(listFiles(join(cwd, '.claude', 'skills'))).toEqual([
            'db-migration',
        ]);
    });
});
