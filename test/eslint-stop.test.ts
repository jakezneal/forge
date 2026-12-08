import * as fs from 'node:fs';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ForgeError } from '../src/errors';
import { addEslint } from '../src/tools/eslint';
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

const basic = '@jakezneal/eslint-config-basic';

describe('a failed package.json write (AC14)', () => {
    test('says what Forge did, and a rerun finishes', async () => {
        const cwd = createProject({
            manifest: { devDependencies: { typescript: '^5' } },
        });
        const installer = fakeInstaller();

        vi.mocked(fs.renameSync).mockImplementationOnce(() => {
            throw Object.assign(new Error('rename failed.'), { code: 'EIO' });
        });

        await expect(
            addEslint({ cwd, install: installer.install }),
        ).rejects.toThrow(
            new ForgeError(
                `rename failed. Forge stopped after it installed eslint@^9.30.1, typescript-eslint@^8.74.0, ${basic}@^0.2.0, created eslint.config.mjs. Re-run Forge to finish.`,
            ),
        );

        // The write really reached the rename, and left no temp file behind.
        expect(fs.renameSync).toHaveBeenCalledTimes(1);
        expect(listFiles(cwd).filter((name) => name.endsWith('.tmp'))).toEqual(
            [],
        );
        expect(readJson(cwd, 'package.json')).not.toHaveProperty('scripts');
        expect(readText(cwd, 'eslint.config.mjs')).toContain('...basic');

        await expect(
            addEslint({ cwd, install: installer.install }),
        ).resolves.toMatchObject({
            installed: [],
            config: { action: 'already', source: 'eslint.config.mjs' },
            files: { written: [], changed: ['package.json'] },
            scripts: { added: ['lint', 'lint:fix'], kept: [] },
        });
        expect(installer.calls).toHaveLength(1);
        expect(readJson(cwd, 'package.json').scripts).toEqual({
            lint: 'eslint . --max-warnings 0',
            'lint:fix': 'eslint . --fix',
        });
    });
});
