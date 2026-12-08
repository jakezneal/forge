import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { ForgeError } from '../src/errors';
import {
    FLAT_FILES,
    LEGACY_FILES,
    LEGACY_KEY,
    detectConfig,
    legacySources,
} from '../src/tools/eslint/detect';
import { planEslint } from '../src/tools/eslint/plan';
import { cleanupProjects, createProject, snapshot } from './helpers/project';

afterEach(cleanupProjects);

const basic = '@jakezneal/eslint-config-basic';
const vue = '@jakezneal/eslint-config-vue';
const typescript = { typescript: '^5' };
const usesBasic = `import basic from '${basic}';\n\nexport default [...basic];\n`;

const installedPackage = (cwd: string, name: string, version: string): void => {
    mkdirSync(join(cwd, 'node_modules', name), { recursive: true });
    writeFileSync(
        join(cwd, 'node_modules', name, 'package.json'),
        JSON.stringify({ name, version }),
    );
};

const project = (
    devDependencies: Record<string, string> = typescript,
    files: Record<string, string> = {},
    extra: Record<string, unknown> = {},
): string => createProject({ manifest: { devDependencies, ...extra }, files });

describe('detection constants', () => {
    test('lists the flat and old-format files', () => {
        expect(FLAT_FILES).toEqual([
            'eslint.config.js',
            'eslint.config.mjs',
            'eslint.config.cjs',
            'eslint.config.ts',
            'eslint.config.mts',
            'eslint.config.cts',
        ]);
        expect(LEGACY_FILES).toEqual([
            '.eslintrc',
            '.eslintrc.js',
            '.eslintrc.cjs',
            '.eslintrc.yaml',
            '.eslintrc.yml',
            '.eslintrc.json',
            '.eslintignore',
        ]);
        expect(LEGACY_KEY).toBe('eslintConfig');
    });
});

describe('a fresh project (AC3, AC4)', () => {
    test('installs ESLint, typescript-eslint and the basic config, and adds scripts', () => {
        const cwd = project();
        const before = snapshot(cwd);
        const plan = planEslint(cwd);

        expect(plan).toEqual({
            cwd,
            packageManager: 'pnpm',
            sharedConfig: basic,
            packages: [
                'eslint@^9.30.1',
                'typescript-eslint@^8.74.0',
                `${basic}@^0.2.0`,
            ],
            upgrades: [],
            install: {
                command: 'pnpm',
                args: [
                    'add',
                    '--save-dev',
                    'eslint@^9.30.1',
                    'typescript-eslint@^8.74.0',
                    `${basic}@^0.2.0`,
                ],
            },
            prettier: false,
            typescriptMissing: false,
            config: { kind: 'create' },
            scripts: { add: ['lint', 'lint:fix'], keep: [] },
            legacy: [],
            destructive: false,
        });
        expect(snapshot(cwd)).toEqual(before);
    });

    test('installs TypeScript after typescript-eslint when it is missing', () => {
        const plan = planEslint(project({}));

        expect(plan.packages).toEqual([
            'eslint@^9.30.1',
            'typescript-eslint@^8.74.0',
            'typescript@~6.0.0',
            `${basic}@^0.2.0`,
        ]);
        expect(plan.typescriptMissing).toBe(true);
    });

    test('counts TypeScript in dependencies', () => {
        const cwd = createProject({
            manifest: { dependencies: { typescript: '^5' } },
        });

        expect(planEslint(cwd).typescriptMissing).toBe(false);
    });
});

describe('choosing the shared config (AC5)', () => {
    test.each([
        [
            'the vue config is declared',
            { [vue]: '^0.4.0', [basic]: '^0.2.0' },
            vue,
        ],
        [
            'only the basic config is declared',
            { [basic]: '^0.2.0', vue: '^3' },
            basic,
        ],
        ['vue is declared', { vue: '^3' }, vue],
        ['nuxt is declared', { nuxt: '^4' }, vue],
        ['nothing is declared', {}, basic],
    ])('when %s', (_label, dependencies, expected) => {
        const plan = planEslint(project({ ...typescript, ...dependencies }));

        expect(plan.sharedConfig).toBe(expected);
        expect(
            plan.packages.filter((spec) => spec.startsWith('@jakezneal/')),
        ).toHaveLength(Object.hasOwn(dependencies, expected) ? 0 : 1);
    });

    test('installs the vue config with its range', () => {
        expect(
            planEslint(project({ ...typescript, nuxt: '^4' })).packages,
        ).toEqual([
            'eslint@^9.30.1',
            'typescript-eslint@^8.74.0',
            `${vue}@^0.4.0`,
        ]);
    });

    test("an existing config's package wins", () => {
        const plan = planEslint(
            project(
                { ...typescript, vue: '^3' },
                { 'eslint.config.js': usesBasic },
            ),
        );

        expect(plan.sharedConfig).toBe(basic);
        expect(plan.packages).toEqual([
            'eslint@^9.30.1',
            'typescript-eslint@^8.74.0',
            `${basic}@^0.2.0`,
        ]);
    });
});

describe('Prettier (AC6)', () => {
    test('adds eslint-config-prettier last when Prettier is declared', () => {
        const plan = planEslint(project({ ...typescript, prettier: '^3' }));

        expect(plan.prettier).toBe(true);
        expect(plan.packages).toEqual([
            'eslint@^9.30.1',
            'typescript-eslint@^8.74.0',
            `${basic}@^0.2.0`,
            'eslint-config-prettier@^10.1.1',
        ]);
    });

    test('never adds it without Prettier', () => {
        const plan = planEslint(project());

        expect(plan.prettier).toBe(false);
        expect(plan.packages.join(' ')).not.toContain('eslint-config-prettier');
    });

    test('skips it when the existing config is already set up', () => {
        const plan = planEslint(
            project(
                { ...typescript, prettier: '^3' },
                { 'eslint.config.mjs': usesBasic },
            ),
        );

        expect(plan.packages).not.toContain('eslint-config-prettier@^10.1.1');
    });

    test('adds it for a hand-written config', () => {
        const plan = planEslint(
            project(
                { ...typescript, prettier: '^3' },
                { 'eslint.config.mjs': 'export default [];\n' },
            ),
        );

        expect(plan.packages).toContain('eslint-config-prettier@^10.1.1');
    });

    test.each([
        ['a new config', {}, 'create'],
        [
            'a hand-written config',
            { 'eslint.config.mjs': 'export default [];\n' },
            'manual',
        ],
    ] as const)(
        'upgrades an older eslint-config-prettier for %s',
        (_label, files, kind) => {
            const plan = planEslint(
                project(
                    {
                        ...typescript,
                        eslint: '^9.30.1',
                        'typescript-eslint': '^8.74.0',
                        [basic]: '^0.2.0',
                        prettier: '^3',
                        'eslint-config-prettier': '^9.1.0',
                    },
                    files,
                ),
            );

            expect(plan.config.kind).toBe(kind);
            expect(plan.packages).toEqual(['eslint-config-prettier@^10.1.1']);
            expect(plan.upgrades).toEqual([
                { name: 'eslint-config-prettier', from: '9.1.0' },
            ]);
        },
    );

    test('upgrades an installed eslint-config-prettier without /flat', () => {
        const cwd = project({
            ...typescript,
            [basic]: '^0.2.0',
            prettier: '^3',
            'eslint-config-prettier': '^10.1.0',
        });

        installedPackage(cwd, 'eslint-config-prettier', '10.1.0');

        expect(planEslint(cwd).upgrades).toEqual([
            { name: 'eslint-config-prettier', from: '10.1.0' },
        ]);
    });

    test("doesn't upgrade eslint-config-prettier for a config already set up", () => {
        const plan = planEslint(
            project(
                {
                    ...typescript,
                    prettier: '^3',
                    'eslint-config-prettier': '^9.1.0',
                },
                { 'eslint.config.mjs': usesBasic },
            ),
        );

        expect(plan.upgrades).toEqual([]);
        expect(plan.packages.join(' ')).not.toContain('eslint-config-prettier');
    });

    test("doesn't upgrade eslint-config-prettier without Prettier", () => {
        const plan = planEslint(
            project({ ...typescript, 'eslint-config-prettier': '^9.1.0' }),
        );

        expect(plan.upgrades).toEqual([]);
        expect(plan.packages.join(' ')).not.toContain('eslint-config-prettier');
    });
});

describe('installed packages and upgrades (AC7)', () => {
    test('installs nothing when everything is declared', () => {
        const plan = planEslint(
            project({
                ...typescript,
                eslint: '^9.30.1',
                'typescript-eslint': '^8.74.0',
                [basic]: '^0.2.0',
                prettier: '^3',
                'eslint-config-prettier': '^10.1.1',
            }),
        );

        expect(plan.packages).toEqual([]);
        expect(plan.install).toBeUndefined();
        expect(plan.upgrades).toEqual([]);
    });

    test('upgrades an older declared basic config', () => {
        const plan = planEslint(
            project({ ...typescript, eslint: '^9.0.0', [basic]: '^0.1.1' }),
        );

        expect(plan.packages).toEqual([
            'typescript-eslint@^8.74.0',
            `${basic}@^0.2.0`,
        ]);
        expect(plan.upgrades).toEqual([{ name: basic, from: '0.1.1' }]);
    });

    test('upgrades an older vue config', () => {
        const plan = planEslint(project({ ...typescript, [vue]: '^0.3.0' }));

        expect(plan.packages).toContain(`${vue}@^0.4.0`);
        expect(plan.upgrades).toEqual([{ name: vue, from: '0.3.0' }]);
    });

    test('uses the installed version over the declared range', () => {
        const cwd = project({ ...typescript, [basic]: '^0.2.0' });

        installedPackage(cwd, basic, '0.1.1');

        expect(planEslint(cwd).upgrades).toEqual([
            { name: basic, from: '0.1.1' },
        ]);
    });

    test("doesn't upgrade a range it can't read", () => {
        const plan = planEslint(
            project({ ...typescript, [basic]: 'catalog:' }),
        );

        expect(plan.upgrades).toEqual([]);
        expect(plan.packages).not.toContain(`${basic}@^0.2.0`);
    });

    test("doesn't upgrade a current config", () => {
        const plan = planEslint(project({ ...typescript, [basic]: '^0.2.3' }));

        expect(plan.upgrades).toEqual([]);
    });

    test.each([
        ['declared', basic, '^0.1.1', undefined, usesBasic, '0.1.1'],
        [
            'installed',
            vue,
            '^0.4.0',
            '0.3.0',
            `import vue from '${vue}';\n\nexport default [vue];\n`,
            '0.3.0',
        ],
    ] as const)(
        'keeps an older %s shared config that an existing config uses',
        (_label, name, range, installed, text, from) => {
            const cwd = project(
                {
                    ...typescript,
                    eslint: '^9.30.1',
                    'typescript-eslint': '^8.74.0',
                    [name]: range,
                },
                { 'eslint.config.js': text },
            );

            if (installed) {
                installedPackage(cwd, name, installed);
            }

            const plan = planEslint(cwd);

            expect(plan.upgrades).toEqual([]);
            expect(plan.packages).toEqual([]);
            expect(plan.install).toBeUndefined();
            expect(plan.config).toEqual({
                kind: 'already',
                source: 'eslint.config.js',
                sharedConfig: name,
                outdated: from,
            });
        },
    );

    test("doesn't mark a current shared config under an existing config as outdated", () => {
        const plan = planEslint(
            project(
                { ...typescript, [basic]: '^0.2.0' },
                { 'eslint.config.js': usesBasic },
            ),
        );

        expect(plan.config).toEqual({
            kind: 'already',
            source: 'eslint.config.js',
            sharedConfig: basic,
        });
    });
});

describe('version stops (AC8)', () => {
    const stops = (
        dependencies: Record<string, string>,
        message: string,
        setup?: (cwd: string) => void,
    ) => {
        const cwd = project(dependencies);

        setup?.(cwd);

        const before = snapshot(cwd);

        expect(() => planEslint(cwd)).toThrow(new ForgeError(message));
        expect(snapshot(cwd)).toEqual(before);
    };

    test('ESLint 8 installed', () => {
        stops(
            { ...typescript, eslint: '^9.0.0' },
            'ESLint 8.57.0 is installed. Forge needs ESLint 9, so upgrade ESLint and move to a flat config (eslint.config.*) first: https://eslint.org/docs/latest/use/configure/migration-guide',
            (cwd) => installedPackage(cwd, 'eslint', '8.57.0'),
        );
    });

    test('ESLint 8 declared', () => {
        stops(
            { ...typescript, eslint: '^8.0.0' },
            'ESLint 8.0.0 is installed. Forge needs ESLint 9, so upgrade ESLint and move to a flat config (eslint.config.*) first: https://eslint.org/docs/latest/use/configure/migration-guide',
        );
    });

    test('ESLint 10 declared', () => {
        stops(
            { ...typescript, eslint: '^10.0.0' },
            `ESLint 10.0.0 is installed. ${basic} supports ESLint 9 only, so Forge can't set it up here yet.`,
        );
    });

    test('names the vue config in the message', () => {
        stops(
            { ...typescript, vue: '^3', eslint: '^10.0.0' },
            `ESLint 10.0.0 is installed. ${vue} supports ESLint 9 only, so Forge can't set it up here yet.`,
        );
    });

    test.each(['^7.0.2', '^6.1.0', '4.8.3'])('TypeScript %s', (range) => {
        stops(
            { typescript: range },
            `TypeScript ${range.replace('^', '')} is installed. ${basic} supports TypeScript 4.8.4 to 6.0, so Forge can't set it up here yet.`,
        );
    });

    test.each(['4.8.4', '~6.0.3', '^5.9.3'])(
        'allows TypeScript %s',
        (range) => {
            expect(() =>
                planEslint(project({ typescript: range })),
            ).not.toThrow();
        },
    );

    test('typescript-eslint 7', () => {
        stops(
            { ...typescript, 'typescript-eslint': '^7.0.0' },
            `typescript-eslint 7.0.0 is installed. ${basic} needs typescript-eslint 8, so Forge can't set it up here yet.`,
        );
    });

    test.each(['catalog:', 'workspace:*', '<6'])(
        "doesn't stop on a range it can't read (%s)",
        (range) => {
            expect(() =>
                planEslint(
                    project({
                        eslint: range,
                        typescript: range,
                        'typescript-eslint': range,
                    }),
                ),
            ).not.toThrow();
        },
    );

    test("doesn't check a package that isn't declared", () => {
        const cwd = project();

        installedPackage(cwd, 'eslint', '8.57.0');

        expect(() => planEslint(cwd)).not.toThrow();
    });
});

describe('existing configs (AC9, AC10)', () => {
    test.each(FLAT_FILES)(
        'leaves %s alone when it already uses the shared config',
        (file) => {
            const cwd = project({}, { [file]: usesBasic });

            expect(detectConfig(cwd)).toEqual({
                kind: 'already',
                source: file,
                sharedConfig: basic,
            });
            expect(planEslint(cwd).config).toEqual({
                kind: 'already',
                source: file,
                sharedConfig: basic,
            });
        },
    );

    test('reads the vue config', () => {
        const cwd = project(
            {},
            { 'eslint.config.js': `import v from '${vue}';\n` },
        );

        expect(detectConfig(cwd)).toMatchObject({ sharedConfig: vue });
    });

    test('rejects a longer package name', () => {
        const cwd = project(
            {},
            {
                'eslint.config.mjs': `import b from '${basic}x';\n`,
            },
        );

        expect(detectConfig(cwd)).toEqual({
            kind: 'manual',
            sources: ['eslint.config.mjs'],
            reason: 'handWritten',
        });
    });

    test('treats @jakezneal/eslint-config as being replaced', () => {
        const cwd = project(
            {},
            {
                'eslint.config.js':
                    "import c from '@jakezneal/eslint-config';\n",
            },
        );

        expect(detectConfig(cwd)).toEqual({
            kind: 'manual',
            sources: ['eslint.config.js'],
            reason: 'deprecatedShared',
        });
    });

    test('a hand-written config', () => {
        const cwd = project({}, { 'eslint.config.ts': 'export default [];\n' });

        expect(planEslint(cwd).config).toEqual({
            kind: 'manual',
            sources: ['eslint.config.ts'],
            reason: 'handWritten',
        });
    });

    test('more than one config', () => {
        const cwd = project(
            {},
            {
                'eslint.config.mjs': usesBasic,
                'eslint.config.js': usesBasic,
            },
        );

        expect(detectConfig(cwd)).toEqual({
            kind: 'manual',
            sources: ['eslint.config.js', 'eslint.config.mjs'],
            reason: 'multiple',
        });
    });

    test('a symlinked config', () => {
        const cwd = project({}, { 'shared.mjs': usesBasic });

        symlinkSync(join(cwd, 'shared.mjs'), join(cwd, 'eslint.config.mjs'));

        expect(detectConfig(cwd)).toEqual({
            kind: 'manual',
            sources: ['eslint.config.mjs'],
            reason: 'notRegular',
        });
    });

    test('a dangling symlink', () => {
        const cwd = project();

        symlinkSync(join(cwd, 'missing.mjs'), join(cwd, 'eslint.config.mjs'));

        expect(detectConfig(cwd)).toMatchObject({ reason: 'notRegular' });
    });

    test('a directory', () => {
        const cwd = project();

        mkdirSync(join(cwd, 'eslint.config.js'));

        expect(detectConfig(cwd)).toMatchObject({ reason: 'notRegular' });
    });

    test('no config', () => {
        expect(detectConfig(project())).toEqual({ kind: 'none' });
    });
});

describe('old-format configs (AC11)', () => {
    test('lists the files in a fixed order, then the package.json key', () => {
        const cwd = project(
            {},
            {
                '.eslintignore': 'dist\n',
                '.eslintrc.json': '{}',
                '.eslintrc': '{}',
                '.eslintrc.yml': 'root: true\n',
            },
            { eslintConfig: { root: true } },
        );
        const expected = [
            '.eslintrc',
            '.eslintrc.yml',
            '.eslintrc.json',
            '.eslintignore',
            'package.json (eslintConfig)',
        ];

        expect(legacySources(cwd, { eslintConfig: { root: true } })).toEqual(
            expected,
        );
        expect(planEslint(cwd)).toMatchObject({
            legacy: expected,
            config: { kind: 'create' },
        });
    });

    test('lists nothing without old-format files', () => {
        expect(planEslint(project()).legacy).toEqual([]);
    });
});

describe('scripts (AC12)', () => {
    test('keeps existing scripts', () => {
        const plan = planEslint(project({}, {}, { scripts: { lint: 'x' } }));

        expect(plan.scripts).toEqual({ add: ['lint:fix'], keep: ['lint'] });
    });

    test('leaves a scripts value that is not an object', () => {
        const plan = planEslint(project({}, {}, { scripts: 'nope' }));

        expect(plan.scripts).toEqual({ add: [], keep: ['lint', 'lint:fix'] });
    });
});

describe('never destructive', () => {
    test.each([
        ['a fresh project', {}],
        [
            'a hand-written config',
            { 'eslint.config.js': 'export default [];\n' },
        ],
        ['an old config', { '.eslintrc.json': '{}' }],
    ])('for %s', (_label, files) => {
        expect(planEslint(project(typescript, files)).destructive).toBe(false);
    });
});

describe('a symlinked package.json (AC14)', () => {
    const linked = (
        manifest: Record<string, unknown>,
        files: Record<string, string> = {},
    ): string => {
        const cwd = createProject({ manifest: false, files });
        const target = createProject({ lockfile: false, manifest });

        symlinkSync(join(target, 'package.json'), join(cwd, 'package.json'));

        return cwd;
    };

    test('stops when scripts need adding', () => {
        const cwd = linked({ devDependencies: typescript });

        expect(() => planEslint(cwd)).toThrow(
            new ForgeError(
                "package.json is a symlink or not a regular file, so Forge can't edit it safely. Nothing was changed.",
            ),
        );
    });

    test("doesn't stop when no scripts need adding", () => {
        const cwd = linked({
            devDependencies: typescript,
            scripts: { lint: 'x', 'lint:fix': 'y' },
        });

        expect(planEslint(cwd).scripts.add).toEqual([]);
    });
});
