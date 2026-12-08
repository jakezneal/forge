import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { ForgeError } from '../src/errors';
import {
    CONFIG_FILES,
    ESLINT_FILES,
    detectConfig,
    eslintSources,
} from '../src/tools/oxlint/detect';
import { PACKAGES, spec } from '../src/tools/oxlint/packages';
import { SCRIPTS, planOxlint } from '../src/tools/oxlint/plan';
import { cleanupProjects, createProject, snapshot } from './helpers/project';

afterEach(cleanupProjects);

const shared = '@jakezneal/oxlint-config';
const usesShared = `import config from '${shared}';\nimport { defineConfig } from 'oxlint';\n\nexport default defineConfig({ extends: [config] });\n`;

const installedPackage = (cwd: string, name: string, version: string): void => {
    mkdirSync(join(cwd, 'node_modules', name), { recursive: true });
    writeFileSync(
        join(cwd, 'node_modules', name, 'package.json'),
        JSON.stringify({ name, version }),
    );
};

const project = (
    devDependencies: Record<string, string> = {},
    files: Record<string, string> = {},
    extra: Record<string, unknown> = {},
): string =>
    createProject({
        manifest: { type: 'module', devDependencies, ...extra },
        files,
    });

describe('constants', () => {
    test('lists the packages, ranges and scripts', () => {
        expect(PACKAGES).toEqual({
            oxlint: { range: '~1.97.0', minimum: '1.97.0', limit: '1.98.0' },
            [shared]: { range: '^0.2.0' },
        });
        expect(spec('oxlint')).toBe('oxlint@~1.97.0');
        expect(spec(shared)).toBe(`${shared}@^0.2.0`);
        expect(SCRIPTS).toEqual({
            lint: 'oxlint --deny-warnings',
            'lint:fix': 'oxlint --fix',
        });
    });

    test('lists the config and ESLint file names (AC9, AC11)', () => {
        expect(CONFIG_FILES).toEqual([
            '.oxlintrc.json',
            '.oxlintrc.jsonc',
            'oxlint.config.ts',
            'oxlint.config.mts',
        ]);
        expect(ESLINT_FILES).toEqual([
            'eslint.config.js',
            'eslint.config.mjs',
            'eslint.config.cjs',
            'eslint.config.ts',
            'eslint.config.mts',
            'eslint.config.cts',
            '.eslintrc',
            '.eslintrc.js',
            '.eslintrc.cjs',
            '.eslintrc.yaml',
            '.eslintrc.yml',
            '.eslintrc.json',
        ]);
    });
});

describe('a fresh project (AC4)', () => {
    test('installs both packages, creates the config and adds scripts', () => {
        const cwd = project();
        const before = snapshot(cwd);
        const plan = planOxlint(cwd);

        expect(plan).toEqual({
            cwd,
            packageManager: 'pnpm',
            packages: ['oxlint@~1.97.0', `${shared}@^0.2.0`],
            upgrades: [],
            install: {
                command: 'pnpm',
                args: [
                    'add',
                    '--save-dev',
                    'oxlint@~1.97.0',
                    `${shared}@^0.2.0`,
                ],
            },
            configFile: 'oxlint.config.ts',
            config: { kind: 'create' },
            scripts: { add: ['lint', 'lint:fix'], keep: [], custom: [] },
            eslint: [],
            destructive: false,
        });
        expect(snapshot(cwd)).toEqual(before);
    });

    test('adds --workspace-root in a pnpm workspace root', () => {
        const plan = planOxlint(
            project({}, { 'pnpm-workspace.yaml': 'packages: []\n' }),
        );

        expect(plan.install?.args).toEqual([
            'add',
            '--save-dev',
            '--workspace-root',
            'oxlint@~1.97.0',
            `${shared}@^0.2.0`,
        ]);
    });
});

describe('the config file name (AC5)', () => {
    test.each([
        ['"module"', { type: 'module' }, 'oxlint.config.ts'],
        ['"commonjs"', { type: 'commonjs' }, 'oxlint.config.mts'],
        ['no type', {}, 'oxlint.config.mts'],
        ['a number', { type: 1 }, 'oxlint.config.mts'],
    ])('%s gives the right name', (_label, manifest, expected) => {
        const cwd = createProject({ manifest });

        expect(planOxlint(cwd).configFile).toBe(expected);
    });

    test.each([
        ['TypeScript 7', { typescript: '^7.0.2' }],
        ['TypeScript 5', { typescript: '^5' }],
        ['no TypeScript', {}],
    ])('never installs or checks TypeScript (%s)', (_label, dependencies) => {
        const plan = planOxlint(project(dependencies));

        expect(plan.packages).toEqual(['oxlint@~1.97.0', `${shared}@^0.2.0`]);
        expect(plan.config).toEqual({ kind: 'create' });
    });
});

describe('installed packages and upgrades (AC7)', () => {
    test('installs nothing when both are declared', () => {
        const plan = planOxlint(
            project({ oxlint: '~1.97.0', [shared]: '^0.2.0' }),
        );

        expect(plan.packages).toEqual([]);
        expect(plan.upgrades).toEqual([]);
        expect(plan.install).toBeUndefined();
    });

    test('installs only the shared config when oxlint is declared', () => {
        const plan = planOxlint(project({ oxlint: '^1.97.0' }));

        expect(plan.packages).toEqual([`${shared}@^0.2.0`]);
        expect(plan.upgrades).toEqual([]);
    });

    test('installs only oxlint when the shared config is declared', () => {
        const plan = planOxlint(project({ [shared]: '^0.2.0' }));

        expect(plan.packages).toEqual(['oxlint@~1.97.0']);
    });

    test('counts packages declared in dependencies', () => {
        const cwd = createProject({
            manifest: { dependencies: { oxlint: '1.97.0', [shared]: '0.2.0' } },
        });

        expect(planOxlint(cwd).packages).toEqual([]);
    });

    test('upgrades an older declared oxlint', () => {
        const plan = planOxlint(project({ oxlint: '~1.96.0' }));

        expect(plan.packages).toEqual(['oxlint@~1.97.0', `${shared}@^0.2.0`]);
        expect(plan.upgrades).toEqual([{ name: 'oxlint', from: '1.96.0' }]);
    });

    test('uses the installed version over the declared range', () => {
        const cwd = project({ oxlint: '^1.97.0', [shared]: '^0.2.0' });

        installedPackage(cwd, 'oxlint', '1.50.0');

        const plan = planOxlint(cwd);

        expect(plan.packages).toEqual(['oxlint@~1.97.0']);
        expect(plan.upgrades).toEqual([{ name: 'oxlint', from: '1.50.0' }]);
    });

    test.each(['catalog:', 'workspace:*', '<2'])(
        "doesn't upgrade a range it can't read (%s)",
        (range) => {
            const plan = planOxlint(project({ oxlint: range }));

            expect(plan.upgrades).toEqual([]);
            expect(plan.packages).toEqual([`${shared}@^0.2.0`]);
        },
    );

    test('never upgrades or checks the shared config', () => {
        const cwd = project({ oxlint: '~1.97.0', [shared]: '^0.1.0' });

        installedPackage(cwd, shared, '9.0.0');

        const plan = planOxlint(cwd);

        expect(plan.packages).toEqual([]);
        expect(plan.upgrades).toEqual([]);
    });
});

describe('version stops (AC8)', () => {
    const stops = (
        dependencies: Record<string, string>,
        version: string,
        setup?: (cwd: string) => void,
    ) => {
        const cwd = project(dependencies);

        setup?.(cwd);

        const before = snapshot(cwd);

        expect(() => planOxlint(cwd)).toThrow(
            new ForgeError(
                `oxlint ${version} is installed. @jakezneal/oxlint-config supports oxlint 1.97 only, so Forge can't set it up here yet.`,
            ),
        );
        expect(snapshot(cwd)).toEqual(before);
    };

    test('a declared ^1.98.0', () => {
        stops({ oxlint: '^1.98.0' }, '1.98.0');
    });

    test('a declared 2.0.0', () => {
        stops({ oxlint: '2.0.0' }, '2.0.0');
    });

    test('an installed 1.98.1', () => {
        stops({ oxlint: '^1.97.0' }, '1.98.1', (cwd) =>
            installedPackage(cwd, 'oxlint', '1.98.1'),
        );
    });

    test('stops before checking package.json can be written', () => {
        const cwd = createProject({ manifest: false });
        const target = createProject({
            manifest: { devDependencies: { oxlint: '^1.98.0' } },
        });

        symlinkSync(join(target, 'package.json'), join(cwd, 'package.json'));

        expect(() => planOxlint(cwd)).toThrow('oxlint 1.98.0 is installed.');
    });

    test.each(['catalog:', 'workspace:*'])("doesn't stop on %s", (range) => {
        expect(() => planOxlint(project({ oxlint: range }))).not.toThrow();
    });

    test("doesn't check oxlint when it isn't declared", () => {
        const cwd = project();

        installedPackage(cwd, 'oxlint', '2.0.0');

        expect(planOxlint(cwd).packages).toEqual([
            'oxlint@~1.97.0',
            `${shared}@^0.2.0`,
        ]);
    });
});

describe('existing oxlint configs (AC9, AC10)', () => {
    test('finds nothing in a fresh project', () => {
        expect(detectConfig(project())).toEqual({ kind: 'none' });
    });

    test.each(['oxlint.config.ts', 'oxlint.config.mts'])(
        '%s that uses the shared config is already set up',
        (file) => {
            const cwd = project({}, { [file]: usesShared });

            expect(detectConfig(cwd)).toEqual({
                kind: 'already',
                source: file,
            });
            expect(planOxlint(cwd).config).toEqual({
                kind: 'already',
                source: file,
            });
        },
    );

    test.each([
        [
            'a hand-written config',
            { 'oxlint.config.ts': 'export default {};\n' },
            ['oxlint.config.ts'],
            'handWritten',
        ],
        [
            'a config using the future Vue package',
            {
                'oxlint.config.mts':
                    "import vue from '@jakezneal/oxlint-config-vue';\n",
            },
            ['oxlint.config.mts'],
            'handWritten',
        ],
        [
            '.oxlintrc.json',
            { '.oxlintrc.json': '{}' },
            ['.oxlintrc.json'],
            'json',
        ],
        [
            '.oxlintrc.jsonc that mentions the shared package',
            { '.oxlintrc.jsonc': `// ${shared}\n{}` },
            ['.oxlintrc.jsonc'],
            'json',
        ],
        [
            'a .ts and a .mts config',
            { 'oxlint.config.ts': usesShared, 'oxlint.config.mts': usesShared },
            ['oxlint.config.ts', 'oxlint.config.mts'],
            'multiple',
        ],
        [
            'a JSON and a TS config',
            { '.oxlintrc.json': '{}', 'oxlint.config.ts': usesShared },
            ['.oxlintrc.json', 'oxlint.config.ts'],
            'multiple',
        ],
    ] as const)('%s is manual', (_label, files, sources, reason) => {
        const cwd = project({}, files);
        const before = snapshot(cwd);

        expect(detectConfig(cwd)).toEqual({
            kind: 'manual',
            sources,
            reason,
        });
        expect(planOxlint(cwd).config).toEqual({
            kind: 'manual',
            sources,
            reason,
        });
        expect(snapshot(cwd)).toEqual(before);
    });

    test('a symlinked config is notRegular', () => {
        const cwd = project({}, { 'shared.ts': usesShared });

        symlinkSync(join(cwd, 'shared.ts'), join(cwd, 'oxlint.config.ts'));

        expect(detectConfig(cwd)).toEqual({
            kind: 'manual',
            sources: ['oxlint.config.ts'],
            reason: 'notRegular',
        });
    });

    test('a symlinked .oxlintrc.json is notRegular', () => {
        const cwd = project({}, { 'shared.json': '{}' });

        symlinkSync(join(cwd, 'shared.json'), join(cwd, '.oxlintrc.json'));

        expect(detectConfig(cwd)).toEqual({
            kind: 'manual',
            sources: ['.oxlintrc.json'],
            reason: 'notRegular',
        });
    });

    test('a directory is notRegular', () => {
        const cwd = project();

        mkdirSync(join(cwd, 'oxlint.config.mts'));

        expect(detectConfig(cwd)).toEqual({
            kind: 'manual',
            sources: ['oxlint.config.mts'],
            reason: 'notRegular',
        });
    });

    test('ignores configs outside the project root', () => {
        const cwd = project();

        mkdirSync(join(cwd, 'src'));
        writeFileSync(join(cwd, 'src', 'oxlint.config.ts'), usesShared);

        expect(detectConfig(cwd)).toEqual({ kind: 'none' });
    });
});

describe('ESLint alongside (AC11)', () => {
    test('lists every source in order', () => {
        const files = Object.fromEntries(
            ESLINT_FILES.map((file) => [file, '{}']),
        );
        const cwd = project({ eslint: '^9.30.1' }, files, {
            eslintConfig: {},
        });

        expect(planOxlint(cwd).eslint).toEqual([
            ...ESLINT_FILES,
            'package.json (eslintConfig)',
            'the eslint package',
        ]);
    });

    test('counts eslint in dependencies', () => {
        const cwd = createProject({
            manifest: { dependencies: { eslint: '^9' } },
        });

        expect(eslintSources(cwd, { dependencies: { eslint: '^9' } })).toEqual([
            'the eslint package',
        ]);
    });

    test("doesn't count .eslintignore alone", () => {
        expect(
            planOxlint(project({}, { '.eslintignore': 'dist\n' })).eslint,
        ).toEqual([]);
    });

    test("doesn't count eslint plugins", () => {
        expect(
            planOxlint(project({ 'eslint-plugin-vue': '^10' })).eslint,
        ).toEqual([]);
    });

    test('sets oxlint up the same way', () => {
        const plan = planOxlint(
            project({ eslint: '^9' }, { 'eslint.config.mjs': 'export {};\n' }),
        );

        expect(plan.packages).toEqual(['oxlint@~1.97.0', `${shared}@^0.2.0`]);
        expect(plan.config).toEqual({ kind: 'create' });
        expect(plan.eslint).toEqual([
            'eslint.config.mjs',
            'the eslint package',
        ]);
    });
});

describe('scripts (AC11, AC12)', () => {
    test.each([
        [
            'ESLint scripts',
            { lint: 'eslint .', 'lint:fix': 'eslint . --fix' },
            ['lint', 'lint:fix'],
        ],
        ['an oxlint lint', { lint: 'oxlint --deny-warnings' }, []],
        [
            "Forge's oxlint scripts",
            { lint: 'oxlint --deny-warnings', 'lint:fix': 'oxlint --fix' },
            [],
        ],
        ['a custom lint:fix', { 'lint:fix': 'eslint --fix' }, ['lint:fix']],
    ])(
        'marks kept scripts that are not oxlint as custom (%s)',
        (_label, scripts, custom) => {
            const plan = planOxlint(project({}, {}, { scripts }));

            expect(plan.scripts.keep).toEqual(Object.keys(scripts));
            expect(plan.scripts.custom).toEqual(custom);
        },
    );

    test('keeps both names when scripts is not an object', () => {
        const plan = planOxlint(project({}, {}, { scripts: 'nope' }));

        expect(plan.scripts).toEqual({
            add: [],
            keep: ['lint', 'lint:fix'],
            custom: ['lint', 'lint:fix'],
        });
    });
});

describe('safety (AC14)', () => {
    const symlinkedManifest = (manifest: Record<string, unknown>): string => {
        const cwd = createProject({ manifest: false });
        const target = createProject({ lockfile: false, manifest });

        symlinkSync(join(target, 'package.json'), join(cwd, 'package.json'));

        return cwd;
    };

    test('stops when package.json is a symlink and scripts are needed', () => {
        expect(() => planOxlint(symlinkedManifest({}))).toThrow(
            "package.json is a symlink or not a regular file, so Forge can't edit it safely. Nothing was changed.",
        );
    });

    test("doesn't stop when no scripts are needed", () => {
        const cwd = symlinkedManifest({
            scripts: { lint: 'x', 'lint:fix': 'y' },
        });

        expect(planOxlint(cwd).scripts.add).toEqual([]);
    });

    test('is never destructive', () => {
        for (const cwd of [
            project(),
            project({}, { '.oxlintrc.json': '{}' }),
            project({ eslint: '^9' }, { 'oxlint.config.ts': usesShared }),
        ]) {
            expect(planOxlint(cwd).destructive).toBe(false);
        }
    });
});
