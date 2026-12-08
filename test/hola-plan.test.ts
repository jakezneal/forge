import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ForgeError } from '../src/errors';
import { planHola } from '../src/tools/hola/plan';
import type { HolaSettings } from '../src/tools/hola/settings';
import {
    cleanupProjects,
    createProject,
    serialiseManifest,
    snapshot,
    tempDir,
} from './helpers/project';

afterEach(cleanupProjects);

const hola = '@jakezneal/hola@^1.11.0';
const vue = { devDependencies: { vue: '^3.5.0' } };
const noFramework =
    "Forge couldn't tell whether this is a React or Vue project. Run forge add hola without --yes to choose.";

describe('a fresh project', () => {
    test('plans the install, the config and the script', async () => {
        const cwd = createProject({ manifest: vue });

        await expect(planHola(cwd)).resolves.toEqual({
            cwd,
            packageManager: 'pnpm',
            packages: [hola],
            install: {
                command: 'pnpm',
                args: ['add', '--save-dev', hola],
            },
            config: {
                kind: 'create',
                settings: { framework: 'vue', storybook: false, tests: false },
            },
            scripts: { add: ['make:component'], keep: [] },
            destructive: false,
        });
    });

    test('adds --workspace-root at a pnpm workspace root', async () => {
        const cwd = createProject({
            manifest: vue,
            files: { 'pnpm-workspace.yaml': '' },
        });

        await expect(planHola(cwd)).resolves.toMatchObject({
            install: {
                command: 'pnpm',
                args: ['add', '--save-dev', '--workspace-root', hola],
            },
        });
    });

    test('uses the package manager it detects', async () => {
        const cwd = createProject({ manifest: vue, lockfile: 'yarn.lock' });

        await expect(planHola(cwd)).resolves.toMatchObject({
            packageManager: 'yarn',
            install: { command: 'yarn', args: ['add', '--dev', hola] },
        });
    });

    test('writes nothing', async () => {
        const cwd = createProject({ manifest: vue });
        const before = snapshot(cwd);

        await planHola(cwd);

        expect(snapshot(cwd)).toEqual(before);
    });
});

describe('Hola already declared (AC7)', () => {
    test.each([
        { devDependencies: { '@jakezneal/hola': '^1.11.0' } },
        { devDependencies: { '@jakezneal/hola': '^1.9.0' } },
        { devDependencies: { '@jakezneal/hola': 'catalog:' } },
        { dependencies: { '@jakezneal/hola': '0.1.0' } },
    ])('installs nothing for %j', async (manifest) => {
        const cwd = createProject({
            manifest: {
                ...manifest,
                devDependencies: { ...manifest.devDependencies, vue: '^3' },
            },
        });

        await expect(planHola(cwd)).resolves.toMatchObject({
            packages: [],
            install: undefined,
            config: { kind: 'create' },
        });
    });
});

describe('an existing config (AC8)', () => {
    test('plans to leave it alone and asks nothing', async () => {
        const cwd = createProject({
            manifest: vue,
            files: { '.hola.config.ts': 'export default {};\n' },
        });
        const answer = vi.fn();

        await expect(planHola(cwd, answer)).resolves.toMatchObject({
            packages: [hola],
            config: { kind: 'already', source: '.hola.config.ts' },
            scripts: { add: ['make:component'], keep: [] },
        });
        expect(answer).not.toHaveBeenCalled();
    });

    test('needs no framework when a config exists', async () => {
        const cwd = createProject({
            manifest: {},
            files: { '.holarc': '' },
        });

        await expect(planHola(cwd)).resolves.toMatchObject({
            config: { kind: 'already', source: '.holarc' },
        });
    });

    test('names the nested source it found', async () => {
        const cwd = createProject({ manifest: vue });

        mkdirSync(join(cwd, '.config'));
        writeFileSync(join(cwd, '.config', '.hola.config.json'), '{}');

        await expect(planHola(cwd)).resolves.toMatchObject({
            config: { kind: 'already', source: '.config/.hola.config.json' },
        });
    });

    test('ignores a .config file', async () => {
        const cwd = createProject({ manifest: vue, files: { '.config': '' } });

        await expect(planHola(cwd)).resolves.toMatchObject({
            config: { kind: 'create' },
        });
    });
});

describe('scripts (AC9)', () => {
    test('keeps an existing make:component script', async () => {
        const cwd = createProject({
            manifest: { ...vue, scripts: { 'make:component': 'mine' } },
        });

        await expect(planHola(cwd)).resolves.toMatchObject({
            scripts: { add: [], keep: ['make:component'] },
        });
    });

    test('keeps the script when scripts is not an object', async () => {
        const cwd = createProject({ manifest: { ...vue, scripts: 'nope' } });

        await expect(planHola(cwd)).resolves.toMatchObject({
            scripts: { add: [], keep: ['make:component'] },
        });
    });
});

describe('answers', () => {
    const chosen: HolaSettings = {
        framework: 'react',
        storybook: true,
        tests: false,
        defaultPath: './src/ui/',
        prefix: ' App ',
    };

    test('asks with the detected defaults and uses the cleaned answers', async () => {
        const cwd = createProject({
            manifest: {
                devDependencies: {
                    vue: '^3',
                    react: '^19',
                    vitest: '^4',
                    storybook: '^9',
                },
            },
        });
        const answer = vi.fn(async () => chosen);

        await expect(planHola(cwd, answer)).resolves.toMatchObject({
            config: {
                kind: 'create',
                settings: {
                    framework: 'react',
                    storybook: true,
                    tests: false,
                    defaultPath: 'src/ui',
                    prefix: 'App',
                },
            },
        });
        expect(answer).toHaveBeenCalledTimes(1);
        expect(answer).toHaveBeenCalledWith({
            detected: { react: true, vue: true },
            storybook: true,
            tests: true,
        });
    });

    test('lets the answer choose when nothing is detected', async () => {
        const cwd = createProject({ manifest: {} });

        await expect(
            planHola(cwd, () => ({
                framework: 'vue',
                storybook: false,
                tests: false,
            })),
        ).resolves.toMatchObject({
            config: {
                kind: 'create',
                settings: { framework: 'vue', storybook: false, tests: false },
            },
        });
    });

    test('throws before any change when the answer is invalid (AC13)', async () => {
        const cwd = createProject({ manifest: vue });
        const before = snapshot(cwd);

        await expect(
            planHola(cwd, () => ({ ...chosen, prefix: 'app' })),
        ).rejects.toThrow(
            new ForgeError(
                "Forge can't use that Hola prefix: Start with a capital letter and use only letters and numbers, up to 20 characters, like App",
            ),
        );
        expect(snapshot(cwd)).toEqual(before);
    });
});

describe('the --yes stop (AC6)', () => {
    test.each([
        ['neither framework', {}],
        ['both frameworks', { vue: '^3', next: '^15' }],
    ])('stops with %s', async (_label, devDependencies) => {
        const cwd = createProject({ manifest: { devDependencies } });

        await expect(planHola(cwd)).rejects.toThrow(
            new ForgeError(noFramework),
        );
    });
});

describe("a package.json Forge can't write (AC15)", () => {
    test('stops before asking when the script needs adding', async () => {
        const cwd = tempDir();

        writeFileSync(join(cwd, 'real.json'), serialiseManifest(vue));
        symlinkSync('real.json', join(cwd, 'package.json'));

        const answer = vi.fn();

        await expect(planHola(cwd, answer)).rejects.toThrow(
            new ForgeError(
                "package.json is a symlink or not a regular file, so Forge can't edit it safely. Nothing was changed.",
            ),
        );
        expect(answer).not.toHaveBeenCalled();
    });

    test('carries on when the script already exists', async () => {
        const cwd = tempDir();

        writeFileSync(
            join(cwd, 'real.json'),
            serialiseManifest({ ...vue, scripts: { 'make:component': 'x' } }),
        );
        symlinkSync('real.json', join(cwd, 'package.json'));

        await expect(planHola(cwd)).resolves.toMatchObject({
            scripts: { add: [], keep: ['make:component'] },
        });
    });
});

describe('destructive', () => {
    test('is always false', async () => {
        const cwd = createProject({
            manifest: { ...vue, scripts: { 'make:component': 'x' } },
            files: { '.hola.config.js': '' },
        });

        await expect(planHola(cwd)).resolves.toMatchObject({
            destructive: false,
        });
    });
});
