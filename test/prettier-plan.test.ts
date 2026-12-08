import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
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
const organizeImports = 'prettier-plugin-organize-imports';
const packagejson = 'prettier-plugin-packagejson';
const sortImports = '@ianvs/prettier-plugin-sort-imports';
const both = [packagejson, sortImports];
const typescript = { devDependencies: { typescript: '^5' } };

const installedPrettier = (cwd: string, version: string): void => {
    mkdirSync(join(cwd, 'node_modules', 'prettier'), { recursive: true });
    writeFileSync(
        join(cwd, 'node_modules', 'prettier', 'package.json'),
        JSON.stringify({ name: 'prettier', version }),
    );
};

/** A chooser that records each offer and gives back `answer`. */
const chooser = (answer: string[] = both) =>
    vi.fn((_offer: { name: string; installed: boolean }[]) => answer);

describe('a fresh project', () => {
    test('installs, creates the config and ignore file, and adds scripts (AC4)', async () => {
        const cwd = createProject();
        const before = snapshot(cwd);
        const plan = await planPrettier(cwd);

        expect(plan).toMatchObject({
            packageManager: 'pnpm',
            packages: ['prettier', shared, ...both],
            install: {
                command: 'pnpm',
                args: ['add', '--save-dev', 'prettier', shared, ...both],
            },
            plugins: both,
            offeredPlugins: [
                { name: packagejson, installed: false },
                { name: sortImports, installed: false },
            ],
            addedPlugins: both,
            config: { kind: 'create' },
            scripts: { add: ['format', 'format:check'], keep: [] },
            ignore: { kind: 'create' },
            destructive: false,
            needsManifestWrite: true,
        });
        expect(snapshot(cwd)).toEqual(before);
    });

    test.each([
        ['without TypeScript', {}],
        ['with TypeScript 5 in devDependencies', typescript],
        [
            'with TypeScript 5 in dependencies',
            { dependencies: { typescript: '^5' } },
        ],
        ['with TypeScript 7', { devDependencies: { typescript: '^7.0.2' } }],
    ])('offers the same plugins %s (AC2)', async (_label, manifest) => {
        const choose = chooser();
        const plan = await planPrettier(createProject({ manifest }), choose);

        expect(choose).toHaveBeenCalledTimes(1);
        expect(choose).toHaveBeenCalledWith([
            { name: packagejson, installed: false },
            { name: sortImports, installed: false },
        ]);
        expect(plan.packages).toEqual(['prettier', shared, ...both]);
        expect(plan.plugins).toEqual(both);
    });

    test('never adds organize-imports in a TypeScript project (AC2)', async () => {
        const plan = await planPrettier(
            createProject({ manifest: typescript }),
        );

        expect(plan.packages).not.toContain(organizeImports);
        expect(plan.plugins).not.toContain(organizeImports);
    });
});

describe('the plugin choice', () => {
    test('installs and lists the chosen plugins in offer order (AC3)', async () => {
        const plan = await planPrettier(
            createProject(),
            chooser([sortImports, 'prettier-plugin-x', packagejson]),
        );

        expect(plan.packages).toEqual(['prettier', shared, ...both]);
        expect(plan.plugins).toEqual(both);
        expect(plan.addedPlugins).toEqual(both);
    });

    test.each([
        [packagejson, [packagejson]],
        [sortImports, [sortImports]],
    ])(
        'adds only %s when the other is unticked (AC3)',
        async (_label, answer) => {
            const plan = await planPrettier(createProject(), chooser(answer));

            expect(plan.packages).toEqual(['prettier', shared, ...answer]);
            expect(plan.plugins).toEqual(answer);
            expect(plan.addedPlugins).toEqual(answer);
        },
    );

    test('adds no plugins when both are unticked (AC4)', async () => {
        const plan = await planPrettier(createProject(), chooser([]));

        expect(plan).toMatchObject({
            packages: ['prettier', shared],
            plugins: [],
            addedPlugins: [],
            config: { kind: 'create' },
            scripts: { add: ['format', 'format:check'], keep: [] },
            ignore: { kind: 'create' },
        });
    });

    test('accepts a chooser that returns a promise (AC11)', async () => {
        const plan = await planPrettier(createProject(), async () => [
            packagejson,
        ]);

        expect(plan.plugins).toEqual([packagejson]);
    });

    test("can't add a name by changing the offer it is given (AC11)", async () => {
        const plan = await planPrettier(createProject(), (offer) => {
            offer.push({
                name: 'evil' as typeof packagejson,
                installed: false,
            });

            return ['evil', sortImports];
        });

        expect(plan.offeredPlugins.map(({ name }) => name)).toEqual(both);
        expect(plan.packages).toEqual(['prettier', shared, sortImports]);
        expect(plan.plugins).toEqual([sortImports]);
    });

    test('marks a declared plugin as installed and configures it without reinstalling (AC6)', async () => {
        const choose = chooser();
        const plan = await planPrettier(
            createProject({
                manifest: { devDependencies: { [packagejson]: '^3.0.0' } },
            }),
            choose,
        );

        expect(choose).toHaveBeenCalledWith([
            { name: packagejson, installed: true },
            { name: sortImports, installed: false },
        ]);
        expect(plan.packages).toEqual(['prettier', shared, sortImports]);
        expect(plan.plugins).toEqual(both);
    });

    test("doesn't reference a declared plugin that is unticked (AC6)", async () => {
        const plan = await planPrettier(
            createProject({
                manifest: { dependencies: { [sortImports]: '^4.0.0' } },
            }),
            chooser([packagejson]),
        );

        expect(plan.packages).toEqual(['prettier', shared, packagejson]);
        expect(plan.plugins).toEqual([packagejson]);
    });
});

describe('installs (AC7)', () => {
    test('skips packages that are already declared', async () => {
        const plan = await planPrettier(
            createProject({
                manifest: {
                    dependencies: { prettier: '^3.0.0' },
                    devDependencies: { typescript: '^5' },
                },
            }),
        );

        expect(plan.packages).toEqual([shared, ...both]);
    });

    test('runs no install when everything is declared', async () => {
        const plan = await planPrettier(
            createProject({
                manifest: {
                    devDependencies: {
                        prettier: '^3.0.0',
                        [shared]: '^0.3.0',
                        [packagejson]: '^3.0.0',
                        [sortImports]: '^4.0.0',
                    },
                },
            }),
        );

        expect(plan.packages).toEqual([]);
        expect(plan.install).toBeUndefined();
    });

    test('adds --workspace-root at a pnpm workspace root', async () => {
        const plan = await planPrettier(
            createProject({ files: { 'pnpm-workspace.yaml': '' } }),
        );

        expect(plan.install?.args).toContain('--workspace-root');
    });
});

describe('scripts', () => {
    test('keeps existing scripts and adds the free name', async () => {
        const plan = await planPrettier(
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

    test('needs no manifest write when both scripts exist', async () => {
        const plan = await planPrettier(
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
    test.each(['.prettierrc', '.prettierrc.json'])(
        'migrates %s',
        async (file) => {
            const plan = await planPrettier(
                createProject({
                    manifest: typescript,
                    files: {
                        [file]: JSON.stringify({
                            $schema: 'https://json.schemastore.org/prettierrc',
                            semi: false,
                            printWidth: 100,
                            plugins: ['prettier-plugin-tailwindcss'],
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
            expect(plan.plugins).toEqual([
                ...both,
                'prettier-plugin-tailwindcss',
            ]);
            expect(plan.destructive).toBe(true);
        },
    );

    test('migrates the prettier key in package.json', async () => {
        const plan = await planPrettier(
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

    test('keeps existing plugins after the chosen ones, without duplicates (AC3)', async () => {
        const plan = await planPrettier(
            createProject({
                files: {
                    '.prettierrc.json': '{"plugins":["prettier-plugin-x"]}',
                },
            }),
        );

        expect(plan.plugins).toEqual([...both, 'prettier-plugin-x']);
        expect(plan.packages).not.toContain(organizeImports);
    });

    test('keeps only the existing plugins when both are unticked (AC4)', async () => {
        const plan = await planPrettier(
            createProject({
                files: {
                    '.prettierrc.json': '{"plugins":["prettier-plugin-x"]}',
                },
            }),
            chooser([]),
        );

        expect(plan.plugins).toEqual(['prettier-plugin-x']);
        expect(plan.packages).toEqual(['prettier', shared]);
        expect(plan.addedPlugins).toEqual([]);
    });

    test("doesn't offer packagejson when the config lists it, and keeps it (AC7)", async () => {
        const choose = chooser([sortImports]);
        const plan = await planPrettier(
            createProject({
                files: {
                    '.prettierrc.json': JSON.stringify({
                        plugins: [packagejson],
                    }),
                },
            }),
            choose,
        );

        expect(choose).toHaveBeenCalledWith([
            { name: sortImports, installed: false },
        ]);
        expect(plan.plugins).toEqual([sortImports, packagejson]);
        expect(plan.packages).toEqual(['prettier', shared, sortImports]);
        expect(plan.config).toMatchObject({
            overrides: ['plugins'],
        });
    });

    test.each([
        organizeImports,
        '@trivago/prettier-plugin-sort-imports',
        'prettier-plugin-sort-imports',
        sortImports,
    ])(
        "doesn't offer sort-imports when the config lists %s, and keeps it (AC7)",
        async (sorter) => {
            const choose = chooser();
            const plan = await planPrettier(
                createProject({
                    manifest: { devDependencies: { typescript: '^5' } },
                    files: {
                        '.prettierrc': JSON.stringify({ plugins: [sorter] }),
                    },
                }),
                choose,
            );

            expect(choose).toHaveBeenCalledWith([
                { name: packagejson, installed: false },
            ]);
            expect(plan.plugins).toEqual([packagejson, sorter]);
            expect(plan.packages).toEqual(['prettier', shared, packagejson]);
        },
    );

    test('asks nothing when the config lists both kinds (AC7)', async () => {
        const choose = chooser();
        const plan = await planPrettier(
            createProject({
                manifest: {
                    prettier: { plugins: [organizeImports, packagejson] },
                },
            }),
            choose,
        );

        expect(choose).not.toHaveBeenCalled();
        expect(plan.offeredPlugins).toEqual([]);
        expect(plan.addedPlugins).toEqual([]);
        expect(plan.plugins).toEqual([organizeImports, packagejson]);
        expect(plan.packages).toEqual(['prettier', shared]);
        expect(plan.config).toMatchObject({
            kind: 'migrate',
            overrides: ['plugins'],
        });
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
    ])('leaves %s alone and asks nothing (AC8)', async (file, contents) => {
        const choose = chooser();
        const plan = await planPrettier(
            createProject({
                manifest: typescript,
                files: { [file]: contents },
            }),
            choose,
        );

        expect(plan.config).toEqual({ kind: 'already', source: file });
        expect(plan.packages).toEqual(['prettier', shared]);
        expect(plan.plugins).toEqual([]);
        expect(plan.offeredPlugins).toEqual([]);
        expect(plan.addedPlugins).toEqual([]);
        expect(plan.destructive).toBe(false);
        expect(choose).not.toHaveBeenCalled();
    });

    test('leaves a prettier string in package.json alone', async () => {
        const plan = await planPrettier(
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
    ])('leaves %s (%s) alone', async (file, contents) => {
        const choose = chooser();
        const plan = await planPrettier(
            createProject({
                manifest: typescript,
                files: { [file]: contents },
            }),
            choose,
        );

        expect(plan.config).toMatchObject({ kind: 'manual', sources: [file] });
        expect(choose).toHaveBeenCalledTimes(1);
        expect(plan.packages).toEqual(['prettier', shared, ...both]);
        expect(plan.plugins).toEqual(both);
        expect(plan.scripts.add).toEqual(['format', 'format:check']);
        expect(plan.ignore).toEqual({ kind: 'create' });
        expect(plan.destructive).toBe(false);
    });

    test('lists only the chosen plugins for the snippet (AC9)', async () => {
        const plan = await planPrettier(
            createProject({
                files: { 'prettier.config.js': 'export default {};\n' },
            }),
            chooser([sortImports]),
        );

        expect(plan.packages).toEqual(['prettier', shared, sortImports]);
        expect(plan.plugins).toEqual([sortImports]);
    });

    test('offers packagejson only when the config mentions an import sorter (AC9)', async () => {
        const choose = chooser();
        const plan = await planPrettier(
            createProject({
                files: {
                    'prettier.config.js': `export default { plugins: ['${organizeImports}'] };\n`,
                },
            }),
            choose,
        );

        expect(choose).toHaveBeenCalledWith([
            { name: packagejson, installed: false },
        ]);
        expect(plan.plugins).toEqual([packagejson]);
        expect(plan.packages).toEqual(['prettier', shared, packagejson]);
    });

    test('reads every source when there is more than one (AC9)', async () => {
        const choose = chooser();
        const plan = await planPrettier(
            createProject({
                manifest: { prettier: { plugins: [packagejson] } },
                files: {
                    '.prettierrc.yaml': `plugins:\n  - ${sortImports}\n`,
                },
            }),
            choose,
        );

        expect(plan.config).toMatchObject({ reason: 'multiple' });
        expect(choose).not.toHaveBeenCalled();
        expect(plan.offeredPlugins).toEqual([]);
        expect(plan.plugins).toEqual([]);
        expect(plan.packages).toEqual(['prettier', shared]);
    });

    test("doesn't read a symlinked config (AC9)", async () => {
        const cwd = createProject({
            files: {
                'real.js': `export default { plugins: ['${packagejson}'] };\n`,
            },
        });

        symlinkSync(join(cwd, 'real.js'), join(cwd, 'prettier.config.js'));

        const choose = chooser();
        const plan = await planPrettier(cwd, choose);

        expect(plan.config).toMatchObject({ reason: 'notRegular' });
        expect(choose).toHaveBeenCalledWith([
            { name: packagejson, installed: false },
            { name: sortImports, installed: false },
        ]);
    });

    const settled = {
        prettier: '^3.0.0',
        [shared]: '^0.3.0',
        [packagejson]: '^3.0.0',
        [sortImports]: '^4.0.0',
    };
    const settledFiles = {
        'prettier.config.js': 'export default { semi: false };\n',
        '.prettierignore':
            'package-lock.json\npnpm-lock.yaml\nyarn.lock\nbun.lock\nbun.lockb\n',
    };

    test("doesn't ask when every plugin is declared and nothing else changes (AC9)", async () => {
        const choose = chooser([]);
        const plan = await planPrettier(
            createProject({
                manifest: {
                    devDependencies: settled,
                    scripts: { format: 'x', 'format:check': 'y' },
                },
                files: settledFiles,
            }),
            choose,
        );

        expect(choose).not.toHaveBeenCalled();
        expect(plan.packages).toEqual([]);
        expect(plan.plugins).toEqual(both);
        expect(plan.addedPlugins).toEqual(both);
    });

    test.each([
        [
            'prettier is missing',
            { devDependencies: { ...settled, prettier: undefined } },
            settledFiles,
        ],
        [
            'a script is added',
            { devDependencies: settled, scripts: { format: 'x' } },
            settledFiles,
        ],
        [
            '.prettierignore is created',
            {
                devDependencies: settled,
                scripts: { format: 'x', 'format:check': 'y' },
            },
            { 'prettier.config.js': 'export default {};\n' },
        ],
        [
            '.prettierignore is appended to',
            {
                devDependencies: settled,
                scripts: { format: 'x', 'format:check': 'y' },
            },
            { ...settledFiles, '.prettierignore': 'dist\n' },
        ],
    ])(
        'asks when every plugin is declared but %s (AC9)',
        async (_label, manifest, files) => {
            const choose = chooser([]);
            const plan = await planPrettier(
                createProject({
                    manifest: JSON.parse(JSON.stringify(manifest)) as Record<
                        string,
                        unknown
                    >,
                    files,
                }),
                choose,
            );

            expect(choose).toHaveBeenCalledWith([
                { name: packagejson, installed: true },
                { name: sortImports, installed: true },
            ]);
            expect(plan.plugins).toEqual([]);
        },
    );

    test('a string reference to a different shared config in package.json', async () => {
        const plan = await planPrettier(
            createProject({
                manifest: { prettier: '@vendor/prettier-config' },
            }),
        );

        expect(plan.config).toMatchObject({
            kind: 'manual',
            sources: ['package.json'],
        });
    });

    test('more than one config source', async () => {
        const plan = await planPrettier(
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

    test('a symlinked data config', async () => {
        const cwd = createProject({
            files: { 'real.json': '{"semi": false}' },
        });

        symlinkSync(join(cwd, 'real.json'), join(cwd, '.prettierrc.json'));

        expect((await planPrettier(cwd)).config).toMatchObject({
            kind: 'manual',
            sources: ['.prettierrc.json'],
            reason: 'notRegular',
        });
    });
});

describe('Prettier 2 or older (AC13)', () => {
    test('stops on an installed 2.8.8', async () => {
        const cwd = createProject({
            manifest: { devDependencies: { prettier: '^3.0.0' } },
        });

        installedPrettier(cwd, '2.8.8');

        await expect(planPrettier(cwd)).rejects.toThrow(ForgeError);
        await expect(planPrettier(cwd)).rejects.toThrow(
            'Prettier 2.8.8 is installed. Forge needs Prettier 3 or later, so upgrade Prettier first.',
        );
    });

    test('stops on a declared ^2.0.0 with no installed copy', async () => {
        const cwd = createProject({
            manifest: { devDependencies: { prettier: '^2.0.0' } },
        });

        await expect(planPrettier(cwd)).rejects.toThrow(
            'Prettier 2.0.0 is installed. Forge needs Prettier 3 or later, so upgrade Prettier first.',
        );
    });

    test('stops before asking about plugins (AC1)', async () => {
        const cwd = createProject({
            manifest: { devDependencies: { prettier: '^2.0.0' } },
        });
        const choose = chooser();

        await expect(planPrettier(cwd, choose)).rejects.toThrow(
            'Prettier 2.0.0 is installed.',
        );
        expect(choose).not.toHaveBeenCalled();
    });

    test('the installed copy wins over the declared range', async () => {
        const cwd = createProject({
            manifest: { devDependencies: { prettier: '^2.0.0' } },
        });

        installedPrettier(cwd, '3.6.2');

        await expect(planPrettier(cwd)).resolves.toBeDefined();
    });

    test.each(['catalog:', 'workspace:*', 'latest'])(
        "doesn't stop on a declared %s it can't read",
        async (range) => {
            const cwd = createProject({
                manifest: { devDependencies: { prettier: range } },
            });

            await expect(planPrettier(cwd)).resolves.toBeDefined();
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
    test('without package.json', async () => {
        const cwd = tempDir();

        await expect(planPrettier(cwd)).rejects.toThrow(
            `No package.json in ${cwd}. Run Forge from the project root.`,
        );
        expect(snapshot(cwd)).toEqual({});
    });

    test('a symlinked package.json that needs a write', async () => {
        const cwd = createProject({ manifest: false });
        const target = createProject({ lockfile: false });

        symlinkSync(join(target, 'package.json'), join(cwd, 'package.json'));

        await expect(planPrettier(cwd)).rejects.toThrow(ForgeError);
        await expect(planPrettier(cwd)).rejects.toThrow('package.json');
    });

    test.each([
        ['without package.json', () => tempDir()],
        [
            'with a symlinked package.json that needs a write',
            () => {
                const cwd = createProject({ manifest: false });
                const target = createProject({ lockfile: false });

                symlinkSync(
                    join(target, 'package.json'),
                    join(cwd, 'package.json'),
                );

                return cwd;
            },
        ],
        [
            'with an invalid package.json',
            () =>
                createProject({
                    manifest: false,
                    files: { 'package.json': '[]' },
                }),
        ],
    ])('stops before asking about plugins %s (AC1)', async (_label, make) => {
        const choose = chooser();

        await expect(planPrettier(make(), choose)).rejects.toThrow(ForgeError);
        expect(choose).not.toHaveBeenCalled();
    });

    test("a symlinked package.json that doesn't need a write", async () => {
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

        expect((await planPrettier(cwd)).needsManifestWrite).toBe(false);
    });
});

describe('.prettierignore (AC9)', () => {
    test('appends missing lockfiles without making the plan destructive', async () => {
        const plan = await planPrettier(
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

    test('leaves a complete file unchanged', async () => {
        const plan = await planPrettier(
            createProject({
                files: {
                    '.prettierignore':
                        '/package-lock.json\n!pnpm-lock.yaml\nyarn.lock\nbun.lock\nbun.lockb',
                },
            }),
        );

        expect(plan.ignore).toEqual({ kind: 'unchanged' });
    });

    test('reports a symlink as not regular', async () => {
        const cwd = createProject({ files: { target: 'dist\n' } });

        symlinkSync(join(cwd, 'target'), join(cwd, '.prettierignore'));

        expect((await planPrettier(cwd)).ignore).toEqual({
            kind: 'notRegular',
        });
    });
});
