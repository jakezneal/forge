import * as fs from 'node:fs';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ForgeError } from '../src/errors';
import { addOxlint } from '../src/tools/oxlint';
import { renderConfig } from '../src/tools/oxlint/render';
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

const shared = '@jakezneal/oxlint-config';

describe('a failed package.json write (AC14)', () => {
    test('says what Forge did, and a rerun finishes', async () => {
        const cwd = createProject({ manifest: { type: 'module' } });
        const installer = fakeInstaller();

        vi.mocked(fs.renameSync).mockImplementationOnce(() => {
            throw Object.assign(new Error('rename failed.'), { code: 'EIO' });
        });

        await expect(
            addOxlint({
                cwd,
                install: installer.install,
                nodeVersion: '24.0.0',
            }),
        ).rejects.toThrow(
            new ForgeError(
                `rename failed. Forge stopped after it installed oxlint@~1.97.0, ${shared}@^0.2.0, created oxlint.config.ts. Re-run Forge to finish.`,
            ),
        );

        // The write really reached the rename, and left no temp file behind.
        expect(fs.renameSync).toHaveBeenCalledTimes(1);
        expect(listFiles(cwd).filter((name) => name.endsWith('.tmp'))).toEqual(
            [],
        );
        expect(readJson(cwd, 'package.json')).not.toHaveProperty('scripts');
        expect(readText(cwd, 'oxlint.config.ts')).toBe(renderConfig());

        await expect(
            addOxlint({
                cwd,
                install: installer.install,
                nodeVersion: '24.0.0',
            }),
        ).resolves.toMatchObject({
            installed: [],
            config: { action: 'already', source: 'oxlint.config.ts' },
            files: { written: [], changed: ['package.json'] },
            scripts: { added: ['lint', 'lint:fix'], kept: [], custom: [] },
        });
        expect(installer.calls).toHaveLength(1);
        expect(readJson(cwd, 'package.json').scripts).toEqual({
            lint: 'oxlint --deny-warnings',
            'lint:fix': 'oxlint --fix',
        });
    });
});
