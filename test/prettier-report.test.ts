import { afterEach, describe, expect, test } from 'vitest';
import type { AddPrettierResult } from '../src/tools/prettier';
import { planPrettier } from '../src/tools/prettier/plan';
import { describePlan, reportResult } from '../src/tools/prettier/report';
import { cleanupProjects, createProject } from './helpers/project';

afterEach(cleanupProjects);

const base: AddPrettierResult = {
    packageManager: 'pnpm',
    installed: [],
    files: { written: [], changed: [], removed: [] },
    config: { action: 'already', source: 'prettier.config.mjs' },
    ignore: { action: 'unchanged' },
    scripts: { added: [], kept: ['format', 'format:check'] },
    overrides: [],
    plugins: [],
};

const packagejson = 'prettier-plugin-packagejson';
const sortImports = '@ianvs/prettier-plugin-sort-imports';

describe('describePlan', () => {
    test('lists every line that applies, in order', async () => {
        const cwd = createProject({
            manifest: {
                devDependencies: { typescript: '^5' },
                scripts: { format: 'x' },
            },
            files: {
                '.prettierrc.json': '{"semi": false, "printWidth": 100}',
                '.prettierignore': 'yarn.lock\nbun.lock\nbun.lockb\n',
            },
        });

        expect(describePlan(await planPrettier(cwd))).toEqual([
            'Install with pnpm: prettier, @jakezneal/prettier-config, prettier-plugin-packagejson, @ianvs/prettier-plugin-sort-imports',
            'Create prettier.config.mjs',
            'Add plugins: prettier-plugin-packagejson, @ianvs/prettier-plugin-sort-imports',
            'Move options from .prettierrc.json into prettier.config.mjs: semi, printWidth',
            'Delete .prettierrc.json',
            'Add script: format:check',
            'Keep existing script: format',
            'Add to .prettierignore: package-lock.json, pnpm-lock.yaml',
        ]);
    });

    test('names the package.json key and a new ignore file', async () => {
        const cwd = createProject({ manifest: { prettier: { semi: false } } });

        expect(
            describePlan(await planPrettier(cwd, () => [sortImports])),
        ).toEqual([
            'Install with pnpm: prettier, @jakezneal/prettier-config, @ianvs/prettier-plugin-sort-imports',
            'Create prettier.config.mjs',
            'Add plugins: @ianvs/prettier-plugin-sort-imports',
            'Move options from package.json into prettier.config.mjs: semi',
            'Remove the prettier key from package.json',
            'Add scripts: format, format:check',
            'Create .prettierignore',
        ]);
    });
});

describe('describePlan and plugins (AC3, AC4, AC8)', () => {
    test('adds the plugins line straight after creating the config', async () => {
        const cwd = createProject();

        expect(describePlan(await planPrettier(cwd))).toEqual([
            'Install with pnpm: prettier, @jakezneal/prettier-config, prettier-plugin-packagejson, @ianvs/prettier-plugin-sort-imports',
            'Create prettier.config.mjs',
            'Add plugins: prettier-plugin-packagejson, @ianvs/prettier-plugin-sort-imports',
            'Add scripts: format, format:check',
            'Create .prettierignore',
        ]);
    });

    test('lists only the chosen plugins, not the migrated ones', async () => {
        const cwd = createProject({
            files: {
                '.prettierrc.json': '{"plugins": ["prettier-plugin-x"]}',
            },
        });

        expect(
            describePlan(await planPrettier(cwd, () => [packagejson])),
        ).toContain('Add plugins: prettier-plugin-packagejson');
    });

    test('has no plugins line when none are chosen', async () => {
        const cwd = createProject();

        expect(describePlan(await planPrettier(cwd, () => []))).toEqual([
            'Install with pnpm: prettier, @jakezneal/prettier-config',
            'Create prettier.config.mjs',
            'Add scripts: format, format:check',
            'Create .prettierignore',
        ]);
    });

    test('has no plugins line for a hand-written config', async () => {
        const cwd = createProject({
            files: { 'prettier.config.js': 'export default {};\n' },
        });
        const lines = describePlan(await planPrettier(cwd));

        expect(lines).not.toContainEqual(
            expect.stringContaining('Add plugins'),
        );
        expect(lines[0]).toBe(
            'Install with pnpm: prettier, @jakezneal/prettier-config, prettier-plugin-packagejson, @ianvs/prettier-plugin-sort-imports',
        );
    });

    test("doesn't mention plugins for a config that uses the shared config", async () => {
        const cwd = createProject({
            files: {
                'prettier.config.mjs':
                    "import c from '@jakezneal/prettier-config';\n",
            },
        });

        expect(describePlan(await planPrettier(cwd)).join('\n')).not.toMatch(
            /plugin/,
        );
    });
});

describe('reportResult', () => {
    test('says when Prettier is already set up', () => {
        expect(reportResult(base)).toEqual([
            { level: 'info', text: 'Prettier is already set up' },
        ]);
    });

    test('says when the user declined', () => {
        expect(
            reportResult({ ...base, config: { action: 'declined' } }),
        ).toEqual([{ level: 'info', text: 'Left Prettier unchanged' }]);
    });

    test('reports a migration', () => {
        expect(
            reportResult({
                ...base,
                installed: ['prettier'],
                files: {
                    written: ['prettier.config.mjs'],
                    changed: ['.prettierignore', 'package.json'],
                    removed: ['.prettierrc.json'],
                },
                config: { action: 'migrated', source: '.prettierrc.json' },
                ignore: {
                    action: 'appended',
                    lines: ['package-lock.json', 'pnpm-lock.yaml'],
                },
                scripts: { added: ['format', 'format:check'], kept: [] },
                overrides: ['semi', 'printWidth'],
            }),
        ).toEqual([
            { level: 'success', text: 'Installed with pnpm: prettier' },
            { level: 'success', text: 'Created prettier.config.mjs' },
            {
                level: 'info',
                text: 'Kept these options from .prettierrc.json as overrides: semi, printWidth. Remove any you no longer need.',
            },
            { level: 'success', text: 'Deleted .prettierrc.json' },
            { level: 'success', text: 'Added scripts: format, format:check' },
            {
                level: 'success',
                text: 'Added to .prettierignore: package-lock.json, pnpm-lock.yaml',
            },
        ]);
    });

    test('names the plugins in the created config (AC12)', () => {
        expect(
            reportResult({
                ...base,
                installed: ['prettier', packagejson],
                files: {
                    written: ['prettier.config.mjs'],
                    changed: [],
                    removed: [],
                },
                config: { action: 'created' },
                plugins: [packagejson, sortImports],
            }),
        ).toEqual([
            {
                level: 'success',
                text: 'Installed with pnpm: prettier, prettier-plugin-packagejson',
            },
            {
                level: 'success',
                text: 'Created prettier.config.mjs with plugins: prettier-plugin-packagejson, @ianvs/prettier-plugin-sort-imports',
            },
            {
                level: 'info',
                text: 'Kept existing scripts: format, format:check',
            },
            {
                level: 'info',
                text: '.prettierignore already lists the lockfiles',
            },
        ]);
    });

    test('names the plugins in a migrated config (AC12)', () => {
        expect(
            reportResult({
                ...base,
                files: {
                    written: ['prettier.config.mjs'],
                    changed: [],
                    removed: ['.prettierrc'],
                },
                config: { action: 'migrated', source: '.prettierrc' },
                overrides: ['plugins'],
                plugins: [sortImports, 'prettier-plugin-x'],
            })[0],
        ).toEqual({
            level: 'success',
            text: 'Created prettier.config.mjs with plugins: @ianvs/prettier-plugin-sort-imports, prettier-plugin-x',
        });
    });

    test("doesn't mention plugins for a config without them (AC12)", () => {
        expect(
            reportResult({
                ...base,
                files: {
                    written: ['prettier.config.mjs'],
                    changed: [],
                    removed: [],
                },
                config: { action: 'created' },
            }),
        ).toContainEqual({
            level: 'success',
            text: 'Created prettier.config.mjs',
        });
    });

    test('reports a removed package.json key', () => {
        expect(
            reportResult({
                ...base,
                files: {
                    written: ['prettier.config.mjs'],
                    changed: ['package.json'],
                    removed: [],
                },
                config: { action: 'migrated', source: 'package.json' },
                overrides: [],
            }),
        ).toContainEqual({
            level: 'success',
            text: 'Removed the prettier key from package.json',
        });
    });

    test('reports an existing shared config, kept scripts and the ignore file', () => {
        expect(
            reportResult({
                ...base,
                installed: ['@jakezneal/prettier-config'],
                scripts: { added: ['format:check'], kept: ['format'] },
            }),
        ).toEqual([
            {
                level: 'success',
                text: 'Installed with pnpm: @jakezneal/prettier-config',
            },
            {
                level: 'info',
                text: 'prettier.config.mjs already uses @jakezneal/prettier-config',
            },
            { level: 'success', text: 'Added script: format:check' },
            { level: 'info', text: 'Kept existing script: format' },
            {
                level: 'info',
                text: '.prettierignore already lists the lockfiles',
            },
        ]);
    });

    test('gives the snippet for a hand-written config', () => {
        const lines = reportResult({
            ...base,
            files: { written: ['.prettierignore'], changed: [], removed: [] },
            config: {
                action: 'manual',
                sources: ['prettier.config.js'],
                reason: 'handWritten',
                snippet: 'SNIPPET',
            },
            ignore: { action: 'created' },
        });

        expect(lines).toContainEqual({
            level: 'warn',
            text: 'prettier.config.js is hand-written, so Forge left it alone. Add this to it:\n\nSNIPPET',
        });
        expect(lines).toContainEqual({
            level: 'success',
            text: 'Created .prettierignore',
        });
    });

    test('says to keep the Tailwind plugin last when the snippet has it (AC8)', () => {
        expect(
            reportResult({
                ...base,
                config: {
                    action: 'manual',
                    sources: ['prettier.config.js'],
                    reason: 'handWritten',
                    snippet: 'SNIPPET',
                },
                plugins: [packagejson, 'prettier-plugin-tailwindcss'],
            }),
        ).toContainEqual({
            level: 'warn',
            text: 'prettier.config.js is hand-written, so Forge left it alone. Add this to it:\n\nSNIPPET\n\nKeep prettier-plugin-tailwindcss last in plugins.',
        });
    });

    test("doesn't mention the Tailwind plugin when the snippet hasn't got it (AC8)", () => {
        expect(
            reportResult({
                ...base,
                config: {
                    action: 'manual',
                    sources: ['package.json', '.prettierrc'],
                    reason: 'multiple',
                    snippet: 'SNIPPET',
                },
                plugins: [packagejson, sortImports],
            }),
        ).toContainEqual({
            level: 'warn',
            text: 'Found more than one Prettier config (package.json, .prettierrc), so Forge left them alone. Keep one and add this to it:\n\nSNIPPET',
        });
    });

    test('names every source when there is more than one', () => {
        expect(
            reportResult({
                ...base,
                config: {
                    action: 'manual',
                    sources: ['package.json', '.prettierrc'],
                    reason: 'multiple',
                    snippet: 'SNIPPET',
                },
            }),
        ).toContainEqual({
            level: 'warn',
            text: 'Found more than one Prettier config (package.json, .prettierrc), so Forge left them alone. Keep one and add this to it:\n\nSNIPPET',
        });
    });

    test('warns about a .prettierignore that is not a regular file', () => {
        expect(
            reportResult({ ...base, ignore: { action: 'notRegular' } }),
        ).toContainEqual({
            level: 'warn',
            text: ".prettierignore isn't a regular file, so Forge left it alone",
        });
    });
});
