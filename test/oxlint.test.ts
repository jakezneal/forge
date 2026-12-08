import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ForgeError } from '../src/errors';
import type { Installer } from '../src/project/install';
import { addOxlint, type AddOxlintOptions } from '../src/tools/oxlint';
import { manualSnippet, renderConfig } from '../src/tools/oxlint/render';
import { addPrettier } from '../src/tools/prettier';
import { failingInstaller, fakeInstaller } from './helpers/installer';
import {
    ageFile,
    cleanupProjects,
    createProject,
    listFiles,
    mtimeOf,
    readJson,
    readText,
    serialiseManifest,
    snapshot,
} from './helpers/project';

afterEach(() => {
    cleanupProjects();
    vi.restoreAllMocks();
});

const shared = '@jakezneal/oxlint-config';
const packages = ['oxlint@~1.97.0', `${shared}@^0.2.0`];
const scripts = {
    lint: 'oxlint --deny-warnings',
    'lint:fix': 'oxlint --fix',
};
const usesShared = `import config from '${shared}';\nimport { defineConfig } from 'oxlint';\n\nexport default defineConfig({ extends: [config] });\n`;
const node = '24.0.0';

const run = (
    cwd: string,
    options: Partial<AddOxlintOptions> = {},
    installer = fakeInstaller(),
) => ({
    installer,
    result: addOxlint({
        cwd,
        install: installer.install,
        nodeVersion: node,
        ...options,
    }),
});

const esmProject = (
    manifest: Record<string, unknown> = {},
    files: Record<string, string> = {},
): string =>
    createProject({ manifest: { type: 'module', ...manifest }, files });

const installedPackage = (cwd: string, name: string, version: string): void => {
    mkdirSync(join(cwd, 'node_modules', name), { recursive: true });
    writeFileSync(
        join(cwd, 'node_modules', name, 'package.json'),
        JSON.stringify({ name, version }),
    );
};

/** Ages the files and returns their modification times. */
const agedTimes = (cwd: string, names: string[]): Record<string, number> =>
    Object.fromEntries(
        names.map((name) => {
            ageFile(cwd, name);

            return [name, mtimeOf(cwd, name)];
        }),
    );

describe('a fresh project (AC4)', () => {
    test('installs, writes the config and adds scripts', async () => {
        const cwd = esmProject();
        const { installer, result } = run(cwd);

        await expect(result).resolves.toEqual({
            packageManager: 'pnpm',
            installed: packages,
            upgraded: [],
            files: {
                written: ['oxlint.config.ts'],
                changed: ['package.json'],
            },
            configFile: 'oxlint.config.ts',
            config: { action: 'created' },
            scripts: { added: ['lint', 'lint:fix'], kept: [], custom: [] },
            eslint: [],
        });
        expect(installer.calls).toEqual([
            {
                command: {
                    command: 'pnpm',
                    args: ['add', '--save-dev', ...packages],
                },
                cwd,
            },
        ]);
        expect(readText(cwd, 'oxlint.config.ts')).toBe(renderConfig());
        expect(readJson(cwd, 'package.json').scripts).toEqual(scripts);
    });
});

describe('the config file name (AC5)', () => {
    test.each<[string, { type?: string }]>([
        ['"commonjs"', { type: 'commonjs' }],
        ['no type', {}],
        ['another value', { type: 'esm' }],
    ])('writes oxlint.config.mts for %s', async (_label, manifest) => {
        const cwd = createProject({ manifest });
        const { result } = run(cwd);

        await expect(result).resolves.toMatchObject({
            configFile: 'oxlint.config.mts',
            files: { written: ['oxlint.config.mts'] },
        });
        expect(readText(cwd, 'oxlint.config.mts')).toBe(renderConfig());
        expect(listFiles(cwd)).not.toContain('oxlint.config.ts');
        expect(readJson(cwd, 'package.json').type).toBe(manifest.type);
    });

    test.each([
        ['TypeScript 7', { typescript: '^7.0.2' }],
        ['TypeScript 5', { typescript: '^5' }],
        ['no TypeScript', {}],
    ])(
        'gives the same install and config with %s',
        async (_label, devDependencies) => {
            const cwd = esmProject({ devDependencies });
            const { installer, result } = run(cwd);

            await expect(result).resolves.toMatchObject({
                installed: packages,
                config: { action: 'created' },
            });
            expect(installer.calls[0]?.command.args).toEqual([
                'add',
                '--save-dev',
                ...packages,
            ]);
            expect(readText(cwd, 'oxlint.config.ts')).toBe(renderConfig());
        },
    );
});

describe('the Node warning (AC6)', () => {
    test.each([
        ['22.13.0', '22.13.0'],
        ['22.17.9', '22.17.9'],
        ['23.5.0', '23.5.0'],
        ['22.18.0', undefined],
        ['23.6.0', undefined],
        ['24.0.0', undefined],
        ['26.13.1', undefined],
    ])('on Node %s', async (nodeVersion, oldNode) => {
        const cwd = esmProject();
        const result = await run(cwd, { nodeVersion }).result;

        expect(result.config).toEqual({ action: 'created' });
        expect(result.oldNode).toBe(oldNode);
        expect(Object.hasOwn(result, 'oldNode')).toBe(oldNode !== undefined);
        expect(readText(cwd, 'oxlint.config.ts')).toBe(renderConfig());
    });

    test("isn't set when no config was created", async () => {
        const cwd = esmProject({}, { 'oxlint.config.ts': usesShared });
        const result = await run(cwd, { nodeVersion: '22.13.0' }).result;

        expect(result.config.action).toBe('already');
        expect(result.oldNode).toBeUndefined();
    });

    test('defaults to the running Node', async () => {
        const original = Object.getOwnPropertyDescriptor(process, 'versions');

        if (!original) {
            throw new Error('process.versions is missing');
        }

        Object.defineProperty(process, 'versions', {
            ...original,
            value: { ...process.versions, node: '22.13.0' },
        });

        try {
            const cwd = esmProject();
            const installer = fakeInstaller();
            const result = await addOxlint({ cwd, install: installer.install });

            expect(result.oldNode).toBe('22.13.0');
        } finally {
            Object.defineProperty(process, 'versions', original);
        }
    });
});

describe('installed packages (AC7)', () => {
    test('runs no install when both are declared', async () => {
        const cwd = esmProject({
            devDependencies: { oxlint: '~1.97.0', [shared]: '^0.2.0' },
        });
        const { installer, result } = run(cwd);

        await expect(result).resolves.toMatchObject({
            installed: [],
            config: { action: 'created' },
            scripts: { added: ['lint', 'lint:fix'] },
        });
        expect(installer.calls).toEqual([]);
    });

    test('installs only what is missing', async () => {
        const cwd = esmProject({ devDependencies: { oxlint: '^1.97.0' } });
        const { installer, result } = run(cwd);

        await expect(result).resolves.toMatchObject({
            installed: [`${shared}@^0.2.0`],
            upgraded: [],
        });
        expect(installer.calls).toHaveLength(1);
    });

    test('upgrades an older oxlint', async () => {
        const cwd = esmProject({
            devDependencies: { oxlint: '~1.96.0', [shared]: '^0.2.0' },
        });
        const { result } = run(cwd);

        await expect(result).resolves.toMatchObject({
            installed: ['oxlint@~1.97.0'],
            upgraded: ['oxlint'],
        });
        expect(readJson(cwd, 'package.json').devDependencies).toMatchObject({
            oxlint: '~1.97.0',
        });
    });

    test('upgrades an older installed oxlint', async () => {
        const cwd = esmProject({ devDependencies: { oxlint: '^1.97.0' } });

        installedPackage(cwd, 'oxlint', '1.50.0');

        await expect(run(cwd).result).resolves.toMatchObject({
            installed: packages,
            upgraded: ['oxlint'],
        });
    });

    test("doesn't upgrade a range it can't read", async () => {
        const cwd = esmProject({ devDependencies: { oxlint: 'catalog:' } });

        await expect(run(cwd).result).resolves.toMatchObject({
            installed: [`${shared}@^0.2.0`],
            upgraded: [],
        });
    });
});

describe('version stops (AC8)', () => {
    test.each([
        ['^1.98.0', undefined, '1.98.0'],
        ['2.0.0', undefined, '2.0.0'],
        ['^1.97.0', '1.98.1', '1.98.1'],
    ])(
        'stops on a declared %s (installed %s) with nothing changed',
        async (range, installed, version) => {
            const cwd = esmProject({ devDependencies: { oxlint: range } });

            if (installed) {
                installedPackage(cwd, 'oxlint', installed);
            }

            const before = snapshot(cwd);
            const { installer, result } = run(cwd);

            await expect(result).rejects.toThrow(
                new ForgeError(
                    `oxlint ${version} is installed. @jakezneal/oxlint-config supports oxlint 1.97 only, so Forge can't set it up here yet.`,
                ),
            );
            expect(installer.calls).toEqual([]);
            expect(snapshot(cwd)).toEqual(before);
        },
    );
});

describe('existing oxlint configs (AC9, AC10)', () => {
    test.each(['oxlint.config.ts', 'oxlint.config.mts'])(
        'leaves %s that already uses the shared config untouched',
        async (file) => {
            const cwd = esmProject(
                { scripts: { lint: 'mine' } },
                {
                    [file]: usesShared,
                },
            );
            const times = agedTimes(cwd, [file]);
            const { result } = run(cwd);

            await expect(result).resolves.toMatchObject({
                installed: packages,
                files: { written: [], changed: ['package.json'] },
                config: { action: 'already', source: file },
                scripts: {
                    added: ['lint:fix'],
                    kept: ['lint'],
                    custom: ['lint'],
                },
            });
            expect(readText(cwd, file)).toBe(usesShared);
            expect(mtimeOf(cwd, file)).toBe(times[file]);
            expect(
                listFiles(cwd).filter((name) => name.startsWith('oxlint')),
            ).toEqual([file]);
        },
    );

    test.each([
        [
            'a hand-written config',
            { 'oxlint.config.ts': 'export default {};\n' },
            ['oxlint.config.ts'],
            'handWritten',
            manualSnippet(),
        ],
        [
            'a config using the future Vue package',
            {
                'oxlint.config.ts': `import vue from '${shared}-vue';\n`,
            },
            ['oxlint.config.ts'],
            'handWritten',
            manualSnippet(),
        ],
        [
            'two configs',
            { 'oxlint.config.ts': usesShared, 'oxlint.config.mts': usesShared },
            ['oxlint.config.ts', 'oxlint.config.mts'],
            'multiple',
            manualSnippet(),
        ],
        [
            '.oxlintrc.json',
            { '.oxlintrc.json': '{ "rules": {} }\n' },
            ['.oxlintrc.json'],
            'json',
            renderConfig(),
        ],
        [
            '.oxlintrc.jsonc using the shared package',
            { '.oxlintrc.jsonc': `// ${shared}\n{}\n` },
            ['.oxlintrc.jsonc'],
            'json',
            renderConfig(),
        ],
    ] as const)(
        'leaves %s untouched and gives what to add',
        async (_label, files, sources, reason, snippet) => {
            const cwd = esmProject({}, files);
            const times = agedTimes(cwd, Object.keys(files));
            const { result } = run(cwd);

            await expect(result).resolves.toEqual({
                packageManager: 'pnpm',
                installed: packages,
                upgraded: [],
                files: { written: [], changed: ['package.json'] },
                configFile: 'oxlint.config.ts',
                config: { action: 'manual', sources, reason, snippet },
                scripts: { added: ['lint', 'lint:fix'], kept: [], custom: [] },
                eslint: [],
            });

            for (const [name, contents] of Object.entries(files)) {
                expect(readText(cwd, name)).toBe(contents);
                expect(mtimeOf(cwd, name)).toBe(times[name]);
            }

            expect(
                listFiles(cwd).filter(
                    (name) =>
                        name.startsWith('oxlint') || name.startsWith('.oxlint'),
                ),
            ).toEqual(Object.keys(files).sort());
        },
    );

    test('leaves a symlinked config alone', async () => {
        const cwd = esmProject({}, { 'shared.ts': usesShared });

        symlinkSync(join(cwd, 'shared.ts'), join(cwd, 'oxlint.config.ts'));

        await expect(run(cwd).result).resolves.toMatchObject({
            config: {
                action: 'manual',
                sources: ['oxlint.config.ts'],
                reason: 'notRegular',
                snippet: manualSnippet(),
            },
            files: { written: [] },
        });
        expect(readText(cwd, 'shared.ts')).toBe(usesShared);
    });
});

describe('ESLint alongside (AC11)', () => {
    const eslintFiles = {
        'eslint.config.js': 'export default [];\n',
        'eslint.config.mjs': 'export default [];\n',
        '.eslintrc': '{}',
        '.eslintrc.json': '{"root": true}',
        '.eslintignore': 'dist\n',
    };

    test('leaves every ESLint file, key and package alone, and still sets up', async () => {
        const cwd = esmProject(
            {
                devDependencies: { eslint: '^9.30.1' },
                eslintConfig: { root: true },
            },
            eslintFiles,
        );
        const times = agedTimes(cwd, Object.keys(eslintFiles));
        const { installer, result } = run(cwd);

        await expect(result).resolves.toEqual({
            packageManager: 'pnpm',
            installed: packages,
            upgraded: [],
            files: {
                written: ['oxlint.config.ts'],
                changed: ['package.json'],
            },
            configFile: 'oxlint.config.ts',
            config: { action: 'created' },
            scripts: { added: ['lint', 'lint:fix'], kept: [], custom: [] },
            eslint: [
                'eslint.config.js',
                'eslint.config.mjs',
                '.eslintrc',
                '.eslintrc.json',
                'package.json (eslintConfig)',
                'the eslint package',
            ],
        });
        expect(installer.calls).toHaveLength(1);

        for (const [name, contents] of Object.entries(eslintFiles)) {
            expect(readText(cwd, name)).toBe(contents);
            expect(mtimeOf(cwd, name)).toBe(times[name]);
        }

        const manifest = readJson(cwd, 'package.json');

        expect(manifest.eslintConfig).toEqual({ root: true });
        expect(manifest.devDependencies).toMatchObject({ eslint: '^9.30.1' });
        expect(manifest.scripts).toEqual(scripts);
        expect(readText(cwd, 'oxlint.config.ts')).toBe(renderConfig());
    });

    test('keeps ESLint scripts and marks them custom', async () => {
        const eslintScripts = {
            lint: 'eslint . --max-warnings 0',
            'lint:fix': 'eslint . --fix',
        };
        const cwd = esmProject(
            {
                scripts: eslintScripts,
                devDependencies: { eslint: '^9.30.1' },
            },
            { 'eslint.config.mjs': 'export default [];\n' },
        );
        const { result } = run(cwd);

        await expect(result).resolves.toMatchObject({
            files: { written: ['oxlint.config.ts'], changed: [] },
            scripts: {
                added: [],
                kept: ['lint', 'lint:fix'],
                custom: ['lint', 'lint:fix'],
            },
            eslint: ['eslint.config.mjs', 'the eslint package'],
        });
        expect(readJson(cwd, 'package.json').scripts).toEqual(eslintScripts);
    });

    test('ignores .eslintignore alone', async () => {
        const cwd = esmProject({}, { '.eslintignore': 'dist\n' });

        await expect(run(cwd).result).resolves.toMatchObject({ eslint: [] });
    });
});

describe('package.json (AC12)', () => {
    test('keeps existing scripts and the file format', async () => {
        const manifest = {
            name: 'fixture',
            type: 'module',
            scripts: { lint: 'my lint', build: 'tsc' },
            devDependencies: { oxlint: '~1.97.0', [shared]: '^0.2.0' },
        };
        const format = {
            indent: '\t',
            crlf: true,
            bom: true,
            finalNewline: false,
        };
        const cwd = createProject({ manifest, ...format });
        const { installer, result } = run(cwd);

        await expect(result).resolves.toMatchObject({
            scripts: { added: ['lint:fix'], kept: ['lint'], custom: ['lint'] },
        });
        expect(installer.calls).toEqual([]);
        expect(readText(cwd, 'package.json')).toBe(
            serialiseManifest(
                {
                    ...manifest,
                    scripts: {
                        ...manifest.scripts,
                        'lint:fix': 'oxlint --fix',
                    },
                },
                format,
            ),
        );
    });

    test('leaves a scripts value that is not an object', async () => {
        const cwd = esmProject({ scripts: 'nope' });
        const { result } = run(cwd);

        await expect(result).resolves.toMatchObject({
            files: { written: ['oxlint.config.ts'], changed: [] },
            scripts: {
                added: [],
                kept: ['lint', 'lint:fix'],
                custom: ['lint', 'lint:fix'],
            },
        });
        expect(readJson(cwd, 'package.json').scripts).toBe('nope');
    });

    test('rechecks scripts against package.json after the install', async () => {
        const cwd = esmProject();
        const installer = fakeInstaller();
        const install: Installer = async (command, dir) => {
            await installer.install(command, dir);

            const manifest = readJson(dir, 'package.json');

            writeFileSync(
                join(dir, 'package.json'),
                JSON.stringify({ ...manifest, scripts: { lint: 'theirs' } }),
            );
        };

        await expect(
            addOxlint({ cwd, install, nodeVersion: node }),
        ).resolves.toMatchObject({
            scripts: { added: ['lint:fix'], kept: ['lint'], custom: ['lint'] },
        });
        expect(readJson(cwd, 'package.json').scripts).toEqual({
            lint: 'theirs',
            'lint:fix': 'oxlint --fix',
        });
    });
});

describe('a second run (AC13)', () => {
    test('changes nothing on a project the first run set up, Prettier included', async () => {
        const cwd = esmProject();
        const first = fakeInstaller();

        await addPrettier({ cwd, install: first.install });
        await addOxlint({ cwd, install: first.install, nodeVersion: node });

        const before = snapshot(cwd);
        const { installer, result } = run(cwd);

        await expect(result).resolves.toEqual({
            packageManager: 'pnpm',
            installed: [],
            upgraded: [],
            files: { written: [], changed: [] },
            configFile: 'oxlint.config.ts',
            config: { action: 'already', source: 'oxlint.config.ts' },
            scripts: { added: [], kept: ['lint', 'lint:fix'], custom: [] },
            eslint: [],
        });
        expect(installer.calls).toEqual([]);
        expect(snapshot(cwd)).toEqual(before);
    });

    test('changes nothing on a rerun with ESLint present', async () => {
        const cwd = createProject({
            manifest: { devDependencies: { eslint: '^9' } },
            files: { 'eslint.config.mjs': 'export default [];\n' },
        });

        await run(cwd).result;

        const before = snapshot(cwd);
        const { installer, result } = run(cwd);

        await expect(result).resolves.toMatchObject({
            installed: [],
            files: { written: [], changed: [] },
            configFile: 'oxlint.config.mts',
            config: { action: 'already', source: 'oxlint.config.mts' },
            eslint: ['eslint.config.mjs', 'the eslint package'],
        });
        expect(installer.calls).toEqual([]);
        expect(snapshot(cwd)).toEqual(before);
    });
});

describe('safety (AC14)', () => {
    test('stops before installing when package.json is a symlink', async () => {
        const cwd = createProject({ manifest: false });
        const target = createProject({ lockfile: false, manifest: {} });
        const targetText = readText(target, 'package.json');

        symlinkSync(join(target, 'package.json'), join(cwd, 'package.json'));

        const before = snapshot(cwd);
        const { installer, result } = run(cwd);

        await expect(result).rejects.toThrow(
            "package.json is a symlink or not a regular file, so Forge can't edit it safely. Nothing was changed.",
        );
        expect(installer.calls).toEqual([]);
        expect(readText(target, 'package.json')).toBe(targetText);
        expect(snapshot(cwd)).toEqual(before);
    });

    test('writes nothing when the install fails', async () => {
        const cwd = esmProject({}, { 'eslint.config.mjs': 'export {};\n' });
        const before = snapshot(cwd);

        await expect(
            addOxlint({ cwd, install: failingInstaller, nodeVersion: node }),
        ).rejects.toThrow('Install failed.');
        expect(snapshot(cwd)).toEqual(before);
    });

    test.each([
        ['a file', (path: string) => writeFileSync(path, 'mine')],
        [
            'a symlink',
            (path: string) =>
                symlinkSync(join(path, '..', 'package.json'), path),
        ],
        [
            'a dangling symlink',
            (path: string) => symlinkSync(join(path, '..', 'gone.ts'), path),
        ],
        ['a directory', (path: string) => mkdirSync(path)],
    ])(
        'stops without touching package.json when %s appears at oxlint.config.ts',
        async (_label, create) => {
            const cwd = esmProject();
            const installer = fakeInstaller();
            let afterInstall = '';
            const install: Installer = async (command, dir) => {
                await installer.install(command, dir);
                create(join(dir, 'oxlint.config.ts'));
                afterInstall = readText(dir, 'package.json');
            };

            await expect(
                addOxlint({ cwd, install, nodeVersion: node }),
            ).rejects.toThrow(
                new ForgeError(
                    `oxlint.config.ts already exists, so Forge didn't write it. Forge stopped after it installed ${packages.join(', ')}. Re-run Forge to finish.`,
                ),
            );
            expect(readText(cwd, 'package.json')).toBe(afterInstall);
            expect(readJson(cwd, 'package.json')).not.toHaveProperty('scripts');
        },
    );

    test('stops without a "stopped after" note when nothing was done yet', async () => {
        const cwd = esmProject({
            devDependencies: { oxlint: '~1.97.0', [shared]: '^0.2.0' },
        });
        const confirm = vi.fn(() => {
            writeFileSync(join(cwd, 'oxlint.config.ts'), 'mine');

            return true;
        });

        await expect(
            addOxlint({ cwd, confirm, nodeVersion: node }),
        ).rejects.toThrow(
            new ForgeError(
                "oxlint.config.ts already exists, so Forge didn't write it.",
            ),
        );
        expect(readText(cwd, 'oxlint.config.ts')).toBe('mine');
        expect(readJson(cwd, 'package.json')).not.toHaveProperty('scripts');
    });
});

describe('confirmation (AC15)', () => {
    test('asks with the plan, and declining changes nothing', async () => {
        const cwd = esmProject(
            { devDependencies: { eslint: '^9' } },
            { 'eslint.config.mjs': 'export {};\n' },
        );
        const before = snapshot(cwd);
        const confirm = vi.fn(() => false);
        const { installer, result } = run(cwd, { confirm });

        await expect(result).resolves.toEqual({
            packageManager: 'pnpm',
            installed: [],
            upgraded: [],
            files: { written: [], changed: [] },
            configFile: 'oxlint.config.ts',
            config: { action: 'declined' },
            scripts: { added: [], kept: [], custom: [] },
            eslint: ['eslint.config.mjs', 'the eslint package'],
        });
        expect(confirm).toHaveBeenCalledWith(
            expect.objectContaining({
                destructive: false,
                config: { kind: 'create' },
                configFile: 'oxlint.config.ts',
            }),
        );
        expect(installer.calls).toEqual([]);
        expect(snapshot(cwd)).toEqual(before);
    });

    test("doesn't ask when there is nothing to do", async () => {
        const cwd = esmProject();

        await run(cwd).result;

        const confirm = vi.fn(() => true);

        await run(cwd, { confirm }).result;

        expect(confirm).not.toHaveBeenCalled();
    });

    test('applies the plan when confirmed', async () => {
        const cwd = esmProject();
        const confirm = vi.fn(async () => true);

        await expect(run(cwd, { confirm }).result).resolves.toMatchObject({
            config: { action: 'created' },
        });
        expect(confirm).toHaveBeenCalledTimes(1);
    });
});

describe('the library (AC16)', () => {
    test('prints nothing', async () => {
        const stdout = vi.spyOn(process.stdout, 'write');
        const stderr = vi.spyOn(process.stderr, 'write');
        const cwd = createProject({
            manifest: { devDependencies: { eslint: '^9' }, eslintConfig: {} },
            files: { '.oxlintrc.json': '{}' },
        });

        await run(cwd, { nodeVersion: '22.13.0' }).result;
        await run(cwd, { nodeVersion: '22.13.0' }).result;

        const fresh = esmProject();

        await run(fresh, { nodeVersion: '22.13.0' }).result;
        await run(fresh).result;

        expect(stdout).not.toHaveBeenCalled();
        expect(stderr).not.toHaveBeenCalled();
    });

    test('is exported from the package entry, with nothing left for ESLint', async () => {
        const entry: Record<string, unknown> = await import('../src/index');

        expect(entry.addOxlint).toBe(addOxlint);
        expect(
            Object.keys(entry).filter((name) => /eslint/i.test(name)),
        ).toEqual([]);
    });
});
