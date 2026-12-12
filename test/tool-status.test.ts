import * as childProcess from 'node:child_process';
import {
    mkdirSync,
    readFileSync,
    renameSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { runInstall } from '../src/project/install';
import { tools, updatableToolNames } from '../src/tools';
import { addHola, isHolaSetUp } from '../src/tools/hola';
import { addOxlint, isOxlintSetUp } from '../src/tools/oxlint';
import { addPrettier, isPrettierSetUp } from '../src/tools/prettier';
import { addPrimer, isPrimerSetUp } from '../src/tools/primer';
import { addShield, isShieldInstalled } from '../src/tools/shield';
import type { Tool, ToolStatus } from '../src/tools/types';
import { fakeInstaller } from './helpers/installer';
import {
    cleanupProjects,
    createProject,
    readJson,
    serialiseManifest,
    snapshot,
} from './helpers/project';

vi.mock('node:child_process', async (importOriginal) => {
    const actual = await importOriginal<typeof import('node:child_process')>();

    return {
        ...actual,
        spawn: vi.fn(actual.spawn),
        spawnSync: vi.fn(actual.spawnSync),
        execFile: vi.fn(actual.execFile),
        execFileSync: vi.fn(actual.execFileSync),
        exec: vi.fn(actual.exec),
        execSync: vi.fn(actual.execSync),
    };
});

vi.mock('../src/project/install', async (importOriginal) => {
    const actual =
        await importOriginal<typeof import('../src/project/install')>();

    return { ...actual, runInstall: vi.fn(actual.runInstall) };
});

const posixOnly = test.skipIf(process.platform === 'win32');

const processCalls = () => [
    childProcess.spawn,
    childProcess.spawnSync,
    childProcess.execFile,
    childProcess.execFileSync,
    childProcess.exec,
    childProcess.execSync,
];

beforeEach(() => {
    vi.clearAllMocks();
});

afterEach(() => {
    cleanupProjects();
});

const ticked: ToolStatus = { ticked: true };
const setUp: ToolStatus = { ticked: false, note: 'already set up' };
const noFramework: ToolStatus = {
    ticked: false,
    note: 'no React or Vue found',
};

/**
 * Runs the tool's status check and asserts it was read-only (AC4): the
 * project's files are unchanged, and no installer or process ran.
 */
const statusOf = async (tool: Tool, cwd: string): Promise<ToolStatus> => {
    const before = snapshot(cwd);
    const manifest = readFileSync(join(cwd, 'package.json'));

    vi.clearAllMocks();

    const status = await tool.status(cwd);

    expect(snapshot(cwd)).toEqual(before);
    expect(readFileSync(join(cwd, 'package.json'))).toEqual(manifest);
    expect(runInstall).not.toHaveBeenCalled();

    for (const call of processCalls()) {
        expect(call).not.toHaveBeenCalled();
    }

    return status;
};

const writeManifest = (cwd: string, manifest: Record<string, unknown>) => {
    writeFileSync(join(cwd, 'package.json'), serialiseManifest(manifest));
};

const installedPackage = (cwd: string, name: string, version: string): void => {
    mkdirSync(join(cwd, 'node_modules', name), { recursive: true });
    writeFileSync(
        join(cwd, 'node_modules', name, 'package.json'),
        JSON.stringify({ name, version }),
    );
};

describe('the registry (AC1)', () => {
    test('every tool has a status check and a bracket-free description', () => {
        expect(
            Object.values(tools).map(({ name, description }) => [
                name,
                description,
            ]),
        ).toEqual([
            ['prettier', 'Prettier with @jakezneal/prettier-config'],
            ['oxlint', 'oxlint with @jakezneal/oxlint-config'],
            ['hola', 'Hola component scaffolding with @jakezneal/hola'],
            [
                'primer',
                'AGENTS.md, CLAUDE.md and skills with @jakezneal/primer',
            ],
            [
                'shield',
                'Agent team for Claude Code, Codex and Cursor with @jakezneal/shield',
            ],
        ]);

        for (const tool of Object.values(tools)) {
            expect(typeof tool.status).toBe('function');
        }
    });
});

describe('prettier status (AC2, AC4)', () => {
    const prettier = tools.prettier as Tool;

    test('a fresh project starts ticked', async () => {
        const cwd = createProject();

        await expect(statusOf(prettier, cwd)).resolves.toEqual(ticked);
        await expect(isPrettierSetUp(cwd)).resolves.toBe(false);
    });

    test('after forge add prettier --yes it is already set up', async () => {
        const cwd = createProject();
        const installer = fakeInstaller();

        await addPrettier({ cwd, install: installer.install });

        expect(installer.calls).toHaveLength(1);
        await expect(statusOf(prettier, cwd)).resolves.toEqual(setUp);
    });

    test('a missing format script starts ticked', async () => {
        const cwd = createProject();

        await addPrettier({ cwd, install: fakeInstaller().install });

        const manifest = readJson(cwd, 'package.json');
        const { format: _format, ...scripts } = manifest.scripts as Record<
            string,
            string
        >;

        writeManifest(cwd, { ...manifest, scripts });

        await expect(statusOf(prettier, cwd)).resolves.toEqual(ticked);
        await expect(isPrettierSetUp(cwd)).resolves.toBe(false);
    });

    test('Prettier 2 starts ticked with no note (its check throws)', async () => {
        const cwd = createProject({
            manifest: {
                name: 'fixture',
                devDependencies: { prettier: '^2.8.0' },
            },
        });

        await expect(statusOf(prettier, cwd)).resolves.toEqual(ticked);
        await expect(isPrettierSetUp(cwd)).rejects.toThrow(
            'Forge needs Prettier 3',
        );
    });

    test('a config to migrate starts ticked', async () => {
        const cwd = createProject({
            files: { '.prettierrc.json': '{"semi": false}' },
        });

        await expect(statusOf(prettier, cwd)).resolves.toEqual(ticked);
        // False, not a throw: the check plans with mayDelete, so a config to
        // migrate doesn't stop for --force.
        await expect(isPrettierSetUp(cwd)).resolves.toBe(false);
    });
});

describe('oxlint status (AC2, AC4)', () => {
    const oxlint = tools.oxlint as Tool;
    const esm = () => createProject({ manifest: { type: 'module' } });

    test('a fresh project starts ticked', async () => {
        const cwd = esm();

        await expect(statusOf(oxlint, cwd)).resolves.toEqual(ticked);
        expect(isOxlintSetUp(cwd)).toBe(false);
    });

    test('after forge add oxlint --yes it is already set up', async () => {
        const cwd = esm();
        const installer = fakeInstaller();

        await addOxlint({
            cwd,
            install: installer.install,
            nodeVersion: '24.0.0',
        });

        expect(installer.calls).toHaveLength(1);
        await expect(statusOf(oxlint, cwd)).resolves.toEqual(setUp);
    });

    test('oxlint 1.98 starts ticked with no note (its check throws)', async () => {
        const cwd = createProject({
            manifest: {
                type: 'module',
                devDependencies: { oxlint: '^1.98.0' },
            },
        });

        installedPackage(cwd, 'oxlint', '1.98.0');

        await expect(statusOf(oxlint, cwd)).resolves.toEqual(ticked);
        expect(() => isOxlintSetUp(cwd)).toThrow('oxlint 1.98.0 is installed');
    });
});

describe('hola status (AC2, AC3, AC4)', () => {
    const hola = tools.hola as Tool;
    const withDependencies = (dependencies: Record<string, string>) =>
        createProject({ manifest: { name: 'fixture', dependencies } });

    test('no React or Vue and no config starts unticked with a note', async () => {
        const cwd = createProject();

        await expect(statusOf(hola, cwd)).resolves.toEqual(noFramework);
        // False, not a throw: with no config the check doesn't plan, which
        // would stop in a project with no single framework.
        await expect(isHolaSetUp(cwd)).resolves.toBe(false);
    });

    test.each([
        [{ react: '^19.0.0' }],
        [{ next: '^16.0.0' }],
        [{ vue: '^3.5.0' }],
        [{ nuxt: '^4.0.0' }],
        [{ react: '^19.0.0', vue: '^3.5.0' }],
    ])('%o starts ticked', async (dependencies) => {
        const cwd = withDependencies(dependencies);

        await expect(statusOf(hola, cwd)).resolves.toEqual(ticked);
        await expect(isHolaSetUp(cwd)).resolves.toBe(false);
    });

    test('devDependencies count too', async () => {
        const cwd = createProject({
            manifest: { name: 'fixture', devDependencies: { vue: '^3.5.0' } },
        });

        await expect(statusOf(hola, cwd)).resolves.toEqual(ticked);
        await expect(isHolaSetUp(cwd)).resolves.toBe(false);
    });

    test('names must match exactly', async () => {
        const cwd = withDependencies({ '@vitejs/plugin-react': '^5.0.0' });

        await expect(statusOf(hola, cwd)).resolves.toEqual(noFramework);
        await expect(isHolaSetUp(cwd)).resolves.toBe(false);
    });

    test('after forge add hola --yes it is already set up, whatever the framework', async () => {
        const cwd = withDependencies({ react: '^19.0.0' });
        const installer = fakeInstaller();

        await addHola({ cwd, install: installer.install });

        expect(installer.calls).toHaveLength(1);
        await expect(statusOf(hola, cwd)).resolves.toEqual(setUp);

        const { dependencies: _dependencies, ...manifest } = readJson(
            cwd,
            'package.json',
        );

        writeManifest(cwd, manifest);

        await expect(statusOf(hola, cwd)).resolves.toEqual(setUp);
    });

    test('a config without Hola declared starts ticked in a React project', async () => {
        const cwd = createProject({
            manifest: {
                name: 'fixture',
                dependencies: { react: '^19.0.0' },
                scripts: { 'make:component': 'hola make:component' },
            },
            files: { '.hola.config.js': 'export default {};\n' },
        });

        await expect(statusOf(hola, cwd)).resolves.toEqual(ticked);
        await expect(isHolaSetUp(cwd)).resolves.toBe(false);
    });

    posixOnly(
        'a set-up check that throws counts as not set up (symlinked package.json)',
        async () => {
            const cases: [Record<string, string>, ToolStatus][] = [
                [{ react: '^19.0.0' }, ticked],
                [{}, noFramework],
            ];

            for (const [dependencies, expected] of cases) {
                const cwd = createProject({
                    manifest: {
                        name: 'fixture',
                        dependencies,
                        devDependencies: { '@jakezneal/hola': '^1.11.0' },
                    },
                    files: { '.hola.config.js': 'export default {};\n' },
                });

                renameSync(
                    join(cwd, 'package.json'),
                    join(cwd, 'real-package.json'),
                );
                symlinkSync('real-package.json', join(cwd, 'package.json'));

                await expect(statusOf(hola, cwd)).resolves.toEqual(expected);
                await expect(isHolaSetUp(cwd)).rejects.toThrow(
                    'package.json is a symlink',
                );
            }
        },
    );
});

describe('primer status (AC2, AC4)', () => {
    const primer = tools.primer as Tool;
    const demo = {
        name: 'demo-lib',
        description: 'a tiny maths library',
        scripts: { test: 'vitest run', build: 'tsdown' },
        devDependencies: { typescript: '^5.9.0', vitest: '^4.0.0' },
    };

    test('a project without AGENTS.md or CLAUDE.md starts ticked', async () => {
        const cwd = createProject();

        await expect(statusOf(primer, cwd)).resolves.toEqual(ticked);
        expect(isPrimerSetUp(cwd)).toBe(false);
    });

    test('AGENTS.md alone starts ticked', async () => {
        const cwd = createProject({ files: { 'AGENTS.md': '# Notes\n' } });

        await expect(statusOf(primer, cwd)).resolves.toEqual(ticked);
        expect(isPrimerSetUp(cwd)).toBe(false);
    });

    test('a CLAUDE.md import without AGENTS.md starts ticked', async () => {
        const cwd = createProject({ files: { 'CLAUDE.md': '@AGENTS.md\n' } });

        await expect(statusOf(primer, cwd)).resolves.toEqual(ticked);
        expect(isPrimerSetUp(cwd)).toBe(false);
    });

    test('AGENTS.md and a CLAUDE.md without the import starts ticked', async () => {
        const cwd = createProject({
            files: { 'AGENTS.md': '# Notes\n', 'CLAUDE.md': '# Claude\n' },
        });

        await expect(statusOf(primer, cwd)).resolves.toEqual(ticked);
        expect(isPrimerSetUp(cwd)).toBe(false);
    });

    test('AGENTS.md and a CLAUDE.md importing ./AGENTS.md is already set up', async () => {
        const cwd = createProject({
            files: {
                'AGENTS.md': '# Notes\n',
                'CLAUDE.md': '# Claude\n\n@./AGENTS.md\n',
            },
        });

        await expect(statusOf(primer, cwd)).resolves.toEqual(setUp);
    });

    posixOnly(
        'a symlinked AGENTS.md and an importing CLAUDE.md is already set up',
        async () => {
            const cwd = createProject({
                files: {
                    'notes.md': '# Notes\n',
                    'CLAUDE.md': '@AGENTS.md\n',
                },
            });

            symlinkSync('notes.md', join(cwd, 'AGENTS.md'));

            await expect(statusOf(primer, cwd)).resolves.toEqual(setUp);
        },
    );

    test('after forge add primer --yes it is already set up', async () => {
        const cwd = createProject({ manifest: demo });

        await addPrimer({ cwd });

        await expect(statusOf(primer, cwd)).resolves.toEqual(setUp);
    });
});

describe('shield status (AC15)', () => {
    const shield = tools.shield as Tool;
    const withManifest = (create: (path: string) => void): string => {
        const cwd = createProject();

        mkdirSync(join(cwd, '.agents'));
        create(join(cwd, '.agents/shield.manifest'));

        return cwd;
    };

    test('a project without shield starts ticked', async () => {
        const cwd = createProject({ files: { 'AGENTS.md': '# Notes\n' } });

        await expect(statusOf(shield, cwd)).resolves.toEqual(ticked);
        expect(isShieldInstalled(cwd)).toBe(false);
    });

    test('an .agents folder without the manifest starts ticked', async () => {
        const cwd = createProject();

        mkdirSync(join(cwd, '.agents'));
        writeFileSync(join(cwd, '.agents/README.md'), '# Notes\n');

        await expect(statusOf(shield, cwd)).resolves.toEqual(ticked);
        expect(isShieldInstalled(cwd)).toBe(false);
    });

    test.each([
        ['a file', (path: string) => writeFileSync(path, '# shield\n')],
        ['a folder', (path: string) => mkdirSync(path)],
    ])('%s at the manifest path is already set up', async (_name, create) => {
        const cwd = withManifest(create);

        await expect(statusOf(shield, cwd)).resolves.toEqual(setUp);
    });

    posixOnly(
        'a dangling symlink at the manifest path is already set up',
        async () => {
            const cwd = withManifest((path) => symlinkSync('missing', path));

            await expect(statusOf(shield, cwd)).resolves.toEqual(setUp);
        },
    );

    test('after forge add shield --yes it is already set up', async () => {
        const cwd = createProject();

        await expect(addShield({ cwd })).resolves.toMatchObject({
            action: 'installed',
        });

        await expect(statusOf(shield, cwd)).resolves.toEqual(setUp);
    });
});

describe('forge update (update AC3)', () => {
    test('only shield can be updated', () => {
        expect(updatableToolNames).toEqual(['shield']);

        for (const name of ['prettier', 'oxlint', 'hola', 'primer']) {
            expect(tools[name]?.update).toBeUndefined();
        }
    });

    test('shield.update.isInstalled is read-only and starts no process', async () => {
        const isInstalled = tools.shield?.update?.isInstalled;
        const empty = createProject();
        const cwd = createProject();

        mkdirSync(join(cwd, '.agents'));
        writeFileSync(
            join(cwd, '.agents/shield.manifest'),
            '# shield 0.28.0\n',
        );

        const before = [snapshot(empty), snapshot(cwd)];

        vi.clearAllMocks();

        expect(await isInstalled?.(empty)).toBe(false);
        expect(await isInstalled?.(cwd)).toBe(true);
        expect([snapshot(empty), snapshot(cwd)]).toEqual(before);

        for (const call of processCalls()) {
            expect(call).not.toHaveBeenCalled();
        }
    });
});
