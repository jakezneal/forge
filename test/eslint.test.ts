import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ForgeError } from '../src/errors';
import type { Installer } from '../src/project/install';
import { addEslint, type AddEslintOptions } from '../src/tools/eslint';
import { renderConfig } from '../src/tools/eslint/render';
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

const basic = '@jakezneal/eslint-config-basic';
const vue = '@jakezneal/eslint-config-vue';
const scripts = {
    lint: 'eslint . --max-warnings 0',
    'lint:fix': 'eslint . --fix',
};
const usesBasic = `import basic from '${basic}';\n\nexport default [...basic];\n`;

const run = (
    cwd: string,
    options: Partial<AddEslintOptions> = {},
    installer = fakeInstaller(),
) => ({
    installer,
    result: addEslint({ cwd, install: installer.install, ...options }),
});

const tsProject = (
    manifest: Record<string, unknown> = {},
    files: Record<string, string> = {},
): string =>
    createProject({
        manifest: {
            ...manifest,
            devDependencies: {
                typescript: '^5',
                ...(manifest.devDependencies as Record<string, string>),
            },
        },
        files,
    });

describe('a fresh project (AC3)', () => {
    test('installs, writes the config and adds scripts', async () => {
        const cwd = tsProject();
        const { installer, result } = run(cwd);

        await expect(result).resolves.toEqual({
            packageManager: 'pnpm',
            sharedConfig: basic,
            installed: [
                'eslint@^9.30.1',
                'typescript-eslint@^8.74.0',
                `${basic}@^0.2.0`,
            ],
            upgraded: [],
            files: {
                written: ['eslint.config.mjs'],
                changed: ['package.json'],
            },
            config: { action: 'created' },
            scripts: { added: ['lint', 'lint:fix'], kept: [] },
            legacy: [],
            prettier: false,
            typescriptInstalled: false,
        });
        expect(installer.calls).toEqual([
            {
                command: {
                    command: 'pnpm',
                    args: [
                        'add',
                        '--save-dev',
                        'eslint@^9.30.1',
                        'typescript-eslint@^8.74.0',
                        `${basic}@^0.2.0`,
                    ],
                },
                cwd,
            },
        ]);
        expect(readText(cwd, 'eslint.config.mjs')).toBe(
            renderConfig({ sharedConfig: basic, prettier: false }),
        );
        expect(readJson(cwd, 'package.json').scripts).toEqual(scripts);
    });

    test('installs TypeScript when it is missing (AC4)', async () => {
        const cwd = createProject();
        const { installer, result } = run(cwd);

        await expect(result).resolves.toMatchObject({
            installed: [
                'eslint@^9.30.1',
                'typescript-eslint@^8.74.0',
                'typescript@~6.0.0',
                `${basic}@^0.2.0`,
            ],
            typescriptInstalled: true,
        });
        expect(installer.calls).toHaveLength(1);
        expect(readJson(cwd, 'package.json').devDependencies).toMatchObject({
            typescript: '~6.0.0',
        });
    });

    test('uses the vue config in a Nuxt project (AC5)', async () => {
        const cwd = tsProject({ dependencies: { nuxt: '^4' } });
        const { result } = run(cwd);

        await expect(result).resolves.toMatchObject({
            sharedConfig: vue,
            installed: [
                'eslint@^9.30.1',
                'typescript-eslint@^8.74.0',
                `${vue}@^0.4.0`,
            ],
        });
        expect(readText(cwd, 'eslint.config.mjs')).toBe(
            renderConfig({ sharedConfig: vue, prettier: false }),
        );
    });
});

describe('Prettier (AC6)', () => {
    test('adds eslint-config-prettier when Prettier is declared', async () => {
        const cwd = tsProject({ devDependencies: { prettier: '^3.6.0' } });
        const { result } = run(cwd);

        await expect(result).resolves.toMatchObject({
            prettier: true,
            installed: [
                'eslint@^9.30.1',
                'typescript-eslint@^8.74.0',
                `${basic}@^0.2.0`,
                'eslint-config-prettier@^10.1.1',
            ],
        });
        expect(readText(cwd, 'eslint.config.mjs')).toBe(
            renderConfig({ sharedConfig: basic, prettier: true }),
        );
    });

    test('picks up Prettier set up just before', async () => {
        const cwd = tsProject();
        const installer = fakeInstaller();

        await addPrettier({ cwd, install: installer.install });
        await addEslint({ cwd, install: installer.install });

        expect(readText(cwd, 'eslint.config.mjs')).toContain(
            "import prettierConfig from 'eslint-config-prettier/flat';",
        );
    });

    test('never references eslint-config-prettier without Prettier', async () => {
        const cwd = tsProject();

        await run(cwd).result;

        expect(readText(cwd, 'eslint.config.mjs')).not.toContain('prettier');
        expect(JSON.stringify(readJson(cwd, 'package.json'))).not.toContain(
            'eslint-config-prettier',
        );
    });
});

describe('installed packages (AC7)', () => {
    test('runs no install when everything is declared', async () => {
        const cwd = tsProject({
            devDependencies: {
                eslint: '^9.30.1',
                'typescript-eslint': '^8.74.0',
                [basic]: '^0.2.0',
            },
        });
        const { installer, result } = run(cwd);

        await expect(result).resolves.toMatchObject({
            installed: [],
            config: { action: 'created' },
            scripts: { added: ['lint', 'lint:fix'] },
        });
        expect(installer.calls).toEqual([]);
    });

    test('upgrades an older shared config', async () => {
        const cwd = tsProject({
            devDependencies: {
                eslint: '^9.30.1',
                'typescript-eslint': '^8.74.0',
                [basic]: '^0.1.1',
            },
        });
        const { result } = run(cwd);

        await expect(result).resolves.toMatchObject({
            installed: [`${basic}@^0.2.0`],
            upgraded: [basic],
        });
        expect(readJson(cwd, 'package.json').devDependencies).toMatchObject({
            [basic]: '^0.2.0',
        });
    });

    test('keeps an older shared config that an existing config uses', async () => {
        const config = `import vue from '${vue}';\n\nexport default [vue];\n`;
        const cwd = tsProject(
            {
                devDependencies: {
                    eslint: '^9.30.1',
                    'typescript-eslint': '^8.74.0',
                    [vue]: '^0.3.0',
                },
                scripts,
            },
            { 'eslint.config.mjs': config },
        );
        const before = snapshot(cwd);
        const { installer, result } = run(cwd);

        await expect(result).resolves.toMatchObject({
            sharedConfig: vue,
            installed: [],
            upgraded: [],
            files: { written: [], changed: [] },
            config: {
                action: 'already',
                source: 'eslint.config.mjs',
                outdated: '0.3.0',
            },
        });
        expect(installer.calls).toEqual([]);
        expect(snapshot(cwd)).toEqual(before);
    });

    test('upgrades an older eslint-config-prettier when creating the config', async () => {
        const cwd = tsProject({
            devDependencies: {
                eslint: '^9.30.1',
                'typescript-eslint': '^8.74.0',
                [basic]: '^0.2.0',
                prettier: '^3',
                'eslint-config-prettier': '^9.1.0',
            },
        });
        const { result } = run(cwd);

        await expect(result).resolves.toMatchObject({
            installed: ['eslint-config-prettier@^10.1.1'],
            upgraded: ['eslint-config-prettier'],
            config: { action: 'created' },
        });
        expect(readJson(cwd, 'package.json').devDependencies).toMatchObject({
            'eslint-config-prettier': '^10.1.1',
        });
        expect(readText(cwd, 'eslint.config.mjs')).toBe(
            renderConfig({ sharedConfig: basic, prettier: true }),
        );
    });
});

describe('version stops (AC8)', () => {
    test('stops on ESLint 8 with nothing changed', async () => {
        const cwd = tsProject(
            { devDependencies: { eslint: '^8.57.0' } },
            { '.eslintrc.json': '{}' },
        );
        const before = snapshot(cwd);
        const { installer, result } = run(cwd);

        await expect(result).rejects.toThrow(
            'ESLint 8.57.0 is installed. Forge needs ESLint 9',
        );
        expect(installer.calls).toEqual([]);
        expect(snapshot(cwd)).toEqual(before);
    });

    test('stops on TypeScript 7', async () => {
        const cwd = createProject({
            manifest: { devDependencies: { typescript: '^7.0.2' } },
        });
        const before = snapshot(cwd);
        const { installer, result } = run(cwd);

        await expect(result).rejects.toThrow(ForgeError);
        expect(installer.calls).toEqual([]);
        expect(snapshot(cwd)).toEqual(before);
    });
});

describe('existing flat configs (AC9, AC10)', () => {
    test('leaves a config that already uses the shared config untouched', async () => {
        const cwd = tsProject(
            { devDependencies: { prettier: '^3' }, scripts: { lint: 'mine' } },
            { 'eslint.config.js': usesBasic },
        );

        ageFile(cwd, 'eslint.config.js');

        const mtime = mtimeOf(cwd, 'eslint.config.js');
        const { result } = run(cwd);

        await expect(result).resolves.toMatchObject({
            installed: [
                'eslint@^9.30.1',
                'typescript-eslint@^8.74.0',
                `${basic}@^0.2.0`,
            ],
            files: { written: [], changed: ['package.json'] },
            config: { action: 'already', source: 'eslint.config.js' },
            scripts: { added: ['lint:fix'], kept: ['lint'] },
        });
        expect(readText(cwd, 'eslint.config.js')).toBe(usesBasic);
        expect(mtimeOf(cwd, 'eslint.config.js')).toBe(mtime);
        expect(listFiles(cwd)).not.toContain('eslint.config.mjs');
    });

    test('uses the vue config an existing config already uses', async () => {
        const cwd = tsProject(
            {},
            {
                'eslint.config.mjs': `import vue from '${vue}';\nexport default [...vue];\n`,
            },
        );

        await expect(run(cwd).result).resolves.toMatchObject({
            sharedConfig: vue,
            installed: [
                'eslint@^9.30.1',
                'typescript-eslint@^8.74.0',
                `${vue}@^0.4.0`,
            ],
        });
    });

    test.each([
        [
            'a hand-written config',
            { 'eslint.config.js': 'export default [];\n' },
            ['eslint.config.js'],
            'handWritten',
        ],
        [
            'two configs',
            { 'eslint.config.js': usesBasic, 'eslint.config.ts': usesBasic },
            ['eslint.config.js', 'eslint.config.ts'],
            'multiple',
        ],
        [
            'the old shared config',
            {
                'eslint.config.mjs':
                    "import c from '@jakezneal/eslint-config';\n",
            },
            ['eslint.config.mjs'],
            'deprecatedShared',
        ],
    ] as const)(
        'leaves %s untouched and prints a snippet',
        async (_label, files, sources, reason) => {
            const cwd = tsProject(
                { devDependencies: { prettier: '^3' } },
                files,
            );
            const before = Object.fromEntries(
                Object.keys(files).map((name) => {
                    ageFile(cwd, name);

                    return [name, mtimeOf(cwd, name)];
                }),
            );
            const { result } = run(cwd);

            await expect(result).resolves.toMatchObject({
                installed: [
                    'eslint@^9.30.1',
                    'typescript-eslint@^8.74.0',
                    `${basic}@^0.2.0`,
                    'eslint-config-prettier@^10.1.1',
                ],
                files: { written: [], changed: ['package.json'] },
                config: {
                    action: 'manual',
                    sources,
                    reason,
                    snippet: `import basic from '${basic}';\nimport prettierConfig from 'eslint-config-prettier/flat';\n\n...basic,\nprettierConfig, // keep this last`,
                },
                scripts: { added: ['lint', 'lint:fix'] },
            });

            for (const [name, contents] of Object.entries(files)) {
                expect(readText(cwd, name)).toBe(contents);
                expect(mtimeOf(cwd, name)).toBe(before[name]);
            }

            expect(
                listFiles(cwd).filter((name) =>
                    name.startsWith('eslint.config'),
                ),
            ).toEqual(Object.keys(files).sort());
        },
    );

    test('leaves a symlinked config alone', async () => {
        const cwd = tsProject({}, { 'shared.mjs': usesBasic });

        symlinkSync(join(cwd, 'shared.mjs'), join(cwd, 'eslint.config.mjs'));

        await expect(run(cwd).result).resolves.toMatchObject({
            config: {
                action: 'manual',
                sources: ['eslint.config.mjs'],
                reason: 'notRegular',
                snippet: `import basic from '${basic}';\n\n...basic,`,
            },
            files: { written: [] },
        });
        expect(readText(cwd, 'shared.mjs')).toBe(usesBasic);
    });
});

describe('old-format configs (AC11)', () => {
    const legacyFiles = {
        '.eslintrc': '{}',
        '.eslintrc.js': 'module.exports = {};\n',
        '.eslintrc.cjs': 'module.exports = {};\n',
        '.eslintrc.yaml': 'root: true\n',
        '.eslintrc.yml': 'root: true\n',
        '.eslintrc.json': '{"root": true}',
        '.eslintignore': 'dist\n',
    };

    test('leaves every old-format file and the key alone, and still sets up', async () => {
        const cwd = tsProject(
            {
                devDependencies: { eslint: '^9.30.1' },
                eslintConfig: { root: true },
            },
            legacyFiles,
        );
        const times = Object.fromEntries(
            Object.keys(legacyFiles).map((name) => {
                ageFile(cwd, name);

                return [name, mtimeOf(cwd, name)];
            }),
        );
        const { result } = run(cwd);

        await expect(result).resolves.toMatchObject({
            config: { action: 'created' },
            legacy: [
                ...Object.keys(legacyFiles),
                'package.json (eslintConfig)',
            ],
            scripts: { added: ['lint', 'lint:fix'] },
        });

        for (const [name, contents] of Object.entries(legacyFiles)) {
            expect(readText(cwd, name)).toBe(contents);
            expect(mtimeOf(cwd, name)).toBe(times[name]);
        }

        const manifest = readJson(cwd, 'package.json');

        expect(manifest.eslintConfig).toEqual({ root: true });
        expect(manifest.scripts).toEqual(scripts);
    });
});

describe('package.json (AC12)', () => {
    test('keeps existing scripts and the file format', async () => {
        const manifest = {
            name: 'fixture',
            scripts: { lint: 'my lint', build: 'tsc' },
            devDependencies: {
                typescript: '^5',
                eslint: '^9.30.1',
                'typescript-eslint': '^8.74.0',
                [basic]: '^0.2.0',
            },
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
            scripts: { added: ['lint:fix'], kept: ['lint'] },
        });
        expect(installer.calls).toEqual([]);
        expect(readText(cwd, 'package.json')).toBe(
            serialiseManifest(
                {
                    ...manifest,
                    scripts: {
                        ...manifest.scripts,
                        'lint:fix': 'eslint . --fix',
                    },
                },
                format,
            ),
        );
    });

    test('leaves a scripts value that is not an object', async () => {
        const cwd = tsProject({ scripts: 'nope' });
        const { result } = run(cwd);

        await expect(result).resolves.toMatchObject({
            files: { changed: [] },
            scripts: { added: [], kept: ['lint', 'lint:fix'] },
        });
        expect(readJson(cwd, 'package.json').scripts).toBe('nope');
    });

    test('rechecks scripts against package.json after the install', async () => {
        const cwd = tsProject();
        const installer = fakeInstaller();
        const install: Installer = async (command, dir) => {
            await installer.install(command, dir);

            const path = join(dir, 'package.json');
            const manifest = readJson(dir, 'package.json');

            writeFileSync(
                path,
                JSON.stringify({ ...manifest, scripts: { lint: 'theirs' } }),
            );
        };

        await expect(addEslint({ cwd, install })).resolves.toMatchObject({
            scripts: { added: ['lint:fix'], kept: ['lint'] },
        });
        expect(readJson(cwd, 'package.json').scripts).toEqual({
            lint: 'theirs',
            'lint:fix': 'eslint . --fix',
        });
    });
});

describe('a second run (AC13)', () => {
    test('changes nothing on a project the first run set up, Prettier included', async () => {
        const cwd = tsProject();
        const first = fakeInstaller();

        await addPrettier({ cwd, install: first.install });
        await addEslint({ cwd, install: first.install });

        const before = snapshot(cwd);
        const { installer, result } = run(cwd);

        await expect(result).resolves.toEqual({
            packageManager: 'pnpm',
            sharedConfig: basic,
            installed: [],
            upgraded: [],
            files: { written: [], changed: [] },
            config: { action: 'already', source: 'eslint.config.mjs' },
            scripts: { added: [], kept: ['lint', 'lint:fix'] },
            legacy: [],
            prettier: true,
            typescriptInstalled: false,
        });
        expect(installer.calls).toEqual([]);
        expect(snapshot(cwd)).toEqual(before);
    });
});

describe('safety (AC14)', () => {
    test('stops before installing when package.json is a symlink', async () => {
        const cwd = createProject({ manifest: false });
        const target = createProject({
            lockfile: false,
            manifest: { devDependencies: { typescript: '^5' } },
        });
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
        const cwd = tsProject({}, { '.eslintrc.json': '{}' });
        const before = snapshot(cwd);

        await expect(
            addEslint({ cwd, install: failingInstaller }),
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
            (path: string) => symlinkSync(join(path, '..', 'gone.mjs'), path),
        ],
        ['a directory', (path: string) => mkdirSync(path)],
    ])(
        'stops without touching package.json when %s appears at eslint.config.mjs',
        async (_label, create) => {
            const cwd = tsProject();
            const installer = fakeInstaller();
            let afterInstall = '';
            const install: Installer = async (command, dir) => {
                await installer.install(command, dir);
                create(join(dir, 'eslint.config.mjs'));
                afterInstall = readText(dir, 'package.json');
            };

            await expect(addEslint({ cwd, install })).rejects.toThrow(
                new ForgeError(
                    `eslint.config.mjs already exists, so Forge didn't write it. Forge stopped after it installed eslint@^9.30.1, typescript-eslint@^8.74.0, ${basic}@^0.2.0. Re-run Forge to finish.`,
                ),
            );
            expect(readText(cwd, 'package.json')).toBe(afterInstall);
            expect(readJson(cwd, 'package.json')).not.toHaveProperty('scripts');
        },
    );
});

describe('confirmation (AC15)', () => {
    test('asks with the plan, and declining changes nothing', async () => {
        const cwd = tsProject({}, { '.eslintrc.json': '{}' });
        const before = snapshot(cwd);
        const confirm = vi.fn(() => false);
        const { installer, result } = run(cwd, { confirm });

        await expect(result).resolves.toEqual({
            packageManager: 'pnpm',
            sharedConfig: basic,
            installed: [],
            upgraded: [],
            files: { written: [], changed: [] },
            config: { action: 'declined' },
            scripts: { added: [], kept: [] },
            legacy: ['.eslintrc.json'],
            prettier: false,
            typescriptInstalled: false,
        });
        expect(confirm).toHaveBeenCalledWith(
            expect.objectContaining({
                destructive: false,
                config: { kind: 'create' },
            }),
        );
        expect(installer.calls).toEqual([]);
        expect(snapshot(cwd)).toEqual(before);
    });

    test("doesn't ask when there is nothing to do", async () => {
        const cwd = tsProject();

        await run(cwd).result;

        const confirm = vi.fn(() => true);

        await run(cwd, { confirm }).result;

        expect(confirm).not.toHaveBeenCalled();
    });

    test('applies the plan when confirmed', async () => {
        const cwd = tsProject();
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
            manifest: { devDependencies: { prettier: '^3' }, eslintConfig: {} },
            files: { '.eslintrc.json': '{}' },
        });

        await run(cwd).result;
        await run(cwd).result;

        expect(stdout).not.toHaveBeenCalled();
        expect(stderr).not.toHaveBeenCalled();
    });

    test('is exported from the package entry', async () => {
        const entry = await import('../src/index');

        expect(entry.addEslint).toBe(addEslint);
    });
});
