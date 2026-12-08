import * as fs from 'node:fs';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ForgeError } from '../src/errors';
import { addHola } from '../src/tools/hola';
import { fakeInstaller } from './helpers/installer';
import {
    cleanupProjects,
    createProject,
    listFiles,
    readJson,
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

const hola = '@jakezneal/hola@^1.11.0';

describe('a failed package.json write (AC15)', () => {
    test('says what Forge did, and a rerun finishes', async () => {
        const cwd = createProject({
            manifest: { devDependencies: { vue: '^3.5.0' } },
        });
        const installer = fakeInstaller();

        vi.mocked(fs.renameSync).mockImplementationOnce(() => {
            throw Object.assign(new Error('rename failed.'), { code: 'EIO' });
        });

        await expect(
            addHola({ cwd, install: installer.install }),
        ).rejects.toThrow(
            new ForgeError(
                `rename failed. Forge stopped after it installed ${hola}, created .hola.config.js. Re-run Forge to finish.`,
            ),
        );

        // The write really reached the rename, and left no temp file behind.
        expect(fs.renameSync).toHaveBeenCalledTimes(1);
        expect(listFiles(cwd).filter((name) => name.endsWith('.tmp'))).toEqual(
            [],
        );
        expect(readJson(cwd, 'package.json')).not.toHaveProperty('scripts');
        expect(readText(cwd, '.hola.config.js')).toContain("framework: 'vue'");

        await expect(
            addHola({ cwd, install: installer.install }),
        ).resolves.toEqual({
            packageManager: 'pnpm',
            installed: [],
            files: { written: [], changed: ['package.json'] },
            config: { action: 'already', source: '.hola.config.js' },
            scripts: { added: ['make:component'], kept: [] },
        });
        expect(installer.calls).toHaveLength(1);
        expect(readJson(cwd, 'package.json').scripts).toEqual({
            'make:component': 'hola make:component',
        });
    });
});
