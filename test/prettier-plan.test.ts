import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { ForgeError } from '../src/errors';
import { planPrettier } from '../src/tools/prettier/plan';
import { majorVersion } from '../src/tools/prettier/version';
import {
    cleanupProjects,
    createProject,
    snapshot,
    tempDir,
} from './helpers/project';

afterEach(cleanupProjects);

const shared = '@jakezneal/prettier-config';
const plugin = 'prettier-plugin-organize-imports';
const typescript = { devDependencies: { typescript: '^5' } };

const installedPrettier = (cwd: string, version: string): void => {
    mkdirSync(join(cwd, 'node_modules', 'prettier'), { recursive: true });
    writeFileSync(
        join(cwd, 'node_modules', 'prettier', 'package.json'),
        JSON.stringify({ name: 'prettier', version }),
    );
};

describe('a fresh project', () => {
    test('installs, creates the config and ignore file, and adds scripts (AC4)', () => {
        const cwd = createProject();
        const before = snapshot(cwd);
        const plan = planPrettier(cwd);

        expect(plan).toMatchObject({
            packageManager: 'pnpm',
            packages: ['prettier', shared],
            install: {
                command: 'pnpm',
                args: ['add', '--save-dev', 'prettier', shared],
            },
            plugins: [],
            config: { kind: 'create' },
            scripts: { add: ['format', 'format:check'], keep: [] },
            ignore: { kind: 'create' },
            destructive: false,
            needsManifestWrite: true,
        });
        expect(snapshot(cwd)).toEqual(before);
    });

    test.each([
        ['devDependencies', { devDependencies: { typescript: '^5' } }],
        ['dependencies', { dependencies: { typescript: '^5' } }],
    ])('adds the plugin when typescript is in %s (AC5)', (_label, deps) => {
        const plan = planPrettier(createProject({ manifest: deps }));

        expect(plan.packages).toEqual(['prettier', shared, plugin]);
        expect(plan.plugins).toEqual([plugin]);
    });

    test('never adds the plugin without TypeScript (AC5)', () => {
        const plan = planPrettier(createProject());

        expect(plan.packages).not.toContain(plugin);
        expect(plan.plugins).toEqual([]);
    });
});

describe('installs (AC7)', () => {
    test('skips packages that are already declared', () => {
        const plan = planPrettier(
            createProject({
                manifest: {
                    dependencies: { prettier: '^3.0.0' },
                    devDependencies: { typescript: '^5' },
                },
            }),
        );

        expect(plan.packages).toEqual([shared, plugin]);
    });

    test('runs no install when everything is declared', () => {
        const plan = planPrettier(
            createProject({
                manifest: {
                    devDependencies: { prettier: '^3.0.0', [shared]: '^0.3.0' },
                },
            }),
        );

        expect(plan.packages).toEqual([]);
        expect(plan.install).toBeUndefined();
    });

    test('adds --workspace-root at a pnpm workspace root', () => {
        const plan = planPrettier(
            createProject({ files: { 'pnpm-workspace.yaml': '' } }),
        );

        expect(plan.install?.args).toContain('--workspace-root');
    });
});

describe('scripts', () => {
    test('keeps existing scripts and adds the free name', () => {
        const plan = planPrettier(
            createProject({
                manifest: { scripts: { format: 'biome format' } },
            }),
        );

        expect(plan.scripts).toEqual({
            add: ['format:check'],
            keep: ['format'],
        });
        expect(plan.needsManifestWrite).toBe(true);
    });

    test('needs no manifest write when both scripts exist', () => {
        const plan = planPrettier(
            createProject({
                manifest: { scripts: { format: 'x', 'format:check': 'y' } },
            }),
        );

        expect(plan.scripts).toEqual({
            add: [],
            keep: ['format', 'format:check'],
        });
        expect(plan.needsManifestWrite).toBe(false);
    });
});

describe('data configs (AC10)', () => {
    test.each(['.prettierrc', '.prettierrc.json'])('migrates %s', (file) => {
        const plan = planPrettier(
            createProject({
                manifest: typescript,
                files: {
                    [file]: JSON.stringify({
                        $schema: 'https://json.schemastore.org/prettierrc',
                        semi: false,
                        printWidth: 100,
                        plugins: ['prettier-plugin-tailwindcss', plugin],
                    }),
                },
            }),
        );

        expect(plan.config).toEqual({
            kind: 'migrate',
            from: { kind: 'file', file },
            source: file,
            options: { semi: false, printWidth: 100 },
            overrides: ['semi', 'printWidth', 'plugins'],
        });
        expect(plan.plugins).toEqual([plugin, 'prettier-plugin-tailwindcss']);
        expect(plan.destructive).toBe(true);
    });

    test('migrates the prettier key in package.json', () => {
        const plan = planPrettier(
            createProject({ manifest: { prettier: { semi: false } } }),
        );

        expect(plan.config).toEqual({
            kind: 'migrate',
            from: { kind: 'package' },
            source: 'package.json',
            options: { semi: false },
            overrides: ['semi'],
        });
        expect(plan.needsManifestWrite).toBe(true);
        expect(plan.destructive).toBe(true);
    });

    test('keeps existing plugins without TypeScript', () => {
        const plan = planPrettier(
            createProject({
                files: {
                    '.prettierrc.json': '{"plugins":["prettier-plugin-x"]}',
                },
            }),
        );

        expect(plan.plugins).toEqual(['prettier-plugin-x']);
        expect(plan.packages).not.toContain(plugin);
    });
});

describe('configs that already use the shared config (AC11)', () => {
    test.each([
        [
            'prettier.config.mjs',
            `import c from '${shared}';\nexport default { ...c };\n`,
        ],
        ['.prettierrc', JSON.stringify(shared)],
        ['.prettierrc.json', JSON.stringify(shared)],
        ['.prettierrc.yaml', `"${shared}"\n`],
    ])('leaves %s alone', (file, contents) => {
        const plan = planPrettier(
            createProject({
                manifest: typescript,
                files: { [file]: contents },
            }),
        );

        expect(plan.config).toEqual({ kind: 'already', source: file });
        expect(plan.packages).toEqual(['prettier', shared]);
        expect(plan.destructive).toBe(false);
    });

    test('leaves a prettier string in package.json alone', () => {
        const plan = planPrettier(
            createProject({ manifest: { prettier: shared } }),
        );

        expect(plan.config).toEqual({
            kind: 'already',
            source: 'package.json',
        });
    });
});

describe('other configs are manual (AC12)', () => {
    test.each([
        ['prettier.config.js', 'export default { semi: false };\n'],
        ['prettier.config.ts', 'export default { semi: false };\n'],
        ['.prettierrc.mjs', 'export default {};\n'],
        ['.prettierrc.cjs', 'module.exports = {};\n'],
        ['.prettierrc.yaml', 'semi: false\n'],
        ['.prettierrc.yml', 'semi: false\n'],
        ['.prettierrc.toml', 'semi = false\n'],
        ['.prettierrc.json5', '{ semi: false }\n'],
        ['.prettierrc', 'semi: false\n'],
        ['.prettierrc', '"@vendor/prettier-config"'],
        ['.prettierrc.json', '[1, 2]'],
        ['.prettierrc.json', '{"plugins": "not-a-list"}'],
    ])('leaves %s (%s) alone', (file, contents) => {
        const plan = planPrettier(
            createProject({
                manifest: typescript,
                files: { [file]: contents },
            }),
        );

        expect(plan.config).toMatchObject({ kind: 'manual', sources: [file] });
        expect(plan.packages).toEqual(['prettier', shared, plugin]);
        expect(plan.plugins).toEqual([plugin]);
        expect(plan.scripts.add).toEqual(['format', 'format:check']);
        expect(plan.ignore).toEqual({ kind: 'create' });
        expect(plan.destructive).toBe(false);
    });

    test('a string reference to a different shared config in package.json', () => {
        const plan = planPrettier(
            createProject({
                manifest: { prettier: '@vendor/prettier-config' },
            }),
        );

        expect(plan.config).toMatchObject({
            kind: 'manual',
            sources: ['package.json'],
        });
    });

    test('more than one config source', () => {
        const plan = planPrettier(
            createProject({
                manifest: { prettier: { semi: false } },
                files: { '.prettierrc.json': '{"semi": false}' },
            }),
        );

        expect(plan.config).toEqual({
            kind: 'manual',
            sources: ['package.json', '.prettierrc.json'],
            reason: 'multiple',
        });
        expect(plan.destructive).toBe(false);
    });

    test('a symlinked data config', () => {
        const cwd = createProject({
            files: { 'real.json': '{"semi": false}' },
        });

        symlinkSync(join(cwd, 'real.json'), join(cwd, '.prettierrc.json'));

        expect(planPrettier(cwd).config).toMatchObject({
            kind: 'manual',
            sources: ['.prettierrc.json'],
            reason: 'notRegular',
        });
    });
});

describe('Prettier 2 or older (AC13)', () => {
    test('stops on an installed 2.8.8', () => {
        const cwd = createProject({
            manifest: { devDependencies: { prettier: '^3.0.0' } },
        });

        installedPrettier(cwd, '2.8.8');

        expect(() => planPrettier(cwd)).toThrow(ForgeError);
        expect(() => planPrettier(cwd)).toThrow(
            'Prettier 2.8.8 is installed. Forge needs Prettier 3 or later, so upgrade Prettier first.',
        );
    });

    test('stops on a declared ^2.0.0 with no installed copy', () => {
        const cwd = createProject({
            manifest: { devDependencies: { prettier: '^2.0.0' } },
        });

        expect(() => planPrettier(cwd)).toThrow(
            'Prettier 2.0.0 is installed. Forge needs Prettier 3 or later, so upgrade Prettier first.',
        );
    });

    test('the installed copy wins over the declared range', () => {
        const cwd = createProject({
            manifest: { devDependencies: { prettier: '^2.0.0' } },
        });

        installedPrettier(cwd, '3.6.2');

        expect(() => planPrettier(cwd)).not.toThrow();
    });

    test.each(['catalog:', 'workspace:*', 'latest'])(
        "doesn't stop on a declared %s it can't read",
        (range) => {
            const cwd = createProject({
                manifest: { devDependencies: { prettier: range } },
            });

            expect(() => planPrettier(cwd)).not.toThrow();
        },
    );

    test.each([
        ['2.8.8', 2],
        ['^2.0.0', 2],
        ['~1.19', 1],
        ['>=3', 3],
        ['v3.1.0', 3],
        ['3.x', 3],
        ['catalog:', undefined],
        ['*', undefined],
        ['<3', undefined],
    ])('reads the major of %s', (range, major) => {
        expect(majorVersion(range)?.major).toBe(major);
    });
});

describe('stops (AC3, AC15)', () => {
    test('without package.json', () => {
        const cwd = tempDir();

        expect(() => planPrettier(cwd)).toThrow(
            `No package.json in ${cwd}. Run Forge from the project root.`,
        );
        expect(snapshot(cwd)).toEqual({});
    });

    test('a symlinked package.json that needs a write', () => {
        const cwd = createProject({ manifest: false });
        const target = createProject({ lockfile: false });

        symlinkSync(join(target, 'package.json'), join(cwd, 'package.json'));

        expect(() => planPrettier(cwd)).toThrow(ForgeError);
        expect(() => planPrettier(cwd)).toThrow('package.json');
    });

    test("a symlinked package.json that doesn't need a write", () => {
        const cwd = createProject({
            manifest: false,
            files: {
                '.prettierignore':
                    'package-lock.json\npnpm-lock.yaml\nyarn.lock\nbun.lock\nbun.lockb\n',
                'prettier.config.mjs': `import c from '${shared}';\n`,
            },
        });
        const target = createProject({
            lockfile: false,
            manifest: {
                scripts: { format: 'x', 'format:check': 'y' },
            },
        });

        symlinkSync(join(target, 'package.json'), join(cwd, 'package.json'));

        expect(planPrettier(cwd).needsManifestWrite).toBe(false);
    });
});

describe('.prettierignore (AC9)', () => {
    test('appends missing lockfiles without making the plan destructive', () => {
        const plan = planPrettier(
            createProject({
                files: { '.prettierignore': 'dist\nyarn.lock\n' },
            }),
        );

        expect(plan.ignore).toEqual({
            kind: 'append',
            missing: [
                'package-lock.json',
                'pnpm-lock.yaml',
                'bun.lock',
                'bun.lockb',
            ],
        });
        expect(plan.destructive).toBe(false);
    });

    test('leaves a complete file unchanged', () => {
        const plan = planPrettier(
            createProject({
                files: {
                    '.prettierignore':
                        '/package-lock.json\n!pnpm-lock.yaml\nyarn.lock\nbun.lock\nbun.lockb',
                },
            }),
        );

        expect(plan.ignore).toEqual({ kind: 'unchanged' });
    });

    test('reports a symlink as not regular', () => {
        const cwd = createProject({ files: { target: 'dist\n' } });

        symlinkSync(join(cwd, 'target'), join(cwd, '.prettierignore'));

        expect(planPrettier(cwd).ignore).toEqual({ kind: 'notRegular' });
    });
});
