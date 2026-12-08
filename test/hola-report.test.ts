import { describe, expect, test } from 'vitest';
import type { AddHolaResult, HolaPlan } from '../src/tools/hola';
import { describePlan, reportResult } from '../src/tools/hola/report';

const hola = '@jakezneal/hola@^1.11.0';

const plan: HolaPlan = {
    cwd: '/project',
    packageManager: 'pnpm',
    packages: [hola],
    install: { command: 'pnpm', args: ['add', '--save-dev', hola] },
    config: {
        kind: 'create',
        settings: {
            framework: 'vue',
            storybook: true,
            tests: true,
            defaultPath: 'src/components',
            prefix: 'App',
        },
    },
    scripts: { add: ['make:component'], keep: [] },
    destructive: false,
};

const result: AddHolaResult = {
    packageManager: 'pnpm',
    installed: [hola],
    files: { written: ['.hola.config.js'], changed: ['package.json'] },
    config: {
        action: 'created',
        settings: { framework: 'vue', storybook: false, tests: false },
    },
    scripts: { added: ['make:component'], kept: [] },
};

const upToDate: AddHolaResult = {
    packageManager: 'pnpm',
    installed: [],
    files: { written: [], changed: [] },
    config: { action: 'already', source: '.hola.config.js' },
    scripts: { added: [], kept: ['make:component'] },
};

const warning =
    "Hola's test files import the component's stories, so they need Storybook too. Turn storybook on in .hola.config.js, or turn tests off.";

describe('describePlan (Design)', () => {
    test('lists every line that applies, in order', () => {
        expect(describePlan(plan)).toEqual([
            `Install with pnpm: ${hola}`,
            'Create .hola.config.js for Vue (Storybook: yes, tests: yes, default path: src/components, prefix: App)',
            'Add script: make:component',
        ]);
    });

    test('leaves out the unset path and prefix', () => {
        expect(
            describePlan({
                ...plan,
                packages: [],
                install: undefined,
                config: {
                    kind: 'create',
                    settings: {
                        framework: 'react',
                        storybook: false,
                        tests: false,
                    },
                },
            }),
        ).toEqual([
            'Create .hola.config.js for React (Storybook: no, tests: no)',
            'Add script: make:component',
        ]);
    });

    test('shows only the parts that are set', () => {
        expect(
            describePlan({
                ...plan,
                config: {
                    kind: 'create',
                    settings: {
                        framework: 'react',
                        storybook: false,
                        tests: true,
                        prefix: 'App',
                    },
                },
            })[1],
        ).toBe(
            'Create .hola.config.js for React (Storybook: no, tests: yes, prefix: App)',
        );
    });

    test('says an existing config is left alone, and keeps the script', () => {
        expect(
            describePlan({
                ...plan,
                config: { kind: 'already', source: '.hola.config.ts' },
                scripts: { add: [], keep: ['make:component'] },
            }),
        ).toEqual([
            `Install with pnpm: ${hola}`,
            'Leave .hola.config.ts alone (Hola already has a config)',
            'Keep existing script: make:component',
        ]);
    });

    test('names the package manager', () => {
        expect(describePlan({ ...plan, packageManager: 'npm' })[0]).toBe(
            `Install with npm: ${hola}`,
        );
    });
});

describe('reportResult (Design)', () => {
    test('reports a full setup, with the next step', () => {
        expect(reportResult(result)).toEqual([
            { level: 'success', text: `Installed with pnpm: ${hola}` },
            { level: 'success', text: 'Created .hola.config.js' },
            { level: 'success', text: 'Added script: make:component' },
            {
                level: 'info',
                text: 'Make a component with: pnpm make:component ui/AppAlert',
            },
        ]);
    });

    test.each([
        ['npm', 'Make a component with: npm run make:component -- ui/AppAlert'],
        ['pnpm', 'Make a component with: pnpm make:component ui/AppAlert'],
        ['yarn', 'Make a component with: yarn make:component ui/AppAlert'],
        ['bun', 'Make a component with: bun run make:component ui/AppAlert'],
    ] as const)('gives the next step for %s', (packageManager, text) => {
        expect(reportResult({ ...result, packageManager })).toContainEqual({
            level: 'info',
            text,
        });
    });

    const withPrefix: AddHolaResult = {
        ...result,
        config: {
            action: 'created',
            settings: {
                framework: 'vue',
                storybook: false,
                tests: false,
                prefix: 'App',
            },
        },
    };

    test.each([
        ['npm', 'Make a component with: npm run make:component -- ui/Alert'],
        ['pnpm', 'Make a component with: pnpm make:component ui/Alert'],
        ['yarn', 'Make a component with: yarn make:component ui/Alert'],
        ['bun', 'Make a component with: bun run make:component ui/Alert'],
    ] as const)(
        'leaves the prefix out of the next step for %s when Forge set one',
        (packageManager, text) => {
            const messages = reportResult({ ...withPrefix, packageManager });

            expect(messages).toContainEqual({ level: 'info', text });
            expect(
                messages.filter((message) => message.text.includes('AppAlert')),
            ).toEqual([]);
        },
    );

    const withPathAndPrefix: AddHolaResult = {
        ...result,
        config: {
            action: 'created',
            settings: {
                framework: 'vue',
                storybook: false,
                tests: false,
                defaultPath: 'src/ui',
                prefix: 'App',
            },
        },
    };

    test.each([
        ['npm', 'Make a component with: npm run make:component -- Alert'],
        ['pnpm', 'Make a component with: pnpm make:component Alert'],
        ['yarn', 'Make a component with: yarn make:component Alert'],
        ['bun', 'Make a component with: bun run make:component Alert'],
    ] as const)(
        'leaves the folder and prefix out of the next step for %s when Forge set both',
        (packageManager, text) => {
            const messages = reportResult({
                ...withPathAndPrefix,
                packageManager,
            });

            expect(messages).toContainEqual({ level: 'info', text });
            expect(
                messages.filter((message) => message.text.includes('ui/')),
            ).toEqual([]);
        },
    );

    const withPath: AddHolaResult = {
        ...result,
        config: {
            action: 'created',
            settings: {
                framework: 'vue',
                storybook: false,
                tests: false,
                defaultPath: 'src/ui',
            },
        },
    };

    test.each([
        ['npm', 'Make a component with: npm run make:component -- AppAlert'],
        ['pnpm', 'Make a component with: pnpm make:component AppAlert'],
        ['yarn', 'Make a component with: yarn make:component AppAlert'],
        ['bun', 'Make a component with: bun run make:component AppAlert'],
    ] as const)(
        'leaves the folder out of the next step for %s when Forge set a default path',
        (packageManager, text) => {
            const messages = reportResult({ ...withPath, packageManager });

            expect(messages).toContainEqual({ level: 'info', text });
            expect(
                messages.filter((message) => message.text.includes('ui/')),
            ).toEqual([]);
        },
    );

    test('reports an existing config and a kept script', () => {
        expect(
            reportResult({
                ...upToDate,
                installed: [hola],
                files: { written: [], changed: [] },
            }),
        ).toEqual([
            { level: 'success', text: `Installed with pnpm: ${hola}` },
            {
                level: 'info',
                text: '.hola.config.js already exists, so Forge left it alone',
            },
            { level: 'info', text: 'Kept existing script: make:component' },
        ]);
    });

    test('reports an added script beside an existing config', () => {
        expect(
            reportResult({
                ...upToDate,
                config: { action: 'already', source: '.config/.hola.ts' },
                files: { written: [], changed: ['package.json'] },
                scripts: { added: ['make:component'], kept: [] },
            }),
        ).toEqual([
            {
                level: 'info',
                text: '.config/.hola.ts already exists, so Forge left it alone',
            },
            { level: 'success', text: 'Added script: make:component' },
            {
                level: 'info',
                text: 'Make a component with: pnpm make:component ui/AppAlert',
            },
        ]);
    });

    test('warns about tests without Storybook (AC14)', () => {
        const messages = reportResult({
            ...result,
            config: {
                action: 'created',
                settings: { framework: 'vue', storybook: false, tests: true },
            },
        });

        expect(messages.at(-1)).toEqual({ level: 'warn', text: warning });
    });

    test.each([
        { storybook: true, tests: true },
        { storybook: true, tests: false },
        { storybook: false, tests: false },
    ])("doesn't warn for %j", (features) => {
        expect(
            reportResult({
                ...result,
                config: {
                    action: 'created',
                    settings: { framework: 'react', ...features },
                },
            }),
        ).not.toContainEqual({ level: 'warn', text: warning });
    });

    test('says Hola is already set up (AC10)', () => {
        expect(reportResult(upToDate)).toEqual([
            { level: 'info', text: 'Hola is already set up' },
        ]);
    });

    test('says Hola was left unchanged when declined (AC12)', () => {
        expect(
            reportResult({ ...upToDate, config: { action: 'declined' } }),
        ).toEqual([{ level: 'info', text: 'Left Hola unchanged' }]);
    });
});
