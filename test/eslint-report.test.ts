import { afterEach, describe, expect, test } from 'vitest';
import type { AddEslintResult } from '../src/tools/eslint';
import { planEslint } from '../src/tools/eslint/plan';
import { describePlan, reportResult } from '../src/tools/eslint/report';
import { cleanupProjects, createProject } from './helpers/project';

afterEach(cleanupProjects);

const basic = '@jakezneal/eslint-config-basic';
const vue = '@jakezneal/eslint-config-vue';

const base: AddEslintResult = {
    packageManager: 'pnpm',
    sharedConfig: basic,
    installed: [],
    upgraded: [],
    files: { written: [], changed: [] },
    config: { action: 'already', source: 'eslint.config.mjs' },
    scripts: { added: [], kept: ['lint', 'lint:fix'] },
    legacy: [],
    prettier: false,
    typescriptInstalled: false,
};

/** The old-format warnings, naming the config ESLint uses. */
const legacyWarningsFor = (config: string) => [
    {
        level: 'warn',
        text: `ESLint 9 doesn't read .eslintrc.json, so Forge left it alone. Move any rules you still need into ${config}, then delete it.`,
    },
    {
        level: 'warn',
        text: `ESLint 9 doesn't read .eslintignore, so Forge left it alone. Move its patterns into ${config} as ignores, then delete it.`,
    },
    {
        level: 'warn',
        text: `ESLint 9 doesn't read the eslintConfig key in package.json, so Forge left it alone. Move any rules you still need into ${config}, then remove the key.`,
    },
];

const legacyWarnings = legacyWarningsFor('eslint.config.mjs');

const legacy = [
    '.eslintrc.json',
    '.eslintignore',
    'package.json (eslintConfig)',
];

describe('describePlan', () => {
    test('lists every line that applies, in order', () => {
        const cwd = createProject({
            manifest: {
                devDependencies: { prettier: '^3', [basic]: '^0.1.1' },
                scripts: { lint: 'x' },
                eslintConfig: {},
            },
            files: { '.eslintrc.json': '{}', '.eslintignore': 'dist\n' },
        });

        expect(describePlan(planEslint(cwd))).toEqual([
            `Install with pnpm: eslint@^9.30.1, typescript-eslint@^8.74.0, typescript@~6.0.0, ${basic}@^0.2.0, eslint-config-prettier@^10.1.1`,
            `Upgrade ${basic} from 0.1.1 to ^0.2.0`,
            `Create eslint.config.mjs with ${basic}`,
            'Turn off rules that clash with Prettier (eslint-config-prettier)',
            'Add script: lint:fix',
            'Keep existing script: lint',
            "Leave .eslintrc.json alone (ESLint 9 doesn't read it)",
            "Leave .eslintignore alone (ESLint 9 doesn't read it)",
            "Leave the eslintConfig key in package.json alone (ESLint 9 doesn't read it)",
        ]);
    });

    test('lists both scripts to add', () => {
        const cwd = createProject({
            manifest: { devDependencies: { typescript: '^5' } },
        });

        expect(describePlan(planEslint(cwd))).toEqual([
            `Install with pnpm: eslint@^9.30.1, typescript-eslint@^8.74.0, ${basic}@^0.2.0`,
            `Create eslint.config.mjs with ${basic}`,
            'Add scripts: lint, lint:fix',
        ]);
    });

    test('lists an eslint-config-prettier upgrade', () => {
        const cwd = createProject({
            manifest: {
                devDependencies: {
                    typescript: '^5',
                    eslint: '^9.30.1',
                    'typescript-eslint': '^8.74.0',
                    [basic]: '^0.2.0',
                    prettier: '^3',
                    'eslint-config-prettier': '^9.1.0',
                },
                scripts: { lint: 'x', 'lint:fix': 'y' },
            },
        });

        expect(describePlan(planEslint(cwd))).toEqual([
            'Install with pnpm: eslint-config-prettier@^10.1.1',
            'Upgrade eslint-config-prettier from 9.1.0 to ^10.1.1',
            `Create eslint.config.mjs with ${basic}`,
            'Turn off rules that clash with Prettier (eslint-config-prettier)',
            'Keep existing scripts: lint, lint:fix',
        ]);
    });

    test("doesn't list an upgrade for an older shared config an existing config uses", () => {
        const cwd = createProject({
            manifest: {
                devDependencies: {
                    typescript: '^5',
                    eslint: '^9.30.1',
                    'typescript-eslint': '^8.74.0',
                    [vue]: '^0.3.0',
                },
            },
            files: {
                'eslint.config.mjs': `import vue from '${vue}';\n\nexport default [vue];\n`,
            },
        });

        expect(describePlan(planEslint(cwd))).toEqual([
            'Add scripts: lint, lint:fix',
        ]);
    });

    test("doesn't mention Prettier for an existing config", () => {
        const cwd = createProject({
            manifest: { devDependencies: { prettier: '^3', typescript: '^5' } },
            files: { 'eslint.config.js': 'export default [];\n' },
        });

        expect(describePlan(planEslint(cwd))).toEqual([
            `Install with pnpm: eslint@^9.30.1, typescript-eslint@^8.74.0, ${basic}@^0.2.0, eslint-config-prettier@^10.1.1`,
            'Add scripts: lint, lint:fix',
        ]);
    });
});

describe('reportResult', () => {
    test('a fresh setup', () => {
        expect(
            reportResult({
                ...base,
                installed: [
                    'eslint@^9.30.1',
                    'typescript-eslint@^8.74.0',
                    'typescript@~6.0.0',
                    `${basic}@^0.2.0`,
                ],
                files: {
                    written: ['eslint.config.mjs'],
                    changed: ['package.json'],
                },
                config: { action: 'created' },
                scripts: { added: ['lint', 'lint:fix'], kept: [] },
                legacy,
                typescriptInstalled: true,
            }),
        ).toEqual([
            {
                level: 'success',
                text: `Installed with pnpm: eslint@^9.30.1, typescript-eslint@^8.74.0, typescript@~6.0.0, ${basic}@^0.2.0`,
            },
            { level: 'success', text: 'Created eslint.config.mjs' },
            {
                level: 'info',
                text: `${basic} lints TypeScript files only (.ts, .tsx, .mts and .cts).`,
            },
            { level: 'success', text: 'Added scripts: lint, lint:fix' },
            ...legacyWarnings,
        ]);
    });

    test('says what the vue config lints when TypeScript was installed', () => {
        expect(
            reportResult({
                ...base,
                sharedConfig: vue,
                installed: ['typescript@~6.0.0'],
                typescriptInstalled: true,
            }),
        ).toContainEqual({
            level: 'info',
            text: `${vue} lints TypeScript and .vue files only.`,
        });
    });

    test("doesn't say what is linted when TypeScript was already there", () => {
        const messages = reportResult({
            ...base,
            installed: ['eslint@^9.30.1'],
            config: { action: 'created' },
        });

        expect(messages.map(({ text }) => text).join('\n')).not.toContain(
            'lints TypeScript',
        );
    });

    test('an existing config that already uses the shared config', () => {
        expect(
            reportResult({
                ...base,
                installed: ['eslint@^9.30.1'],
                scripts: { added: ['lint:fix'], kept: ['lint'] },
            }),
        ).toEqual([
            { level: 'success', text: 'Installed with pnpm: eslint@^9.30.1' },
            {
                level: 'info',
                text: `eslint.config.mjs already uses ${basic}`,
            },
            { level: 'success', text: 'Added script: lint:fix' },
            { level: 'info', text: 'Kept existing script: lint' },
        ]);
    });

    const snippet = `import basic from '${basic}';\n\n...basic,`;

    test.each([
        [
            'handWritten',
            ['eslint.config.js'],
            'eslint.config.js is hand-written, so Forge left it alone. Add this to its exported array:',
        ],
        [
            'multiple',
            ['eslint.config.js', 'eslint.config.mjs'],
            'Found more than one ESLint config (eslint.config.js, eslint.config.mjs), so Forge left them alone. Keep one and add this to its exported array:',
        ],
        [
            'notRegular',
            ['eslint.config.mjs'],
            "eslint.config.mjs isn't a regular file, so Forge left it alone. Add this to your ESLint config:",
        ],
        [
            'deprecatedShared',
            ['eslint.config.js'],
            'eslint.config.js uses @jakezneal/eslint-config, which is being replaced. Forge left it alone. Switch it to:',
        ],
    ] as const)('a %s config', (reason, sources, intro) => {
        expect(
            reportResult({
                ...base,
                config: {
                    action: 'manual',
                    sources: [...sources],
                    reason,
                    snippet,
                },
                scripts: { added: [], kept: ['lint', 'lint:fix'] },
            }),
        ).toEqual([
            { level: 'warn', text: `${intro}\n\n${snippet}` },
            { level: 'info', text: 'Kept existing scripts: lint, lint:fix' },
        ]);
    });

    test.each([
        [
            'an existing config that is too old',
            basic,
            'eslint.config.mjs',
            '0.1.1',
            `Forge kept ${basic} 0.1.1. To upgrade to ^0.2.0, change [basic] to [...basic] in eslint.config.mjs, then install ${basic}@^0.2.0.`,
        ],
        [
            'an existing vue config that is too old',
            vue,
            'eslint.config.js',
            '0.3.0',
            `Forge kept ${vue} 0.3.0. To upgrade to ^0.4.0, change [vue] to [...vue] in eslint.config.js, then install ${vue}@^0.4.0.`,
        ],
    ] as const)('%s', (_label, sharedConfig, source, outdated, advice) => {
        expect(
            reportResult({
                ...base,
                sharedConfig,
                installed: ['eslint@^9.30.1'],
                config: { action: 'already', source, outdated },
                scripts: { added: [], kept: ['lint', 'lint:fix'] },
            }),
        ).toEqual([
            { level: 'success', text: 'Installed with pnpm: eslint@^9.30.1' },
            {
                level: 'info',
                text: `${source} already uses ${sharedConfig}`,
            },
            { level: 'info', text: advice },
            { level: 'info', text: 'Kept existing scripts: lint, lint:fix' },
        ]);
    });

    test.each([
        [basic, 'eslint.config.mjs', '0.1.1', 'basic', '^0.2.0'],
        [vue, 'eslint.config.js', '0.3.0', 'vue', '^0.4.0'],
    ] as const)(
        "doesn't say what %s lints when Forge kept an older version",
        (sharedConfig, source, outdated, name, range) => {
            expect(
                reportResult({
                    ...base,
                    sharedConfig,
                    installed: [
                        'typescript-eslint@^8.74.0',
                        'typescript@~6.0.0',
                    ],
                    config: { action: 'already', source, outdated },
                    typescriptInstalled: true,
                }),
            ).toEqual([
                {
                    level: 'success',
                    text: 'Installed with pnpm: typescript-eslint@^8.74.0, typescript@~6.0.0',
                },
                {
                    level: 'info',
                    text: `${source} already uses ${sharedConfig}`,
                },
                {
                    level: 'info',
                    text: `Forge kept ${sharedConfig} ${outdated}. To upgrade to ${range}, change [${name}] to [...${name}] in ${source}, then install ${sharedConfig}@${range}.`,
                },
                {
                    level: 'info',
                    text: 'Kept existing scripts: lint, lint:fix',
                },
            ]);
        },
    );

    test('already set up with a shared config that is too old', () => {
        expect(
            reportResult({
                ...base,
                config: {
                    action: 'already',
                    source: 'eslint.config.mjs',
                    outdated: '0.1.1',
                },
                legacy: ['.eslintrc.json'],
            }),
        ).toEqual([
            { level: 'info', text: 'ESLint is already set up' },
            {
                level: 'info',
                text: `Forge kept ${basic} 0.1.1. To upgrade to ^0.2.0, change [basic] to [...basic] in eslint.config.mjs, then install ${basic}@^0.2.0.`,
            },
            ...legacyWarnings.slice(0, 1),
        ]);
    });

    test('already set up, with old-format warnings', () => {
        expect(reportResult({ ...base, legacy })).toEqual([
            { level: 'info', text: 'ESLint is already set up' },
            ...legacyWarnings,
        ]);
    });

    test.each<[string, AddEslintResult['config'], string]>([
        [
            'the existing config',
            { action: 'already', source: 'eslint.config.js' },
            'eslint.config.js',
        ],
        [
            'a single hand-written config',
            {
                action: 'manual',
                sources: ['eslint.config.cjs'],
                reason: 'handWritten',
                snippet: 'x',
            },
            'eslint.config.cjs',
        ],
        [
            'a config that is not a regular file',
            {
                action: 'manual',
                sources: ['eslint.config.js'],
                reason: 'notRegular',
                snippet: 'x',
            },
            'eslint.config.js',
        ],
        [
            'no single config when there are several',
            {
                action: 'manual',
                sources: ['eslint.config.js', 'eslint.config.mjs'],
                reason: 'multiple',
                snippet: 'x',
            },
            'your ESLint config',
        ],
    ])('old-format warnings name %s', (_label, config, target) => {
        const messages = reportResult({ ...base, config, legacy });

        expect(messages.slice(-3)).toEqual(legacyWarningsFor(target));
    });

    test('declined', () => {
        expect(
            reportResult({
                ...base,
                config: { action: 'declined' },
                legacy,
            }),
        ).toEqual([{ level: 'info', text: 'Left ESLint unchanged' }]);
    });
});
