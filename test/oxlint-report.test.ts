import { afterEach, describe, expect, test } from 'vitest';
import type { AddOxlintResult } from '../src/tools/oxlint';
import { planOxlint } from '../src/tools/oxlint/plan';
import { manualSnippet, renderConfig } from '../src/tools/oxlint/render';
import { describePlan, reportResult } from '../src/tools/oxlint/report';
import { cleanupProjects, createProject } from './helpers/project';

afterEach(cleanupProjects);

const shared = '@jakezneal/oxlint-config';

const base: AddOxlintResult = {
    packageManager: 'pnpm',
    installed: [],
    upgraded: [],
    files: { written: [], changed: [] },
    configFile: 'oxlint.config.ts',
    config: { action: 'already', source: 'oxlint.config.ts' },
    scripts: { added: [], kept: ['lint', 'lint:fix'], custom: [] },
    eslint: [],
};

const created: AddOxlintResult = {
    ...base,
    installed: ['oxlint@~1.97.0', `${shared}@^0.2.0`],
    files: { written: ['oxlint.config.ts'], changed: ['package.json'] },
    config: { action: 'created' },
    scripts: { added: ['lint', 'lint:fix'], kept: [], custom: [] },
};

const eslintInfo = {
    level: 'info',
    text: 'Forge left ESLint alone (eslint.config.mjs, the eslint package). Remove it once oxlint covers what you need.',
};

describe('describePlan', () => {
    test('lists every line that applies, in order', () => {
        const cwd = createProject({
            manifest: {
                type: 'module',
                scripts: { lint: 'eslint .' },
                devDependencies: { oxlint: '~1.96.0', eslint: '^9' },
            },
            files: { 'eslint.config.mjs': 'export default [];\n' },
        });

        expect(describePlan(planOxlint(cwd))).toEqual([
            `Install with pnpm: oxlint@~1.97.0, ${shared}@^0.2.0`,
            'Upgrade oxlint from 1.96.0 to ~1.97.0',
            `Create oxlint.config.ts with ${shared}`,
            'Add script: lint:fix',
            'Keep existing script: lint',
            'Leave ESLint alone (eslint.config.mjs, the eslint package)',
        ]);
    });

    test('lists both scripts to add, and the .mts name', () => {
        const cwd = createProject({ manifest: {} });

        expect(describePlan(planOxlint(cwd))).toEqual([
            `Install with pnpm: oxlint@~1.97.0, ${shared}@^0.2.0`,
            `Create oxlint.config.mts with ${shared}`,
            'Add scripts: lint, lint:fix',
        ]);
    });

    test('lists both kept scripts, and no config line for a manual config', () => {
        const cwd = createProject({
            manifest: {
                scripts: { lint: 'a', 'lint:fix': 'b' },
                devDependencies: { oxlint: '~1.97.0' },
            },
            files: { '.oxlintrc.json': '{}' },
        });

        expect(describePlan(planOxlint(cwd))).toEqual([
            `Install with pnpm: ${shared}@^0.2.0`,
            'Keep existing scripts: lint, lint:fix',
        ]);
    });
});

describe('reportResult', () => {
    test('reports a fresh setup in order', () => {
        expect(reportResult(created)).toEqual([
            {
                level: 'success',
                text: `Installed with pnpm: oxlint@~1.97.0, ${shared}@^0.2.0`,
            },
            { level: 'success', text: 'Created oxlint.config.ts' },
            { level: 'success', text: 'Added scripts: lint, lint:fix' },
        ]);
    });

    test('warns about an old Node after the config line (AC6)', () => {
        expect(
            reportResult({
                ...created,
                configFile: 'oxlint.config.mts',
                files: {
                    written: ['oxlint.config.mts'],
                    changed: ['package.json'],
                },
                oldNode: '22.13.0',
            }),
        ).toEqual([
            {
                level: 'success',
                text: `Installed with pnpm: oxlint@~1.97.0, ${shared}@^0.2.0`,
            },
            { level: 'success', text: 'Created oxlint.config.mts' },
            {
                level: 'warn',
                text: 'oxlint needs Node 22.18 or later to load oxlint.config.mts, and Forge is running on Node 22.13.0.',
            },
            { level: 'success', text: 'Added scripts: lint, lint:fix' },
        ]);
    });

    test('reports an existing config and kept scripts', () => {
        expect(
            reportResult({
                ...base,
                installed: [`${shared}@^0.2.0`],
                config: { action: 'already', source: 'oxlint.config.mts' },
                scripts: { added: ['lint:fix'], kept: ['lint'], custom: [] },
                files: { written: [], changed: ['package.json'] },
            }),
        ).toEqual([
            {
                level: 'success',
                text: `Installed with pnpm: ${shared}@^0.2.0`,
            },
            {
                level: 'info',
                text: `oxlint.config.mts already uses ${shared}`,
            },
            { level: 'success', text: 'Added script: lint:fix' },
            { level: 'info', text: 'Kept existing script: lint' },
        ]);
    });

    test.each([
        [
            'handWritten',
            ['oxlint.config.ts'],
            'oxlint.config.ts is hand-written, so Forge left it alone. Add this to its defineConfig call:',
        ],
        [
            'notRegular',
            ['oxlint.config.mts'],
            "oxlint.config.mts isn't a regular file, so Forge left it alone. Add this to your oxlint config's defineConfig call:",
        ],
        [
            'multiple',
            ['oxlint.config.ts', 'oxlint.config.mts'],
            "Found more than one oxlint config (oxlint.config.ts, oxlint.config.mts), and oxlint won't run with more than one, so Forge left them alone. Keep one oxlint.config.ts and add this to its defineConfig call:",
        ],
    ] as const)(
        'reports a %s config with the snippet',
        (reason, sources, intro) => {
            expect(
                reportResult({
                    ...base,
                    config: {
                        action: 'manual',
                        sources: [...sources],
                        reason,
                        snippet: manualSnippet(),
                    },
                    scripts: { added: [], kept: [], custom: [] },
                }),
            ).toEqual([
                { level: 'warn', text: `${intro}\n\n${manualSnippet()}` },
            ]);
        },
    );

    test('reports a JSON config with the full config text', () => {
        expect(
            reportResult({
                ...base,
                configFile: 'oxlint.config.mts',
                config: {
                    action: 'manual',
                    sources: ['.oxlintrc.jsonc'],
                    reason: 'json',
                    snippet: renderConfig(),
                },
                scripts: { added: [], kept: [], custom: [] },
            }),
        ).toEqual([
            {
                level: 'warn',
                text: `.oxlintrc.jsonc can't extend a package, so Forge left it alone. Create oxlint.config.mts with the text below, move your settings into it after extends, then delete .oxlintrc.jsonc (oxlint won't load both):\n\n${renderConfig().trimEnd()}`,
            },
        ]);
    });

    test('says a project is already set up', () => {
        expect(reportResult(base)).toEqual([
            { level: 'info', text: 'oxlint is already set up' },
        ]);
    });

    test('adds the ESLint note after "already set up" (AC11, AC13)', () => {
        expect(
            reportResult({
                ...base,
                eslint: ['eslint.config.mjs', 'the eslint package'],
            }),
        ).toEqual([
            { level: 'info', text: 'oxlint is already set up' },
            eslintInfo,
        ]);
    });

    test('says when the user declined', () => {
        expect(
            reportResult({
                ...base,
                config: { action: 'declined' },
                scripts: { added: [], kept: [], custom: [] },
                eslint: ['the eslint package'],
            }),
        ).toEqual([{ level: 'info', text: 'Left oxlint unchanged' }]);
    });
});

describe('the ESLint note (AC11)', () => {
    const withEslint = (
        scripts: AddOxlintResult['scripts'],
    ): AddOxlintResult => ({
        ...created,
        scripts,
        eslint: ['eslint.config.mjs', 'the eslint package'],
    });

    test('is info when no kept script is custom', () => {
        expect(
            reportResult(
                withEslint({
                    added: ['lint', 'lint:fix'],
                    kept: [],
                    custom: [],
                }),
            ).at(-1),
        ).toEqual(eslintInfo);
    });

    test('is info when the kept scripts already run oxlint', () => {
        expect(
            reportResult(
                withEslint({
                    added: [],
                    kept: ['lint', 'lint:fix'],
                    custom: [],
                }),
            ).slice(-2),
        ).toEqual([
            { level: 'info', text: 'Kept existing scripts: lint, lint:fix' },
            eslintInfo,
        ]);
    });

    test('names one kept script', () => {
        expect(
            reportResult(
                withEslint({
                    added: ['lint:fix'],
                    kept: ['lint'],
                    custom: ['lint'],
                }),
            ).slice(-3),
        ).toEqual([
            { level: 'success', text: 'Added script: lint:fix' },
            { level: 'info', text: 'Kept existing script: lint' },
            {
                level: 'warn',
                text: 'Forge left ESLint alone (eslint.config.mjs, the eslint package) and kept your existing script: lint. To switch to oxlint, change lint to "oxlint --deny-warnings", then remove ESLint.',
            },
        ]);
    });

    test('names a kept lint:fix', () => {
        expect(
            reportResult(
                withEslint({
                    added: ['lint'],
                    kept: ['lint:fix'],
                    custom: ['lint:fix'],
                }),
            ).at(-1),
        ).toEqual({
            level: 'warn',
            text: 'Forge left ESLint alone (eslint.config.mjs, the eslint package) and kept your existing script: lint:fix. To switch to oxlint, change lint:fix to "oxlint --fix", then remove ESLint.',
        });
    });

    test('names both kept scripts', () => {
        expect(
            reportResult(
                withEslint({
                    added: [],
                    kept: ['lint', 'lint:fix'],
                    custom: ['lint', 'lint:fix'],
                }),
            ).at(-1),
        ).toEqual({
            level: 'warn',
            text: 'Forge left ESLint alone (eslint.config.mjs, the eslint package) and kept your existing scripts: lint, lint:fix. To switch to oxlint, change lint to "oxlint --deny-warnings" and lint:fix to "oxlint --fix", then remove ESLint.',
        });
    });

    test('is not printed without ESLint', () => {
        const messages = reportResult({
            ...created,
            scripts: { added: [], kept: ['lint'], custom: ['lint'] },
        });

        expect(messages.map(({ text }) => text).join('\n')).not.toContain(
            'ESLint',
        );
    });
});
