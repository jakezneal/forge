import { mkdirSync, readlinkSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ForgeError } from '../src/errors';
import { addHola, type AddHolaOptions } from '../src/tools/hola';
import { reportResult } from '../src/tools/hola/report';
import type { HolaSettings } from '../src/tools/hola/settings';
import { holaTool } from '../src/tools/hola/tool';
import { failingInstaller, fakeInstaller } from './helpers/installer';
import {
    ageFile,
    cleanupProjects,
    createProject,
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

const hola = '@jakezneal/hola@^1.11.0';
const script = { 'make:component': 'hola make:component' };
const vue = { devDependencies: { vue: '^3.5.0' } };
const declared = {
    devDependencies: { vue: '^3.5.0', '@jakezneal/hola': '^1.11.0' },
};

const vueDetected = `/**
 * @type {import('@jakezneal/hola').HolaConfig}
 */
const config = {
    features: {
        storybook: false,
        tests: false,
    },
    framework: 'vue',
};

export default config;
`;

const run = (
    cwd: string,
    options: Partial<AddHolaOptions> = {},
    installer = fakeInstaller(),
) => ({
    installer,
    result: addHola({ cwd, install: installer.install, ...options }),
});

describe('a fresh project (AC4)', () => {
    test('installs Hola, writes the config and adds the script', async () => {
        const cwd = createProject({ manifest: vue });
        const { installer, result } = run(cwd);

        await expect(result).resolves.toEqual({
            packageManager: 'pnpm',
            installed: [hola],
            files: { written: ['.hola.config.js'], changed: ['package.json'] },
            config: {
                action: 'created',
                settings: { framework: 'vue', storybook: false, tests: false },
            },
            scripts: { added: ['make:component'], kept: [] },
        });
        expect(installer.calls).toEqual([
            {
                command: { command: 'pnpm', args: ['add', '--save-dev', hola] },
                cwd,
            },
        ]);
        expect(readText(cwd, '.hola.config.js')).toBe(vueDetected);
        expect(readJson(cwd, 'package.json').scripts).toEqual(script);
    });

    test('uses the detected Storybook and tests', async () => {
        const cwd = createProject({
            manifest: {
                devDependencies: {
                    react: '^19',
                    vitest: '^4',
                    '@storybook/react-vite': '^9',
                },
            },
        });

        await expect(run(cwd).result).resolves.toMatchObject({
            config: {
                action: 'created',
                settings: { framework: 'react', storybook: true, tests: true },
            },
        });
        expect(readText(cwd, '.hola.config.js')).toContain(
            "        storybook: true,\n        tests: true,\n    },\n    framework: 'react',",
        );
    });
});

describe('the --yes stop (AC6)', () => {
    test.each([
        ['neither framework', {}],
        ['both frameworks', { react: '^19', vue: '^3' }],
    ])('changes nothing with %s', async (_label, devDependencies) => {
        const cwd = createProject({ manifest: { devDependencies } });
        const before = snapshot(cwd);
        const { installer, result } = run(cwd);

        await expect(result).rejects.toThrow(
            new ForgeError(
                "Forge couldn't tell whether this is a React or Vue project. Run forge add hola without --yes to choose.",
            ),
        );
        expect(installer.calls).toEqual([]);
        expect(snapshot(cwd)).toEqual(before);
    });
});

describe('Hola already declared (AC7)', () => {
    test.each([
        ['devDependencies', '^1.11.0'],
        ['devDependencies', '^1.9.0'],
        ['devDependencies', 'catalog:'],
        ['dependencies', '^1.0.0'],
    ])('runs no install with %s %s', async (field, range) => {
        const cwd = createProject({
            manifest: {
                [field]: { vue: '^3.5.0', '@jakezneal/hola': range },
            },
        });
        const { installer, result } = run(cwd);

        await expect(result).resolves.toMatchObject({
            installed: [],
            config: { action: 'created' },
            scripts: { added: ['make:component'] },
        });
        expect(installer.calls).toEqual([]);
        expect(
            (readJson(cwd, 'package.json')[field] as Record<string, string>)[
                '@jakezneal/hola'
            ],
        ).toBe(range);
    });
});

describe('existing configs (AC8)', () => {
    const answer = () =>
        vi.fn(async (): Promise<HolaSettings> => {
            throw new Error('Forge asked a question');
        });

    test.each([
        '.hola.config',
        '.hola.config.ts',
        '.hola.config.json',
        '.holarc',
    ])('leaves the file %s alone', async (name) => {
        const cwd = createProject({
            manifest: vue,
            files: { [name]: 'export default { framework: "react" };\n' },
        });

        ageFile(cwd, name);

        const before = readText(cwd, name);
        const mtime = mtimeOf(cwd, name);
        const ask = answer();
        const confirm = vi.fn(() => true);
        const { installer, result } = run(cwd, { answer: ask, confirm });

        await expect(result).resolves.toEqual({
            packageManager: 'pnpm',
            installed: [hola],
            files: { written: [], changed: ['package.json'] },
            config: { action: 'already', source: name },
            scripts: { added: ['make:component'], kept: [] },
        });
        expect(ask).not.toHaveBeenCalled();
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(installer.calls).toHaveLength(1);
        expect(readText(cwd, name)).toBe(before);
        expect(mtimeOf(cwd, name)).toBe(mtime);
        expect(snapshot(cwd)).not.toHaveProperty(['.hola.config.js']);
        expect(readJson(cwd, 'package.json').scripts).toEqual(script);
    });

    test('leaves a nested config alone', async () => {
        const cwd = createProject({ manifest: declared });

        mkdirSync(join(cwd, '.config'));
        writeFileSync(join(cwd, '.config', '.hola.json'), '{}');
        ageFile(cwd, '.config/.hola.json');

        const mtime = mtimeOf(cwd, '.config/.hola.json');

        await expect(run(cwd).result).resolves.toMatchObject({
            config: { action: 'already', source: '.config/.hola.json' },
        });
        expect(readText(cwd, '.config/.hola.json')).toBe('{}');
        expect(mtimeOf(cwd, '.config/.hola.json')).toBe(mtime);
        expect(snapshot(cwd)).not.toHaveProperty(['.hola.config.js']);
    });

    test('leaves a directory alone', async () => {
        const cwd = createProject({ manifest: declared });

        mkdirSync(join(cwd, '.hola.config'));

        await expect(run(cwd).result).resolves.toMatchObject({
            config: { action: 'already', source: '.hola.config' },
        });
        expect(snapshot(cwd)['.hola.config']).toBe('<dir>');
        expect(snapshot(cwd)).not.toHaveProperty(['.hola.config.js']);
    });

    test.each([
        ['a symlink', 'real.js'],
        ['a dangling symlink', 'missing.js'],
    ])('leaves %s alone', async (_label, target) => {
        const cwd = createProject({
            manifest: declared,
            files: { 'real.js': 'export default {};\n' },
        });

        symlinkSync(target, join(cwd, '.hola.config.js'));

        await expect(run(cwd).result).resolves.toMatchObject({
            config: { action: 'already', source: '.hola.config.js' },
        });
        expect(readlinkSync(join(cwd, '.hola.config.js'))).toBe(target);
        expect(readText(cwd, 'real.js')).toBe('export default {};\n');
    });

    test('leaves every config alone when there are several', async () => {
        const cwd = createProject({
            manifest: declared,
            files: { '.hola.config.ts': 'a', '.holarc': 'b' },
        });
        const before = snapshot(cwd);

        await expect(run(cwd).result).resolves.toMatchObject({
            config: { action: 'already', source: '.hola.config.ts' },
        });

        const after = snapshot(cwd);

        expect(after['.hola.config.ts']).toBe(before['.hola.config.ts']);
        expect(after['.holarc']).toBe(before['.holarc']);
    });

    test('creates the config beside a .config file', async () => {
        const cwd = createProject({
            manifest: declared,
            files: { '.config': 'not a folder' },
        });

        await expect(run(cwd).result).resolves.toMatchObject({
            config: { action: 'created' },
        });
        expect(readText(cwd, '.hola.config.js')).toBe(vueDetected);
        expect(readText(cwd, '.config')).toBe('not a folder');
    });

    test('runs without a detected framework when a config exists', async () => {
        const cwd = createProject({
            manifest: {},
            files: { '.holarc': '' },
        });

        await expect(run(cwd).result).resolves.toMatchObject({
            installed: [hola],
            config: { action: 'already', source: '.holarc' },
        });
    });
});

describe('package.json (AC9)', () => {
    test('keeps an existing script byte for byte', async () => {
        const manifest = {
            ...declared,
            scripts: { 'make:component': 'my-own  generator' },
        };
        const cwd = createProject({ manifest });

        await expect(run(cwd).result).resolves.toMatchObject({
            files: { written: ['.hola.config.js'], changed: [] },
            scripts: { added: [], kept: ['make:component'] },
        });
        expect(readText(cwd, 'package.json')).toBe(serialiseManifest(manifest));
    });

    test('keeps the format, order and other scripts', async () => {
        const manifest = {
            name: 'fixture',
            scripts: { build: 'x' },
            ...declared,
            private: true,
        };
        const format = {
            indent: '\t',
            crlf: true,
            bom: true,
            finalNewline: false,
        };
        const cwd = createProject({ manifest, ...format });

        await run(cwd).result;

        expect(readText(cwd, 'package.json')).toBe(
            serialiseManifest(
                { ...manifest, scripts: { build: 'x', ...script } },
                format,
            ),
        );
    });

    test('leaves a scripts value that is not an object alone', async () => {
        const manifest = { ...declared, scripts: ['make:component'] };
        const cwd = createProject({ manifest });

        await expect(run(cwd).result).resolves.toMatchObject({
            files: { written: ['.hola.config.js'], changed: [] },
            scripts: { added: [], kept: ['make:component'] },
        });
        expect(readText(cwd, 'package.json')).toBe(serialiseManifest(manifest));
    });
});

describe('a second run (AC10)', () => {
    test('changes nothing and says Hola is already set up', async () => {
        const cwd = createProject({ manifest: vue });

        await run(cwd).result;

        const before = snapshot(cwd);
        const { installer, result } = run(cwd);
        const second = await result;

        expect(second).toEqual({
            packageManager: 'pnpm',
            installed: [],
            files: { written: [], changed: [] },
            config: { action: 'already', source: '.hola.config.js' },
            scripts: { added: [], kept: ['make:component'] },
        });
        expect(reportResult(second)).toEqual([
            { level: 'info', text: 'Hola is already set up' },
        ]);
        expect(installer.calls).toEqual([]);
        expect(snapshot(cwd)).toEqual(before);
    });

    test("doesn't ask or confirm when nothing changes", async () => {
        const cwd = createProject({ manifest: vue });

        await run(cwd).result;

        const answer = vi.fn();
        const confirm = vi.fn();

        await run(cwd, { answer, confirm }).result;

        expect(answer).not.toHaveBeenCalled();
        expect(confirm).not.toHaveBeenCalled();
    });
});

describe('answers and confirmation (AC11, AC12)', () => {
    const chosen: HolaSettings = {
        framework: 'react',
        storybook: true,
        tests: true,
        defaultPath: 'src/components',
        prefix: 'App',
    };

    test('asks before confirming, and writes the answers', async () => {
        const cwd = createProject({ manifest: vue });
        const order: string[] = [];
        const answer = vi.fn(async () => {
            order.push('answer');

            return chosen;
        });
        const confirm = vi.fn(() => {
            order.push('confirm');

            return true;
        });

        await expect(
            run(cwd, { answer, confirm }).result,
        ).resolves.toMatchObject({
            config: { action: 'created', settings: chosen },
        });
        expect(order).toEqual(['answer', 'confirm']);
        expect(answer).toHaveBeenCalledWith({
            framework: 'vue',
            detected: { react: false, vue: true },
            storybook: false,
            tests: false,
        });
        expect(confirm).toHaveBeenCalledWith(
            expect.objectContaining({
                config: { kind: 'create', settings: chosen },
                destructive: false,
            }),
        );
        expect(readText(cwd, '.hola.config.js')).toContain(
            "    defaultPath: 'src/components',\n    prefix: 'App',\n    framework: 'react',",
        );
    });

    test('changes nothing when declined', async () => {
        const cwd = createProject({ manifest: vue });
        const before = snapshot(cwd);
        const { installer, result } = run(cwd, {
            answer: () => chosen,
            confirm: () => false,
        });
        const declined = await result;

        expect(declined).toEqual({
            packageManager: 'pnpm',
            installed: [],
            files: { written: [], changed: [] },
            config: { action: 'declined' },
            scripts: { added: [], kept: [] },
        });
        expect(reportResult(declined)).toEqual([
            { level: 'info', text: 'Left Hola unchanged' },
        ]);
        expect(installer.calls).toEqual([]);
        expect(snapshot(cwd)).toEqual(before);
    });

    test('changes nothing when a question is cancelled', async () => {
        const cwd = createProject({ manifest: vue });
        const before = snapshot(cwd);
        const cancelled = Object.assign(new Error(), {
            name: 'PROMPT_CANCELLED',
        });
        const confirm = vi.fn();
        const { installer, result } = run(cwd, {
            answer: async () => {
                throw cancelled;
            },
            confirm,
        });

        await expect(result).rejects.toBe(cancelled);
        expect(confirm).not.toHaveBeenCalled();
        expect(installer.calls).toEqual([]);
        expect(snapshot(cwd)).toEqual(before);
    });

    test('rejects an invalid answer before any change (AC13)', async () => {
        const cwd = createProject({ manifest: vue });
        const before = snapshot(cwd);
        const confirm = vi.fn();
        const { installer, result } = run(cwd, {
            answer: () => ({ ...chosen, defaultPath: '../outside' }),
            confirm,
        });

        await expect(result).rejects.toThrow(
            new ForgeError(
                "Forge can't use that Hola default path: Use a path inside the project, like src/components",
            ),
        );
        expect(confirm).not.toHaveBeenCalled();
        expect(installer.calls).toEqual([]);
        expect(snapshot(cwd)).toEqual(before);
    });

    test.each(['./ ../x', './ C:/x'])(
        'rejects %j before the installer runs (AC13)',
        async (defaultPath) => {
            const cwd = createProject({ manifest: vue });
            const before = snapshot(cwd);
            const confirm = vi.fn(() => true);
            const { installer, result } = run(cwd, {
                answer: () => ({ ...chosen, defaultPath }),
                confirm,
            });

            await expect(result).rejects.toThrow(
                new ForgeError(
                    "Forge can't use that Hola default path: Use a path inside the project, like src/components",
                ),
            );
            expect(confirm).not.toHaveBeenCalled();
            expect(installer.calls).toEqual([]);
            expect(snapshot(cwd)).toEqual(before);
        },
    );

    test('writes a path cleaned of spaced segments', async () => {
        const cwd = createProject({ manifest: vue });
        const { result } = run(cwd, {
            answer: () => ({ ...chosen, defaultPath: './ x' }),
            confirm: () => true,
        });

        await expect(result).resolves.toMatchObject({
            config: {
                action: 'created',
                settings: { ...chosen, defaultPath: 'x' },
            },
        });
        expect(readText(cwd, '.hola.config.js')).toContain(
            "    defaultPath: 'x',\n",
        );
    });
});

describe('tests without Storybook (AC14)', () => {
    test('warns after creating the config', async () => {
        const cwd = createProject({ manifest: vue });
        const result = await run(cwd, {
            answer: () => ({ framework: 'vue', storybook: false, tests: true }),
        }).result;

        expect(readText(cwd, '.hola.config.js')).toContain(
            'storybook: false,\n        tests: true,',
        );
        expect(reportResult(result)).toContainEqual({
            level: 'warn',
            text: "Hola's test files import the component's stories, so they need Storybook too. Turn storybook on in .hola.config.js, or turn tests off.",
        });
    });
});

describe('order and safety (AC15)', () => {
    test('writes nothing when the install fails', async () => {
        const cwd = createProject({ manifest: vue });
        const before = snapshot(cwd);

        await expect(
            addHola({ cwd, install: failingInstaller }),
        ).rejects.toThrow(
            'Install failed. Run it yourself, then re-run Forge: pnpm add',
        );
        expect(snapshot(cwd)).toEqual(before);
    });

    test.each([
        ['a file', (path: string) => writeFileSync(path, 'theirs')],
        ['a dangling symlink', (path: string) => symlinkSync('nowhere', path)],
    ])(
        'stops without touching package.json when %s appears before the write',
        async (_label, appear) => {
            const cwd = createProject({ manifest: vue });
            const installer = fakeInstaller();

            await expect(
                addHola({
                    cwd,
                    install: async (command, dir) => {
                        await installer.install(command, dir);
                        appear(join(dir, '.hola.config.js'));
                    },
                }),
            ).rejects.toThrow(
                new ForgeError(
                    `.hola.config.js already exists, so Forge didn't write it. Forge stopped after it installed ${hola}. Re-run Forge to finish.`,
                ),
            );
            expect(readJson(cwd, 'package.json')).not.toHaveProperty('scripts');
            expect(snapshot(cwd)['.hola.config.js']).not.toBe(
                Buffer.from(vueDetected).toString('base64'),
            );
        },
    );

    test('stops with the plain message when nothing was installed', async () => {
        const cwd = createProject({ manifest: declared });
        const confirm = vi.fn(() => {
            writeFileSync(join(cwd, '.hola.config.js'), 'theirs');

            return true;
        });

        await expect(run(cwd, { confirm }).result).rejects.toThrow(
            new ForgeError(
                ".hola.config.js already exists, so Forge didn't write it.",
            ),
        );
        expect(readText(cwd, '.hola.config.js')).toBe('theirs');
        expect(readJson(cwd, 'package.json')).not.toHaveProperty('scripts');
    });

    test('stops before installing when package.json is a symlink', async () => {
        const cwd = createProject({
            manifest: false,
            files: { 'real.json': serialiseManifest(vue) },
        });

        symlinkSync('real.json', join(cwd, 'package.json'));

        const before = snapshot(cwd);
        const answer = vi.fn();
        const { installer, result } = run(cwd, { answer });

        await expect(result).rejects.toThrow(
            "package.json is a symlink or not a regular file, so Forge can't edit it safely. Nothing was changed.",
        );
        expect(answer).not.toHaveBeenCalled();
        expect(installer.calls).toEqual([]);
        expect(snapshot(cwd)).toEqual(before);
    });
});

describe('the library (AC16)', () => {
    test('writes nothing to stdout or stderr', async () => {
        const stdout = vi.spyOn(process.stdout, 'write');
        const stderr = vi.spyOn(process.stderr, 'write');
        const cwd = createProject({ manifest: vue });

        await run(cwd, {
            answer: () => ({ framework: 'vue', storybook: false, tests: true }),
            confirm: () => true,
        }).result;
        await run(cwd).result;

        expect(stdout).not.toHaveBeenCalled();
        expect(stderr).not.toHaveBeenCalled();
    });
});

describe('holaTool (AC3)', () => {
    test('is named hola', () => {
        expect(holaTool).toMatchObject({
            name: 'hola',
            label: 'Hola',
            description: 'Hola component scaffolding with @jakezneal/hola',
        });
    });

    test('--force has no effect', async () => {
        const withForce = createProject({ manifest: declared });
        const without = createProject({ manifest: declared });

        const forced = await holaTool.run({ cwd: withForce, force: true });
        const plain = await holaTool.run({ cwd: without, force: false });

        expect(forced).toEqual(plain);
        expect(snapshot(withForce)).toEqual(snapshot(without));
    });

    test('uses the detected settings without confirm (--yes)', async () => {
        const cwd = createProject({ manifest: declared });

        await expect(holaTool.run({ cwd, force: false })).resolves.toEqual([
            { level: 'success', text: 'Created .hola.config.js' },
            { level: 'success', text: 'Added script: make:component' },
            {
                level: 'info',
                text: 'Make a component with: pnpm make:component ui/AppAlert',
            },
        ]);
        expect(readText(cwd, '.hola.config.js')).toBe(vueDetected);
    });

    test('shows the plan lines when it confirms', async () => {
        const cwd = createProject({
            manifest: declared,
            files: { '.hola.config.ts': '' },
        });
        const confirm = vi.fn(async () => false);

        await expect(
            holaTool.run({ cwd, force: false, confirm }),
        ).resolves.toEqual([{ level: 'info', text: 'Left Hola unchanged' }]);
        expect(confirm).toHaveBeenCalledWith({
            lines: [
                'Leave .hola.config.ts alone (Hola already has a config)',
                'Add script: make:component',
            ],
            destructive: false,
        });
    });
});
