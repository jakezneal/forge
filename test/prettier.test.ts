import {
    chmodSync,
    mkdirSync,
    readFileSync,
    readlinkSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ForgeError } from '../src/errors';
import type { Installer } from '../src/project/install';
import type { InstallCommand } from '../src/project/package-manager';
import { addPrettier, type AddPrettierOptions } from '../src/tools/prettier';
import {
    ageFile,
    cleanupProjects,
    createProject,
    listFiles,
    modeOf,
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

const shared = '@jakezneal/prettier-config';
const organizeImports = 'prettier-plugin-organize-imports';
const packagejson = 'prettier-plugin-packagejson';
const sortImports = '@ianvs/prettier-plugin-sort-imports';
const tailwind = 'prettier-plugin-tailwindcss';
const both = [packagejson, sortImports];
const all = [...both, tailwind];
/** The `plugins` block Forge writes with both plugins. */
const bothPlugins = `    plugins: [
        '${packagejson}',
        '${sortImports}',
    ],
`;
/** The `plugins` block Forge writes with all three plugins. */
const allPlugins = `    plugins: [
        '${packagejson}',
        '${sortImports}',
        '${tailwind}',
    ],
`;
const lockfileBlock =
    '# Lockfiles\npackage-lock.json\npnpm-lock.yaml\nyarn.lock\nbun.lock\nbun.lockb\n';

const configText = (
    body: string,
): string => `import sharedConfig from '${shared}';

/**
 * @see https://prettier.io/docs/configuration
 * @type {import('prettier').Config}
 */
const config = {
    ...sharedConfig,
${body}};

export default config;
`;

interface FakeInstaller {
    install: Installer;
    calls: { command: InstallCommand; cwd: string }[];
}

/** Records calls and, like a real package manager, adds the packages to devDependencies. */
const fakeInstaller = (): FakeInstaller => {
    const calls: FakeInstaller['calls'] = [];

    return {
        calls,
        install: async (command, cwd) => {
            calls.push({ command, cwd });

            const path = join(cwd, 'package.json');
            const text = readFileSync(path, 'utf-8');
            const manifest = JSON.parse(text.replace(/^\uFEFF/, '')) as {
                devDependencies?: Record<string, string>;
            };
            const packages = command.args.filter((arg) => !arg.startsWith('-'));

            manifest.devDependencies = {
                ...manifest.devDependencies,
                ...Object.fromEntries(
                    packages.slice(1).map((name) => [name, '^3.0.0']),
                ),
            };
            writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
        },
    };
};

const failingInstaller: Installer = async () => {
    throw new ForgeError(
        'Install failed. Run it yourself, then re-run Forge: pnpm add',
    );
};

const run = (
    cwd: string,
    options: Partial<AddPrettierOptions> = {},
    installer = fakeInstaller(),
) => ({
    installer,
    result: addPrettier({ cwd, install: installer.install, ...options }),
});

describe('a fresh project (AC4, AC5)', () => {
    test('installs, writes the config and ignore file, and adds scripts', async () => {
        const cwd = createProject();
        const { installer, result } = run(cwd);

        await expect(result).resolves.toEqual({
            packageManager: 'pnpm',
            installed: ['prettier', shared, ...both],
            files: {
                written: ['prettier.config.mjs', '.prettierignore'],
                changed: ['package.json'],
                removed: [],
            },
            config: { action: 'created' },
            ignore: { action: 'created' },
            scripts: { added: ['format', 'format:check'], kept: [] },
            overrides: [],
            plugins: both,
        });
        expect(installer.calls).toEqual([
            {
                command: {
                    command: 'pnpm',
                    args: ['add', '--save-dev', 'prettier', shared, ...both],
                },
                cwd,
            },
        ]);
        expect(readText(cwd, 'prettier.config.mjs')).toBe(
            configText(bothPlugins),
        );
        expect(readText(cwd, '.prettierignore')).toBe(lockfileBlock);
        expect(readJson(cwd, 'package.json').scripts).toEqual({
            format: 'prettier --write .',
            'format:check': 'prettier --check .',
        });
    });

    test.each([
        ['without TypeScript', {}],
        ['with TypeScript 5', { devDependencies: { typescript: '^5' } }],
        ['with TypeScript 7', { devDependencies: { typescript: '^7.0.2' } }],
    ])(
        'adds both plugins without a chooser, %s (AC5)',
        async (_label, manifest) => {
            const cwd = createProject({ manifest });
            const { installer, result } = run(cwd);

            await expect(result).resolves.toMatchObject({ plugins: both });
            expect(installer.calls[0]?.command.args).toEqual([
                'add',
                '--save-dev',
                'prettier',
                shared,
                ...both,
            ]);
            expect(readText(cwd, 'prettier.config.mjs')).toBe(
                configText(bothPlugins),
            );
            expect(readText(cwd, 'prettier.config.mjs')).not.toContain(
                organizeImports,
            );
        },
    );
});

describe('the plugin choice (AC3, AC4, AC11, AC13)', () => {
    test.each([
        ['both', both, bothPlugins],
        [packagejson, [packagejson], `    plugins: ['${packagejson}'],\n`],
        [sortImports, [sortImports], `    plugins: ['${sortImports}'],\n`],
        ['none', [], ''],
    ])('writes the config with %s', async (_label, answer, body) => {
        const cwd = createProject();
        const choosePlugins = vi.fn(() => answer);
        const { installer, result } = run(cwd, { choosePlugins });

        await expect(result).resolves.toMatchObject({
            installed: ['prettier', shared, ...answer],
            config: { action: 'created' },
            ignore: { action: 'created' },
            scripts: { added: ['format', 'format:check'], kept: [] },
            plugins: answer,
        });
        expect(choosePlugins).toHaveBeenCalledTimes(1);
        expect(installer.calls[0]?.command.args).toEqual([
            'add',
            '--save-dev',
            'prettier',
            shared,
            ...answer,
        ]);
        expect(readText(cwd, 'prettier.config.mjs')).toBe(configText(body));
        expect(readText(cwd, '.prettierignore')).toBe(lockfileBlock);
    });

    test('ignores unknown names and duplicates in the answer (AC11)', async () => {
        const cwd = createProject();
        const { installer, result } = run(cwd, {
            choosePlugins: async () => [
                'prettier-plugin-evil; rm -rf /',
                sortImports,
                packagejson,
                sortImports,
            ],
        });

        await expect(result).resolves.toMatchObject({ plugins: both });
        expect(installer.calls[0]?.command.args).toEqual([
            'add',
            '--save-dev',
            'prettier',
            shared,
            ...both,
        ]);
    });

    test('leaves an unticked declared plugin in package.json (AC6)', async () => {
        const manifest = {
            name: 'fixture',
            devDependencies: {
                prettier: '^3.0.0',
                [shared]: '^0.3.0',
                [packagejson]: '^3.0.0',
            },
        };
        const cwd = createProject({ manifest });
        const choosePlugins = vi.fn(() => [sortImports]);
        const { installer, result } = run(cwd, { choosePlugins });

        await expect(result).resolves.toMatchObject({ plugins: [sortImports] });
        expect(choosePlugins).toHaveBeenCalledWith([
            { name: packagejson, installed: true },
            { name: sortImports, installed: false },
        ]);
        expect(installer.calls[0]?.command.args).toEqual([
            'add',
            '--save-dev',
            sortImports,
        ]);
        expect(readJson(cwd, 'package.json').devDependencies).toMatchObject(
            manifest.devDependencies,
        );
        expect(readText(cwd, 'prettier.config.mjs')).not.toContain(packagejson);
    });

    test('configures a ticked declared plugin without reinstalling it (AC6)', async () => {
        const cwd = createProject({
            manifest: { devDependencies: { [sortImports]: '^4.0.0' } },
        });
        const { installer, result } = run(cwd, {
            choosePlugins: () => both,
        });

        await expect(result).resolves.toMatchObject({ plugins: both });
        expect(installer.calls[0]?.command.args).toEqual([
            'add',
            '--save-dev',
            'prettier',
            shared,
            packagejson,
        ]);
        expect(readText(cwd, 'prettier.config.mjs')).toBe(
            configText(bothPlugins),
        );
    });

    test('asks before the confirmation', async () => {
        const order: string[] = [];
        const cwd = createProject();

        await run(cwd, {
            choosePlugins: () => {
                order.push('plugins');

                return both;
            },
            confirm: () => {
                order.push('confirm');

                return true;
            },
        }).result;

        expect(order).toEqual(['plugins', 'confirm']);
    });

    test('a cancelled question changes nothing (AC10)', async () => {
        const cwd = createProject({ files: { '.prettierignore': 'dist\n' } });
        const before = snapshot(cwd);
        const cancelled = Object.assign(new Error('Cancelled'), {
            name: 'PROMPT_CANCELLED',
        });
        const confirm = vi.fn(() => true);
        const { installer, result } = run(cwd, {
            choosePlugins: () => Promise.reject(cancelled),
            confirm,
        });

        await expect(result).rejects.toBe(cancelled);
        expect(confirm).not.toHaveBeenCalled();
        expect(installer.calls).toEqual([]);
        expect(snapshot(cwd)).toEqual(before);
    });
});

describe('Tailwind (AC2, AC5, AC6, AC7)', () => {
    const withTailwind = { devDependencies: { tailwindcss: '^4' } };

    test('adds the Tailwind plugin last without a chooser (AC5, AC7)', async () => {
        const cwd = createProject({ manifest: withTailwind });
        const { installer, result } = run(cwd);

        await expect(result).resolves.toMatchObject({
            installed: ['prettier', shared, ...all],
            plugins: all,
        });
        expect(installer.calls[0]?.command.args).toEqual([
            'add',
            '--save-dev',
            'prettier',
            shared,
            ...all,
        ]);
        expect(readText(cwd, 'prettier.config.mjs')).toBe(
            configText(allPlugins),
        );
    });

    test('offers the Tailwind plugin last to the chooser (AC2)', async () => {
        const cwd = createProject({ manifest: withTailwind });
        const choosePlugins = vi.fn(() => all);

        await run(cwd, { choosePlugins }).result;

        expect(choosePlugins).toHaveBeenCalledWith([
            { name: packagejson, installed: false },
            { name: sortImports, installed: false },
            { name: tailwind, installed: false },
        ]);
    });

    test('an unticked Tailwind plugin is neither installed nor configured (AC6)', async () => {
        const cwd = createProject({ manifest: withTailwind });
        const { installer, result } = run(cwd, {
            choosePlugins: () => [packagejson],
        });

        await expect(result).resolves.toMatchObject({
            plugins: [packagejson],
        });
        expect(installer.calls[0]?.command.args).toEqual([
            'add',
            '--save-dev',
            'prettier',
            shared,
            packagejson,
        ]);
        expect(readText(cwd, 'prettier.config.mjs')).toBe(
            configText(`    plugins: ['${packagejson}'],\n`),
        );
    });

    test('leaves an unticked declared Tailwind plugin in package.json (AC6)', async () => {
        const manifest = {
            name: 'fixture',
            devDependencies: {
                prettier: '^3.0.0',
                [shared]: '^0.3.0',
                tailwindcss: '^4',
                [tailwind]: '^0.8.1',
            },
        };
        const cwd = createProject({ manifest });
        const choosePlugins = vi.fn(() => both);
        const { result } = run(cwd, { choosePlugins });

        await expect(result).resolves.toMatchObject({ plugins: both });
        expect(choosePlugins).toHaveBeenCalledWith([
            { name: packagejson, installed: false },
            { name: sortImports, installed: false },
            { name: tailwind, installed: true },
        ]);
        expect(readJson(cwd, 'package.json').devDependencies).toMatchObject(
            manifest.devDependencies,
        );
        expect(readText(cwd, 'prettier.config.mjs')).not.toContain(tailwind);
    });

    test('moves a migrated Tailwind plugin to the end (AC7)', async () => {
        const cwd = createProject({
            manifest: withTailwind,
            files: {
                '.prettierrc.json': JSON.stringify({
                    plugins: [tailwind, 'prettier-plugin-svelte'],
                }),
            },
        });
        const choosePlugins = vi.fn(() => both);

        await expect(
            run(cwd, { force: true, choosePlugins }).result,
        ).resolves.toMatchObject({
            config: { action: 'migrated' },
            plugins: [...both, 'prettier-plugin-svelte', tailwind],
        });
        expect(choosePlugins).toHaveBeenCalledWith([
            { name: packagejson, installed: false },
            { name: sortImports, installed: false },
        ]);
        expect(readText(cwd, 'prettier.config.mjs')).toContain(`    plugins: [
        '${packagejson}',
        '${sortImports}',
        'prettier-plugin-svelte',
        '${tailwind}',
    ],
`);
    });

    test('a hand-written config gets the Tailwind plugin last in its snippet (AC7)', async () => {
        const existing = 'export default { semi: false };\n';
        const cwd = createProject({
            manifest: withTailwind,
            files: { 'prettier.config.js': existing },
        });
        const { result } = run(cwd);

        await expect(result).resolves.toMatchObject({
            installed: ['prettier', shared, ...all],
            config: {
                action: 'manual',
                snippet: `import sharedConfig from '${shared}';\n\n...sharedConfig,\nplugins: ['${packagejson}', '${sortImports}', '${tailwind}'],`,
            },
            plugins: all,
        });
        expect(readText(cwd, 'prettier.config.js')).toBe(existing);
    });
});

describe('package.json (AC7, AC8)', () => {
    test('keeps an existing script and the file format, and runs no install', async () => {
        const manifest = {
            name: 'fixture',
            scripts: { build: 'tsc', format: 'biome format' },
            devDependencies: {
                prettier: '^3.0.0',
                [shared]: '^0.3.0',
                [packagejson]: '^3.0.0',
                [sortImports]: '^4.0.0',
            },
        };
        const format = { indent: '\t', crlf: true, finalNewline: false };
        const cwd = createProject({ manifest, ...format });
        const { installer, result } = run(cwd);

        await expect(result).resolves.toMatchObject({
            installed: [],
            scripts: { added: ['format:check'], kept: ['format'] },
        });
        expect(installer.calls).toEqual([]);
        expect(readText(cwd, 'package.json')).toBe(
            serialiseManifest(
                {
                    ...manifest,
                    scripts: {
                        ...manifest.scripts,
                        'format:check': 'prettier --check .',
                    },
                },
                format,
            ),
        );
    });

    test('keeps a BOM', async () => {
        const manifest = {
            name: 'fixture',
            devDependencies: {
                prettier: '^3.0.0',
                [shared]: '^0.3.0',
                [packagejson]: '^3.0.0',
                [sortImports]: '^4.0.0',
            },
        };
        const cwd = createProject({ manifest, bom: true });

        await run(cwd).result;

        expect(readText(cwd, 'package.json').startsWith('\uFEFF{')).toBe(true);
    });
});

describe('an existing .prettierignore (AC9)', () => {
    test('appends the missing lockfiles and keeps the file mode', async () => {
        const cwd = createProject({
            files: { '.prettierignore': 'dist\nyarn.lock\n' },
        });

        chmodSync(join(cwd, '.prettierignore'), 0o600);

        await expect(run(cwd).result).resolves.toMatchObject({
            ignore: {
                action: 'appended',
                lines: [
                    'package-lock.json',
                    'pnpm-lock.yaml',
                    'bun.lock',
                    'bun.lockb',
                ],
            },
            files: { changed: ['.prettierignore', 'package.json'] },
        });
        expect(readText(cwd, '.prettierignore')).toBe(
            'dist\nyarn.lock\n\n# Lockfiles\npackage-lock.json\npnpm-lock.yaml\nbun.lock\nbun.lockb\n',
        );
        expect(modeOf(cwd, '.prettierignore')).toBe(0o600);
        expect(listFiles(cwd)).not.toContainEqual(
            expect.stringContaining('.tmp'),
        );
    });

    test('keeps bytes that are not valid UTF-8 as they are', async () => {
        const original = Buffer.from([0x64, 0xff, 0x0a]);
        const cwd = createProject();

        writeFileSync(join(cwd, '.prettierignore'), original);
        await run(cwd).result;

        const after = readFileSync(join(cwd, '.prettierignore'));

        expect(after.subarray(0, original.length)).toEqual(original);
    });

    test('leaves a complete file untouched', async () => {
        const cwd = createProject({
            files: {
                '.prettierignore': `dist\n${lockfileBlock}`,
            },
        });

        ageFile(cwd, '.prettierignore');

        const mtime = mtimeOf(cwd, '.prettierignore');

        await expect(run(cwd).result).resolves.toMatchObject({
            ignore: { action: 'unchanged' },
        });
        expect(readText(cwd, '.prettierignore')).toBe(`dist\n${lockfileBlock}`);
        expect(mtimeOf(cwd, '.prettierignore')).toBe(mtime);
    });

    test('leaves a symlink and its target alone', async () => {
        const cwd = createProject({ files: { 'ignore-target': 'dist\n' } });

        symlinkSync(join(cwd, 'ignore-target'), join(cwd, '.prettierignore'));

        await expect(run(cwd).result).resolves.toMatchObject({
            ignore: { action: 'notRegular' },
        });
        expect(readlinkSync(join(cwd, '.prettierignore'))).toBe(
            join(cwd, 'ignore-target'),
        );
        expect(readText(cwd, 'ignore-target')).toBe('dist\n');
    });

    test('leaves a directory alone', async () => {
        const cwd = createProject();

        mkdirSync(join(cwd, '.prettierignore'));

        await expect(run(cwd).result).resolves.toMatchObject({
            ignore: { action: 'notRegular' },
        });
        expect(listFiles(join(cwd, '.prettierignore'))).toEqual([]);
    });

    test('re-reads the file before appending', async () => {
        const cwd = createProject({ files: { '.prettierignore': 'dist\n' } });
        const installer = fakeInstaller();
        const install: Installer = async (command, dir) => {
            await installer.install(command, dir);
            writeFileSync(
                join(cwd, '.prettierignore'),
                'dist\nbuild\npackage-lock.json\n',
            );
        };

        await expect(addPrettier({ cwd, install })).resolves.toMatchObject({
            ignore: {
                action: 'appended',
                lines: ['pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'],
            },
        });
        expect(readText(cwd, '.prettierignore')).toBe(
            'dist\nbuild\npackage-lock.json\n\n# Lockfiles\npnpm-lock.yaml\nyarn.lock\nbun.lock\nbun.lockb\n',
        );
    });
});

describe('data configs (AC10)', () => {
    const rc = JSON.stringify({
        $schema: 'https://json.schemastore.org/prettierrc',
        semi: false,
        printWidth: 100,
        plugins: ['prettier-plugin-tailwindcss'],
    });

    test('migrates .prettierrc.json with --force', async () => {
        const cwd = createProject({
            manifest: { devDependencies: { typescript: '^5' } },
            files: { '.prettierrc.json': rc },
        });

        await expect(run(cwd, { force: true }).result).resolves.toMatchObject({
            config: { action: 'migrated', source: '.prettierrc.json' },
            overrides: ['semi', 'printWidth', 'plugins'],
            files: {
                written: ['prettier.config.mjs', '.prettierignore'],
                removed: ['.prettierrc.json'],
            },
            plugins: [...both, 'prettier-plugin-tailwindcss'],
        });
        expect(readText(cwd, 'prettier.config.mjs')).toBe(
            configText(`    // Kept from .prettierrc.json
    semi: false,
    printWidth: 100,
    plugins: [
        '${packagejson}',
        '${sortImports}',
        'prettier-plugin-tailwindcss',
    ],
`),
        );
        expect(listFiles(cwd)).not.toContain('.prettierrc.json');
    });

    test('migrates the prettier key in package.json', async () => {
        const cwd = createProject({
            manifest: { name: 'fixture', prettier: { semi: false } },
        });

        await expect(run(cwd, { force: true }).result).resolves.toMatchObject({
            config: { action: 'migrated', source: 'package.json' },
            overrides: ['semi'],
            files: { removed: [] },
        });
        expect(readJson(cwd, 'package.json')).not.toHaveProperty('prettier');
        expect(readText(cwd, 'prettier.config.mjs')).toContain(
            '    // Kept from package.json\n    semi: false,\n',
        );
    });

    test('stops without --force or a confirmation, and changes nothing', async () => {
        const cwd = createProject({ files: { '.prettierrc.json': rc } });
        const before = snapshot(cwd);
        const { installer, result } = run(cwd);

        await expect(result).rejects.toThrow(
            'Deleting .prettierrc.json needs your OK. Re-run with --force to allow it.',
        );
        expect(installer.calls).toEqual([]);
        expect(snapshot(cwd)).toEqual(before);
    });

    test('names the package.json key when that is the source', async () => {
        const cwd = createProject({ manifest: { prettier: { semi: false } } });

        await expect(run(cwd).result).rejects.toThrow(
            'Removing the prettier key from package.json needs your OK. Re-run with --force to allow it.',
        );
    });

    test.each([
        [
            '.prettierrc.json',
            { files: { '.prettierrc.json': rc } },
            'Deleting .prettierrc.json needs your OK. Re-run with --force to allow it.',
        ],
        [
            'the package.json key',
            { manifest: { prettier: { semi: false } } },
            'Removing the prettier key from package.json needs your OK. Re-run with --force to allow it.',
        ],
    ])(
        'stops before asking about plugins without --force or a confirmation, migrating %s',
        async (_label, project, message) => {
            const cwd = createProject(project);
            const before = snapshot(cwd);
            const choosePlugins = vi.fn(() => both);
            const { installer, result } = run(cwd, { choosePlugins });

            await expect(result).rejects.toThrow(new ForgeError(message));
            expect(choosePlugins).not.toHaveBeenCalled();
            expect(installer.calls).toEqual([]);
            expect(snapshot(cwd)).toEqual(before);
        },
    );

    test('asks about plugins when migrating with --force and no confirmation', async () => {
        const cwd = createProject({ files: { '.prettierrc.json': rc } });
        const choosePlugins = vi.fn(() => [packagejson]);

        await expect(
            run(cwd, { force: true, choosePlugins }).result,
        ).resolves.toMatchObject({
            config: { action: 'migrated' },
            plugins: [packagejson, 'prettier-plugin-tailwindcss'],
        });
        expect(choosePlugins).toHaveBeenCalledOnce();
    });

    test('migrates after a confirmation, without --force', async () => {
        const cwd = createProject({ files: { '.prettierrc.json': rc } });
        const confirm = vi.fn(() => true);

        await expect(run(cwd, { confirm }).result).resolves.toMatchObject({
            config: { action: 'migrated' },
        });
        expect(confirm).toHaveBeenCalledWith(
            expect.objectContaining({ destructive: true }),
        );
    });

    test("doesn't remove the old config when prettier.config.mjs appears first", async () => {
        const cwd = createProject({ files: { '.prettierrc.json': rc } });
        const installer = fakeInstaller();
        const install: Installer = async (command, dir) => {
            await installer.install(command, dir);
            writeFileSync(join(cwd, 'prettier.config.mjs'), 'mine');
        };

        await expect(
            addPrettier({ cwd, force: true, install }),
        ).rejects.toThrow(ForgeError);
        expect(readText(cwd, '.prettierrc.json')).toBe(rc);
        expect(readText(cwd, 'prettier.config.mjs')).toBe('mine');
        expect(listFiles(cwd)).not.toContain('.prettierignore');
        expect(readJson(cwd, 'package.json')).not.toHaveProperty('scripts');
    });

    /** An installer that also runs `after` in the project, as if the user changed something meanwhile. */
    const installThen = (after: (cwd: string) => void): Installer => {
        const installer = fakeInstaller();

        return async (command, dir) => {
            await installer.install(command, dir);
            after(dir);
        };
    };

    test('says to delete the old file when it stops after writing the new config', async () => {
        const cwd = createProject({ files: { '.prettierrc.json': rc } });
        const install = installThen((dir) =>
            writeFileSync(join(dir, '.prettierignore'), 'mine\n'),
        );

        await expect(
            addPrettier({ cwd, force: true, install }),
        ).rejects.toThrow(
            new ForgeError(
                ".prettierignore already exists, so Forge didn't write it. Forge stopped after it installed prettier, @jakezneal/prettier-config, prettier-plugin-packagejson, @ianvs/prettier-plugin-sort-imports, created prettier.config.mjs. Delete .prettierrc.json yourself so Prettier uses prettier.config.mjs, then re-run Forge to finish.",
            ),
        );
        expect(readText(cwd, '.prettierrc.json')).toBe(rc);
    });

    test('says to delete the old file when deleting it fails', async () => {
        const cwd = createProject({ files: { '.prettierrc.json': rc } });
        const install = installThen((dir) => {
            rmSync(join(dir, '.prettierrc.json'));
            mkdirSync(join(dir, '.prettierrc.json'));
        });

        await expect(
            addPrettier({ cwd, force: true, install }),
        ).rejects.toThrow(
            new ForgeError(
                ".prettierrc.json isn't a regular file, so Forge left it alone. Forge stopped after it installed prettier, @jakezneal/prettier-config, prettier-plugin-packagejson, @ianvs/prettier-plugin-sort-imports, created prettier.config.mjs, created .prettierignore, updated package.json. Delete .prettierrc.json yourself so Prettier uses prettier.config.mjs, then re-run Forge to finish.",
            ),
        );
    });

    test('says to remove the package.json key when it stops after writing the new config', async () => {
        const cwd = createProject({ manifest: { prettier: { semi: false } } });
        const install = installThen((dir) =>
            writeFileSync(join(dir, '.prettierignore'), 'mine\n'),
        );

        await expect(
            addPrettier({ cwd, force: true, install }),
        ).rejects.toThrow(
            new ForgeError(
                ".prettierignore already exists, so Forge didn't write it. Forge stopped after it installed prettier, @jakezneal/prettier-config, prettier-plugin-packagejson, @ianvs/prettier-plugin-sort-imports, created prettier.config.mjs. Remove the prettier key from package.json yourself so Prettier uses prettier.config.mjs, then re-run Forge to finish.",
            ),
        );
        expect(readJson(cwd, 'package.json')).toHaveProperty('prettier');
    });

    test('a rerun finishes after the old config is deleted by hand', async () => {
        const cwd = createProject({ files: { '.prettierrc.json': rc } });
        const install = installThen((dir) =>
            writeFileSync(join(dir, '.prettierignore'), 'mine\n'),
        );

        await expect(
            addPrettier({ cwd, force: true, install }),
        ).rejects.toThrow(ForgeError);
        rmSync(join(cwd, '.prettierrc.json'));

        await expect(run(cwd, { force: true }).result).resolves.toMatchObject({
            config: { action: 'already', source: 'prettier.config.mjs' },
            scripts: { added: ['format', 'format:check'] },
        });
    });
});

describe('existing configs left alone (AC11, AC12)', () => {
    test('a config that already uses the shared config', async () => {
        const existing = `import c from '${shared}';\nexport default { ...c, semi: false };\n`;
        const cwd = createProject({
            manifest: { devDependencies: { typescript: '^5' } },
            files: {
                'prettier.config.mjs': existing,
                '.prettierignore': 'dist\n',
            },
        });
        const choosePlugins = vi.fn(() => both);
        const { installer, result } = run(cwd, { choosePlugins });

        await expect(result).resolves.toMatchObject({
            installed: ['prettier', shared],
            config: { action: 'already', source: 'prettier.config.mjs' },
            scripts: { added: ['format', 'format:check'] },
            ignore: { action: 'appended' },
            plugins: [],
        });
        expect(choosePlugins).not.toHaveBeenCalled();
        expect(installer.calls).toHaveLength(1);
        expect(readText(cwd, 'prettier.config.mjs')).toBe(existing);
    });

    test('a hand-written config gets a snippet and is left alone', async () => {
        const existing = 'export default { semi: false };\n';
        const cwd = createProject({
            manifest: { devDependencies: { typescript: '^5' } },
            files: { 'prettier.config.js': existing },
        });
        const { installer, result } = run(cwd);

        await expect(result).resolves.toMatchObject({
            installed: ['prettier', shared, ...both],
            config: {
                action: 'manual',
                sources: ['prettier.config.js'],
                snippet: `import sharedConfig from '${shared}';\n\n...sharedConfig,\nplugins: ['${packagejson}', '${sortImports}'],`,
            },
            plugins: both,
            ignore: { action: 'created' },
            scripts: { added: ['format', 'format:check'] },
        });
        expect(installer.calls).toHaveLength(1);
        expect(readText(cwd, 'prettier.config.js')).toBe(existing);
        expect(listFiles(cwd)).not.toContain('prettier.config.mjs');
    });

    test('a hand-written config lists only the chosen plugins (AC9)', async () => {
        const cwd = createProject({
            files: { 'prettier.config.js': 'export default {};\n' },
        });
        const { installer, result } = run(cwd, {
            choosePlugins: () => [],
        });

        await expect(result).resolves.toMatchObject({
            installed: ['prettier', shared],
            config: {
                action: 'manual',
                snippet: `import sharedConfig from '${shared}';\n\n...sharedConfig,`,
            },
            plugins: [],
        });
        expect(installer.calls[0]?.command.args).toEqual([
            'add',
            '--save-dev',
            'prettier',
            shared,
        ]);
    });

    test("a hand-written config with a sorter doesn't get sort-imports (AC9)", async () => {
        const existing = `export default { plugins: ['${organizeImports}'] };\n`;
        const cwd = createProject({
            files: { 'prettier.config.js': existing },
        });
        const choosePlugins = vi.fn(() => both);
        const { result } = run(cwd, { choosePlugins });

        await expect(result).resolves.toMatchObject({
            installed: ['prettier', shared, packagejson],
            config: {
                snippet: `import sharedConfig from '${shared}';\n\n...sharedConfig,\nplugins: ['${packagejson}'],`,
            },
            plugins: [packagejson],
        });
        expect(choosePlugins).toHaveBeenCalledWith([
            { name: packagejson, installed: false },
        ]);
        expect(readText(cwd, 'prettier.config.js')).toBe(existing);
    });

    test("a settled hand-written config isn't asked about and lists the plugins (AC9)", async () => {
        const cwd = createProject({
            manifest: {
                scripts: { format: 'x', 'format:check': 'y' },
                devDependencies: {
                    prettier: '^3.0.0',
                    [shared]: '^0.3.0',
                    [packagejson]: '^3.0.0',
                    [sortImports]: '^4.0.0',
                },
            },
            files: {
                'prettier.config.js': 'export default {};\n',
                '.prettierignore': lockfileBlock,
            },
        });
        const before = snapshot(cwd);
        const choosePlugins = vi.fn(() => []);
        const confirm = vi.fn(() => true);
        const { installer, result } = run(cwd, { choosePlugins, confirm });

        await expect(result).resolves.toMatchObject({
            installed: [],
            config: {
                action: 'manual',
                snippet: `import sharedConfig from '${shared}';\n\n...sharedConfig,\nplugins: ['${packagejson}', '${sortImports}'],`,
            },
            plugins: both,
        });
        expect(choosePlugins).not.toHaveBeenCalled();
        expect(confirm).not.toHaveBeenCalled();
        expect(installer.calls).toEqual([]);
        expect(snapshot(cwd)).toEqual(before);
    });
});

describe('a second run (AC8, AC14)', () => {
    test.each([
        ['a JavaScript project', {}, undefined],
        [
            'a TypeScript project',
            { devDependencies: { typescript: '^5' } },
            undefined,
        ],
        ['a project with both plugins chosen', {}, both],
        ['a project with no plugins chosen', {}, []],
        ['a project with packagejson chosen', {}, [packagejson]],
        [
            'a Tailwind project (AC9)',
            { devDependencies: { tailwindcss: '^4' } },
            undefined,
        ],
        [
            'a Tailwind project with the Tailwind plugin unticked (AC9)',
            { devDependencies: { tailwindcss: '^4' } },
            both,
        ],
    ])('changes nothing in %s', async (_label, manifest, answer) => {
        const cwd = createProject({ manifest });

        await run(
            cwd,
            answer === undefined ? {} : { choosePlugins: () => answer },
        ).result;

        const before = snapshot(cwd);
        const confirm = vi.fn(() => true);
        const choosePlugins = vi.fn(() => both);
        const { installer, result } = run(cwd, { confirm, choosePlugins });

        await expect(result).resolves.toEqual({
            packageManager: 'pnpm',
            installed: [],
            files: { written: [], changed: [], removed: [] },
            config: { action: 'already', source: 'prettier.config.mjs' },
            ignore: { action: 'unchanged' },
            scripts: { added: [], kept: ['format', 'format:check'] },
            overrides: [],
            plugins: [],
        });
        expect(installer.calls).toEqual([]);
        expect(confirm).not.toHaveBeenCalled();
        expect(choosePlugins).not.toHaveBeenCalled();
        expect(snapshot(cwd)).toEqual(before);
    });
});

describe('safety (AC15, AC16)', () => {
    test('stops before installing when package.json is a symlink', async () => {
        const cwd = createProject({ manifest: false });
        const target = createProject({ lockfile: false });
        const targetText = readText(target, 'package.json');

        symlinkSync(join(target, 'package.json'), join(cwd, 'package.json'));

        const before = snapshot(cwd);
        const { installer, result } = run(cwd);

        await expect(result).rejects.toThrow(ForgeError);
        expect(installer.calls).toEqual([]);
        expect(readText(target, 'package.json')).toBe(targetText);
        expect(snapshot(cwd)).toEqual(before);
    });

    test('writes nothing when the install fails', async () => {
        const cwd = createProject({ files: { '.prettierignore': 'dist\n' } });
        const before = snapshot(cwd);

        await expect(
            addPrettier({ cwd, install: failingInstaller }),
        ).rejects.toThrow('Install failed.');
        expect(snapshot(cwd)).toEqual(before);
    });
});

describe('confirmation (AC17)', () => {
    test('declining changes nothing, .prettierignore included', async () => {
        const cwd = createProject({ files: { '.prettierignore': 'dist\n' } });
        const before = snapshot(cwd);
        const confirm = vi.fn(() => false);
        const choosePlugins = vi.fn(() => both);
        const { installer, result } = run(cwd, { confirm, choosePlugins });

        await expect(result).resolves.toEqual({
            packageManager: 'pnpm',
            installed: [],
            files: { written: [], changed: [], removed: [] },
            config: { action: 'declined' },
            ignore: { action: 'unchanged' },
            scripts: { added: [], kept: [] },
            overrides: [],
            plugins: [],
        });
        expect(choosePlugins).toHaveBeenCalledTimes(1);
        expect(confirm).toHaveBeenCalledWith(
            expect.objectContaining({
                destructive: false,
                ignore: { kind: 'append', missing: expect.any(Array) },
            }),
        );
        expect(installer.calls).toEqual([]);
        expect(snapshot(cwd)).toEqual(before);
    });
});

describe('the library (AC18)', () => {
    test('prints nothing', async () => {
        const stdout = vi.spyOn(process.stdout, 'write');
        const stderr = vi.spyOn(process.stderr, 'write');
        const cwd = createProject({
            manifest: { devDependencies: { typescript: '^5' } },
            files: { '.prettierrc.json': '{"semi": false}' },
        });

        await run(cwd, { force: true }).result;
        await run(cwd).result;
        await run(createProject(), { choosePlugins: () => [packagejson] })
            .result;

        expect(stdout).not.toHaveBeenCalled();
        expect(stderr).not.toHaveBeenCalled();
    });
});
