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
import {
    addPrimer,
    type AddPrimerOptions,
    type PrimerPlan,
} from '../src/tools/primer';
import type { PrimerSettings } from '../src/tools/primer/settings';
import { demoSettings, primedAgents } from './helpers/primer';
import {
    ageFile,
    cleanupProjects,
    createProject,
    listFiles,
    modeOf,
    mtimeOf,
    readText,
    serialiseManifest,
    snapshot,
    tempDir,
} from './helpers/project';

const posixOnly = test.skipIf(process.platform === 'win32');

afterEach(() => {
    cleanupProjects();
    vi.restoreAllMocks();
});

const demo = {
    name: 'demo-lib',
    description: 'a tiny maths library',
    scripts: { test: 'vitest run', build: 'tsdown' },
    devDependencies: { typescript: '^5.9.0', vitest: '^4.0.0' },
};

const settings: PrimerSettings = demoSettings;

const noSkills = { installed: [], suggested: [], blocked: false };

const existingAgents = '# Project notes\n\n- Use tabs.\n';

const fresh = (files: Record<string, string> = {}) =>
    createProject({ manifest: demo, files });

/** What prime() writes as AGENTS.md in a copy of a fresh demo project. */
const primerAgents = async (context = settings): Promise<string> =>
    primedAgents(fresh(), context);

describe('a fresh project with --yes (AC4, AC20)', () => {
    test("writes Primer's AGENTS.md and CLAUDE.md", async () => {
        const cwd = fresh();
        const manifest = readFileSync(join(cwd, 'package.json'));
        const primed = await primedAgents(cwd, settings);

        await expect(addPrimer({ cwd })).resolves.toEqual({
            declined: false,
            agents: { action: 'created' },
            claude: { action: 'created' },
            skills: noSkills,
            files: { written: ['AGENTS.md', 'CLAUDE.md'], changed: [] },
        });

        expect(readText(cwd, 'AGENTS.md')).toBe(primed);
        expect(readText(cwd, 'AGENTS.md').split('\n')[2]).toMatch(
            /^demo-lib is a tiny maths library: TypeScript, Vitest\./,
        );
        expect(readText(cwd, 'AGENTS.md').split('\n')).toContain(
            '- Add, remove or upgrade a dependency in any `package.json`.',
        );
        expect(readText(cwd, 'CLAUDE.md')).toBe('@AGENTS.md\n');
        expect(readFileSync(join(cwd, 'package.json'))).toEqual(manifest);
        expect(listFiles(cwd)).toEqual([
            'AGENTS.md',
            'CLAUDE.md',
            'package.json',
            'pnpm-lock.yaml',
        ]);
    });

    test('a second run changes nothing (AC10)', async () => {
        const cwd = fresh();

        await addPrimer({ cwd });

        const before = snapshot(cwd);

        ageFile(cwd, 'AGENTS.md');
        ageFile(cwd, 'CLAUDE.md');

        const agentsTime = mtimeOf(cwd, 'AGENTS.md');

        await expect(addPrimer({ cwd })).resolves.toEqual({
            declined: false,
            agents: { action: 'kept', reason: 'existing' },
            claude: { action: 'imports' },
            skills: noSkills,
            files: { written: [], changed: [] },
        });
        expect(snapshot(cwd)).toEqual(before);
        expect(mtimeOf(cwd, 'AGENTS.md')).toBe(agentsTime);
    });

    test('writes nothing to stdout or stderr', async () => {
        const stdout = vi.spyOn(process.stdout, 'write');
        const stderr = vi.spyOn(process.stderr, 'write');

        await addPrimer({
            cwd: fresh(),
            answer: () => settings,
            confirm: () => true,
        });

        expect(stdout).not.toHaveBeenCalled();
        expect(stderr).not.toHaveBeenCalled();
    });
});

describe('--yes stops (AC5, AC6)', () => {
    test.each([
        ['missing', undefined],
        ['not a string', 42],
        ['blank', ' '],
        ['longer than 200 characters', 'x'.repeat(201)],
        ['with a control character', 'a \u0007library'],
    ])('a description that is %s', async (_name, description) => {
        const cwd = createProject({ manifest: { ...demo, description } });
        const before = snapshot(cwd);

        await expect(addPrimer({ cwd })).rejects.toThrow(
            new ForgeError(
                "Forge couldn't detect what this project is for AGENTS.md (package.json has no usable description). Run forge add primer without --yes to describe it.",
            ),
        );
        expect(snapshot(cwd)).toEqual(before);
    });

    test('an empty tech stack', async () => {
        const cwd = createProject({
            manifest: { description: 'a tiny maths library' },
        });
        const before = snapshot(cwd);

        await expect(addPrimer({ cwd })).rejects.toThrow(
            new ForgeError(
                "Forge couldn't detect this project's tech stack for AGENTS.md. Run forge add primer without --yes to describe it.",
            ),
        );
        expect(snapshot(cwd)).toEqual(before);
    });

    test.each<[string, Record<string, string>]>([
        ['missing', {}],
        ['invalid', { 'package.json': '{ nope' }],
    ])(
        'a package.json that is %s gives the description stop',
        async (_name, files) => {
            const cwd = createProject({ manifest: false, files });
            const before = snapshot(cwd);

            await expect(addPrimer({ cwd })).rejects.toThrow(
                "Forge couldn't detect what this project is for AGENTS.md",
            );
            expect(snapshot(cwd)).toEqual(before);
        },
    );

    test('without package.json, the folder name is used (AC6)', async () => {
        const cwd = createProject({ manifest: false });

        await addPrimer({
            cwd,
            answer: (defaults) => ({ ...settings, name: defaults.name }),
        });

        expect(readText(cwd, 'AGENTS.md')).toContain(
            `## ${cwd.split('/').at(-1)} rules`,
        );
    });
});

describe('an existing AGENTS.md with --yes (AC7)', () => {
    test('is kept, bytes and time, without needing context', async () => {
        const cwd = createProject({
            manifest: false,
            files: { 'AGENTS.md': existingAgents },
        });

        ageFile(cwd, 'AGENTS.md');

        const time = mtimeOf(cwd, 'AGENTS.md');

        await expect(addPrimer({ cwd })).resolves.toEqual({
            declined: false,
            agents: { action: 'kept', reason: 'existing' },
            claude: { action: 'created' },
            skills: noSkills,
            files: { written: ['CLAUDE.md'], changed: [] },
        });
        expect(readText(cwd, 'AGENTS.md')).toBe(existingAgents);
        expect(mtimeOf(cwd, 'AGENTS.md')).toBe(time);
        expect(readText(cwd, 'CLAUDE.md')).toBe('@AGENTS.md\n');
    });
});

describe('CLAUDE.md (AC8)', () => {
    test('a file that imports AGENTS.md is unchanged', async () => {
        const cwd = fresh({ 'CLAUDE.md': '# Claude\n\n  @./AGENTS.md\n' });

        ageFile(cwd, 'CLAUDE.md');

        const time = mtimeOf(cwd, 'CLAUDE.md');

        await expect(addPrimer({ cwd })).resolves.toMatchObject({
            claude: { action: 'imports' },
            skills: noSkills,
            files: { written: ['AGENTS.md'], changed: [] },
        });
        expect(mtimeOf(cwd, 'CLAUDE.md')).toBe(time);
    });

    posixOnly(
        'another file gets the import, keeping BOM, CRLF and mode',
        async () => {
            const cwd = fresh({
                'CLAUDE.md': '\uFEFF# Claude\r\n\r\nUse tabs.\r\n',
            });

            chmodSync(join(cwd, 'CLAUDE.md'), 0o640);

            await expect(addPrimer({ cwd })).resolves.toMatchObject({
                claude: { action: 'prepended' },
                skills: noSkills,
                files: { written: ['AGENTS.md'], changed: ['CLAUDE.md'] },
            });
            expect(readText(cwd, 'CLAUDE.md')).toBe(
                '\uFEFF@AGENTS.md\r\n\r\n# Claude\r\n\r\nUse tabs.\r\n',
            );
            expect(modeOf(cwd, 'CLAUDE.md')).toBe(0o640);
        },
    );

    test('the import is added under --yes beside a kept AGENTS.md', async () => {
        const cwd = createProject({
            manifest: false,
            files: { 'AGENTS.md': existingAgents, 'CLAUDE.md': '# Claude\n' },
        });

        await expect(addPrimer({ cwd })).resolves.toMatchObject({
            agents: { action: 'kept' },
            claude: { action: 'prepended' },
        });
        expect(readText(cwd, 'CLAUDE.md')).toBe('@AGENTS.md\n\n# Claude\n');
        expect(readText(cwd, 'AGENTS.md')).toBe(existingAgents);
    });

    posixOnly('a symlink, even to AGENTS.md, is left alone', async () => {
        const cwd = fresh();

        symlinkSync('AGENTS.md', join(cwd, 'CLAUDE.md'));

        await expect(addPrimer({ cwd })).resolves.toMatchObject({
            agents: { action: 'created' },
            claude: { action: 'left', reason: 'not-regular' },
            skills: noSkills,
            files: { written: ['AGENTS.md'], changed: [] },
        });
        expect(readlinkSync(join(cwd, 'CLAUDE.md'))).toBe('AGENTS.md');
    });

    posixOnly(
        'beside an AGENTS.md symlink, a regular CLAUDE.md is left alone',
        async () => {
            const cwd = createProject({
                manifest: false,
                files: { 'CLAUDE.md': '# Claude\n' },
            });

            symlinkSync('CLAUDE.md', join(cwd, 'AGENTS.md'));

            const before = snapshot(cwd);

            await expect(addPrimer({ cwd })).resolves.toEqual({
                declined: false,
                agents: { action: 'left', reason: 'not-regular' },
                claude: { action: 'left', reason: 'agents-not-regular' },
                skills: noSkills,
                files: { written: [], changed: [] },
            });
            expect(snapshot(cwd)).toEqual(before);
        },
    );
});

describe('an AGENTS.md Forge cannot use (AC9)', () => {
    posixOnly(
        'a dangling symlink is never read and gets no question',
        async () => {
            const cwd = createProject({ manifest: false });

            symlinkSync('missing.md', join(cwd, 'AGENTS.md'));

            const chooseAgents = vi.fn(() => 'replace' as const);
            const answer = vi.fn(() => settings);

            await expect(
                addPrimer({ cwd, chooseAgents, answer }),
            ).resolves.toMatchObject({
                agents: { action: 'left', reason: 'not-regular' },
                claude: { action: 'created' },
            });
            expect(chooseAgents).not.toHaveBeenCalled();
            expect(answer).not.toHaveBeenCalled();
        },
    );

    test('a folder', async () => {
        const cwd = createProject({ manifest: false });

        mkdirSync(join(cwd, 'AGENTS.md'));

        await expect(addPrimer({ cwd })).resolves.toMatchObject({
            agents: { action: 'left', reason: 'not-regular' },
        });
    });

    test('a file over 100 KiB', async () => {
        const cwd = createProject({ manifest: false });
        const large = 'x'.repeat(102_401);

        writeFileSync(join(cwd, 'AGENTS.md'), large);

        await expect(
            addPrimer({ cwd, chooseAgents: () => 'replace' }),
        ).resolves.toMatchObject({
            agents: { action: 'left', reason: 'unusable' },
            claude: { action: 'created' },
        });
        expect(readText(cwd, 'AGENTS.md')).toBe(large);
    });
});

describe('replace and merge (AC15, AC16)', () => {
    posixOnly(
        "replace writes Primer's version in the file's format and mode",
        async () => {
            const cwd = fresh({ 'AGENTS.md': '\uFEFF# Notes\r\n' });

            chmodSync(join(cwd, 'AGENTS.md'), 0o600);

            await expect(
                addPrimer({
                    cwd,
                    chooseAgents: () => 'replace',
                    answer: () => settings,
                }),
            ).resolves.toEqual({
                declined: false,
                agents: { action: 'replaced', lost: ['# Notes'] },
                claude: { action: 'created' },
                skills: noSkills,
                files: { written: ['CLAUDE.md'], changed: ['AGENTS.md'] },
            });
            expect(readText(cwd, 'AGENTS.md')).toBe(
                `\uFEFF${(await primerAgents()).replace(/\n/g, '\r\n')}`,
            );
            expect(modeOf(cwd, 'AGENTS.md')).toBe(0o600);
        },
    );

    test('merge writes the merged text with one final newline', async () => {
        const cwd = fresh({
            'AGENTS.md': existingAgents,
            'CLAUDE.md': '@AGENTS.md\n',
        });
        const primer = await primerAgents();
        const merged = `${primer}\n### Project notes\n\n- Use tabs.\n\n\n`;
        const confirm = vi.fn((_plan: PrimerPlan) => true);

        await expect(
            addPrimer({
                cwd,
                chooseAgents: () => 'merge',
                answer: () => settings,
                merge: () => ({
                    action: 'merged',
                    text: merged,
                    notes: ['Kept your tabs rule.'],
                }),
                confirm,
            }),
        ).resolves.toEqual({
            declined: false,
            agents: {
                action: 'merged',
                notes: ['Kept your tabs rule.'],
                lost: ['# Project notes'],
            },
            claude: { action: 'imports' },
            skills: noSkills,
            files: { written: [], changed: ['AGENTS.md'] },
        });
        expect(confirm.mock.calls[0]?.[0].destructive).toBe(true);
        expect(readText(cwd, 'AGENTS.md')).toBe(
            `${primer}\n### Project notes\n\n- Use tabs.\n`,
        );
    });

    test('a merge with the same content writes nothing (AC15)', async () => {
        const primer = await primerAgents();
        const cwd = fresh({ 'AGENTS.md': primer, 'CLAUDE.md': '@AGENTS.md\n' });
        const confirm = vi.fn(() => true);
        const before = snapshot(cwd);

        await expect(
            addPrimer({
                cwd,
                chooseAgents: () => 'merge',
                answer: () => settings,
                merge: () => ({ action: 'merged', text: primer, notes: [] }),
                confirm,
            }),
        ).resolves.toEqual({
            declined: false,
            agents: { action: 'unchanged' },
            claude: { action: 'imports' },
            skills: noSkills,
            files: { written: [], changed: [] },
        });
        expect(confirm).not.toHaveBeenCalled();
        expect(snapshot(cwd)).toEqual(before);
    });

    test('merge chosen without a merge callback throws before any change', async () => {
        const cwd = fresh({ 'AGENTS.md': existingAgents });
        const before = snapshot(cwd);

        await expect(
            addPrimer({ cwd, chooseAgents: () => 'merge' }),
        ).rejects.toThrow(ForgeError);
        expect(snapshot(cwd)).toEqual(before);
    });

    test('a failed merge followed by keep writes only CLAUDE.md', async () => {
        const cwd = fresh({ 'AGENTS.md': existingAgents });

        await expect(
            addPrimer({
                cwd,
                chooseAgents: () => 'merge',
                answer: () => settings,
                merge: () => ({ action: 'keep' }),
            }),
        ).resolves.toMatchObject({
            agents: { action: 'kept', reason: 'chosen' },
            claude: { action: 'created' },
        });
        expect(readText(cwd, 'AGENTS.md')).toBe(existingAgents);
    });
});

describe('protecting existing content (AC17)', () => {
    test('declining changes nothing', async () => {
        const cwd = fresh({
            'AGENTS.md': existingAgents,
            'CLAUDE.md': '# C\n',
        });
        const before = snapshot(cwd);

        await expect(
            addPrimer({
                cwd,
                chooseAgents: () => 'replace',
                answer: () => settings,
                confirm: () => false,
            }),
        ).resolves.toMatchObject({
            declined: true,
            files: { written: [], changed: [] },
        });
        expect(snapshot(cwd)).toEqual(before);
    });

    test('an AGENTS.md changed after planning is left alone', async () => {
        const cwd = fresh({ 'AGENTS.md': existingAgents });
        const before = snapshot(cwd);

        await expect(
            addPrimer({
                cwd,
                chooseAgents: () => 'replace',
                answer: () => settings,
                confirm: () => {
                    writeFileSync(join(cwd, 'AGENTS.md'), '# Edited\n');

                    return true;
                },
            }),
        ).rejects.toThrow(
            new ForgeError(
                'AGENTS.md changed while Forge was working, so Forge left it alone. Re-run Forge to try again.',
            ),
        );
        expect(readText(cwd, 'AGENTS.md')).toBe('# Edited\n');
        expect(listFiles(cwd)).toEqual(Object.keys(before));
    });

    posixOnly('an AGENTS.md swapped for a symlink is left alone', async () => {
        const cwd = fresh({
            'AGENTS.md': existingAgents,
            'notes.md': existingAgents,
        });

        await expect(
            addPrimer({
                cwd,
                chooseAgents: () => 'replace',
                answer: () => settings,
                confirm: () => {
                    rmSync(join(cwd, 'AGENTS.md'));
                    symlinkSync('notes.md', join(cwd, 'AGENTS.md'));

                    return true;
                },
            }),
        ).rejects.toThrow(
            'AGENTS.md changed while Forge was working, so Forge left it alone.',
        );
        expect(readlinkSync(join(cwd, 'AGENTS.md'))).toBe('notes.md');
        expect(readText(cwd, 'notes.md')).toBe(existingAgents);
        expect(listFiles(cwd)).not.toContain('CLAUDE.md');
    });

    test('a CLAUDE.md changed after planning is left alone, after AGENTS.md', async () => {
        const cwd = fresh({ 'CLAUDE.md': '# Claude\n' });

        await expect(
            addPrimer({
                cwd,
                answer: () => settings,
                confirm: () => {
                    writeFileSync(join(cwd, 'CLAUDE.md'), '# Edited\n');

                    return true;
                },
            }),
        ).rejects.toThrow(
            new ForgeError(
                'CLAUDE.md changed while Forge was working, so Forge left it alone. Re-run Forge to try again. Forge stopped after it created AGENTS.md. Re-run Forge to finish.',
            ),
        );
        expect(readText(cwd, 'CLAUDE.md')).toBe('# Edited\n');
    });

    test('a CLAUDE.md that appears is never overwritten, and a rerun finishes', async () => {
        const cwd = fresh();

        await expect(
            addPrimer({
                cwd,
                answer: () => settings,
                confirm: () => {
                    writeFileSync(join(cwd, 'CLAUDE.md'), '# Mine\n');

                    return true;
                },
            }),
        ).rejects.toThrow(
            new ForgeError(
                "CLAUDE.md already exists, so Forge didn't write it. Forge stopped after it created AGENTS.md. Re-run Forge to finish.",
            ),
        );
        expect(readText(cwd, 'AGENTS.md')).toBe(await primerAgents());
        expect(readText(cwd, 'CLAUDE.md')).toBe('# Mine\n');

        await expect(addPrimer({ cwd })).resolves.toEqual({
            declined: false,
            agents: { action: 'kept', reason: 'existing' },
            claude: { action: 'prepended' },
            skills: noSkills,
            files: { written: [], changed: ['CLAUDE.md'] },
        });
        expect(readText(cwd, 'CLAUDE.md')).toBe('@AGENTS.md\n\n# Mine\n');
    });

    test('an AGENTS.md that appears is never overwritten', async () => {
        const cwd = fresh();

        await expect(
            addPrimer({
                cwd,
                answer: () => settings,
                confirm: () => {
                    writeFileSync(join(cwd, 'AGENTS.md'), '# Mine\n');

                    return true;
                },
            }),
        ).rejects.toThrow(
            new ForgeError(
                "AGENTS.md already exists, so Forge didn't write it.",
            ),
        );
        expect(readText(cwd, 'AGENTS.md')).toBe('# Mine\n');
        expect(listFiles(cwd)).not.toContain('CLAUDE.md');
    });
});

describe('the library (AC19)', () => {
    test('confirm gets the plan and is skipped when nothing changes', async () => {
        const cwd = fresh();
        const confirm = vi.fn<NonNullable<AddPrimerOptions['confirm']>>(
            () => true,
        );

        await addPrimer({ cwd, confirm });

        expect(confirm).toHaveBeenCalledTimes(1);
        expect(confirm.mock.calls[0]?.[0]).toMatchObject({
            cwd,
            settings,
            agents: { action: 'create' },
            claude: { action: 'create', after: '@AGENTS.md\n' },
            destructive: false,
        });

        await addPrimer({ cwd, confirm });

        expect(confirm).toHaveBeenCalledTimes(1);
    });

    test('package.json is never written', async () => {
        const cwd = createProject({ manifest: demo, crlf: true, indent: 2 });
        const before = readFileSync(join(cwd, 'package.json'));

        await addPrimer({ cwd });

        expect(readFileSync(join(cwd, 'package.json'))).toEqual(before);
        expect(readText(cwd, 'package.json')).toBe(
            serialiseManifest(demo, { crlf: true, indent: 2 }),
        );
    });
});

describe('the Hola line matches the project end to end (AC3)', () => {
    test('pnpm with a make:component script, under --yes', async () => {
        const cwd = createProject({
            manifest: {
                ...demo,
                packageManager: 'pnpm@12.26.0',
                scripts: {
                    ...demo.scripts,
                    'make:component': 'hola make:component',
                },
                devDependencies: {
                    ...demo.devDependencies,
                    '@jakezneal/hola': '^1.11.0',
                    vue: '^3.5.0',
                    typescript: '^5.9.0',
                },
            },
        });
        const primed = await primedAgents(cwd, {
            ...settings,
            techStack: ['Vue', 'TypeScript', 'Vitest'],
            ruleSets: ['typescript', 'components', 'hola'],
        });

        await addPrimer({ cwd });

        expect(readText(cwd, 'AGENTS.md')).toBe(primed);
        expect(readText(cwd, 'AGENTS.md').split('\n')).toContain(
            '- Scaffold new components with Hola, never by hand: `pnpm run make:component <path>/<Name> --skip-confirmation`.',
        );
    });

    test.each<[string, Parameters<typeof createProject>[0], string]>([
        [
            'npm with a make:component script',
            {
                manifest: {
                    ...demo,
                    scripts: { 'make:component': 'hola make:component' },
                },
                lockfile: false,
            },
            'npm run make:component --',
        ],
        [
            'no package.json, with yarn.lock',
            { manifest: false, lockfile: 'yarn.lock' },
            'yarn hola make:component',
        ],
        [
            'an empty go.mod',
            { manifest: false, lockfile: false, files: { 'go.mod': '' } },
            'npx @jakezneal/hola make:component',
        ],
    ])('%s, with answer', async (_name, fixture, command) => {
        const cwd = createProject(fixture);
        const context: PrimerSettings = { ...settings, ruleSets: ['hola'] };
        const primed = await primedAgents(cwd, context);

        await addPrimer({ cwd, answer: () => context });

        const agents = readText(cwd, 'AGENTS.md');

        expect(agents).toBe(primed);
        expect(agents).toContain(`\`${command} <path>/<Name>`);
    });

    test('the dependency rule follows the dependency files', async () => {
        const context: PrimerSettings = { ...settings, ruleSets: ['hola'] };
        const yarn = createProject({ manifest: false, lockfile: 'yarn.lock' });
        const go = createProject({
            manifest: false,
            lockfile: false,
            files: { 'go.mod': '' },
        });

        await addPrimer({ cwd: yarn, answer: () => context });
        await addPrimer({ cwd: go, answer: () => context });

        expect(readText(yarn, 'AGENTS.md').split('\n')).toContain(
            '- Add, remove or upgrade a dependency.',
        );
        expect(readText(go, 'AGENTS.md').split('\n')).toContain(
            '- Add, remove or upgrade a dependency in `go.mod`.',
        );
    });
});

describe('skills (AC11 to AC16)', () => {
    const vueHola = {
        ...demo,
        devDependencies: {
            ...demo.devDependencies,
            '@jakezneal/hola': '^1.11.0',
            vue: '^3.5.0',
        },
    };
    const SUGGESTED = ['component-tests-and-stories', 'make-component'];

    /** The skill's files as prime() installs them in an empty folder. */
    const primedSkill = async (name: string) => {
        const { primeInCopy, treeOf } = await import('./helpers/primer');
        const copy = await primeInCopy(tempDir(), {
            ...settings,
            skills: [name],
        });

        return treeOf(join(copy, '.claude', 'skills', name));
    };

    test('--yes installs no skill and names the suggested ones (AC14)', async () => {
        const cwd = createProject({ manifest: vueHola });

        await expect(addPrimer({ cwd })).resolves.toMatchObject({
            skills: { installed: [], suggested: SUGGESTED, blocked: false },
        });
        expect(listFiles(cwd)).not.toContain('.claude');
    });

    describe('a .claude folder Forge cannot search (R2)', () => {
        const posixNotRoot = test.skipIf(
            process.platform === 'win32' || process.getuid?.() === 0,
        );

        posixNotRoot.each([['.claude'], ['.claude/skills']])(
            '%s: no skill is offered and the run carries on',
            async (folder) => {
                const cwd = createProject({ manifest: vueHola });
                const locked = join(cwd, ...folder.split('/'));
                const chooseSkills = vi.fn(() => []);

                mkdirSync(join(cwd, '.claude', 'skills'), { recursive: true });
                chmodSync(locked, 0o000);

                try {
                    await expect(
                        addPrimer({ cwd, chooseSkills }),
                    ).resolves.toEqual({
                        declined: false,
                        agents: { action: 'created' },
                        claude: { action: 'created' },
                        skills: { installed: [], suggested: [], blocked: true },
                        files: {
                            written: ['AGENTS.md', 'CLAUDE.md'],
                            changed: [],
                        },
                    });
                } finally {
                    chmodSync(locked, 0o755);
                }

                expect(chooseSkills).not.toHaveBeenCalled();
                expect(readText(cwd, 'CLAUDE.md')).toBe('@AGENTS.md\n');
                expect(listFiles(join(cwd, '.claude', 'skills'))).toEqual([]);
            },
        );
    });

    test('writes the chosen skills after AGENTS.md and CLAUDE.md, in name order (AC12)', async () => {
        const { treeOf } = await import('./helpers/primer');
        const cwd = createProject({ manifest: vueHola });
        const confirm = vi.fn((_plan: PrimerPlan) => true);

        await expect(
            addPrimer({
                cwd,
                answer: () => ({
                    ...settings,
                    ruleSets: ['typescript', 'components', 'hola'],
                }),
                chooseSkills: () => ['make-component', 'db-migration'],
                confirm,
            }),
        ).resolves.toEqual({
            declined: false,
            agents: { action: 'created' },
            claude: { action: 'created' },
            skills: {
                installed: ['db-migration', 'make-component'],
                suggested: ['component-tests-and-stories'],
                blocked: false,
            },
            files: { written: ['AGENTS.md', 'CLAUDE.md'], changed: [] },
        });
        expect(
            confirm.mock.calls[0]?.[0].skills.install.map((tree) => tree.name),
        ).toEqual(['db-migration', 'make-component']);
        expect(listFiles(join(cwd, '.claude'))).toEqual(['skills']);
        expect(listFiles(join(cwd, '.claude', 'skills'))).toEqual([
            'db-migration',
            'make-component',
        ]);

        for (const name of ['db-migration', 'make-component']) {
            expect(treeOf(join(cwd, '.claude', 'skills', name))).toEqual(
                await primedSkill(name),
            );
        }
    });

    test('skills alone, with AGENTS.md kept and CLAUDE.md importing it', async () => {
        const cwd = createProject({
            manifest: vueHola,
            files: { 'AGENTS.md': existingAgents, 'CLAUDE.md': '@AGENTS.md\n' },
        });
        const confirm = vi.fn(() => true);

        mkdirSync(join(cwd, '.claude'));
        writeFileSync(join(cwd, '.claude', 'settings.json'), '{}\n');

        await expect(
            addPrimer({
                cwd,
                chooseAgents: () => 'keep',
                chooseSkills: ({ suggested }) => suggested,
                confirm,
            }),
        ).resolves.toEqual({
            declined: false,
            agents: { action: 'kept', reason: 'chosen' },
            claude: { action: 'imports' },
            skills: { installed: SUGGESTED, suggested: [], blocked: false },
            files: { written: [], changed: [] },
        });
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(readText(cwd, 'AGENTS.md')).toBe(existingAgents);
        expect(listFiles(join(cwd, '.claude'))).toEqual([
            'settings.json',
            'skills',
        ]);
        expect(readText(join(cwd, '.claude'), 'settings.json')).toBe('{}\n');
    });

    test('an existing skill folder is never offered, read or changed (AC13)', async () => {
        const cwd = createProject({ manifest: vueHola });
        const mine = join(cwd, '.claude', 'skills', 'make-component');

        mkdirSync(mine, { recursive: true });
        writeFileSync(join(mine, 'SKILL.md'), '# Mine\n');
        ageFile(mine, 'SKILL.md');

        const time = mtimeOf(mine, 'SKILL.md');
        const chooseSkills = vi.fn(() => ['component-tests-and-stories']);

        await addPrimer({ cwd, answer: () => settings, chooseSkills });

        expect(chooseSkills).toHaveBeenCalledWith({
            offered: ['component-tests-and-stories', 'db-migration'],
            suggested: [],
        });
        expect(readText(mine, 'SKILL.md')).toBe('# Mine\n');
        expect(mtimeOf(mine, 'SKILL.md')).toBe(time);
    });

    posixOnly(
        '.claude as a symlink: nothing offered or written (AC13)',
        async () => {
            const cwd = createProject({ manifest: vueHola });
            const chooseSkills = vi.fn(() => []);

            mkdirSync(join(cwd, 'real'));
            symlinkSync('real', join(cwd, '.claude'));

            await expect(
                addPrimer({ cwd, answer: () => settings, chooseSkills }),
            ).resolves.toMatchObject({
                skills: { installed: [], suggested: [], blocked: true },
            });
            expect(chooseSkills).not.toHaveBeenCalled();
            expect(readlinkSync(join(cwd, '.claude'))).toBe('real');
            expect(listFiles(join(cwd, 'real'))).toEqual([]);
        },
    );

    test('a skill folder created between planning and writing stops the run (AC13)', async () => {
        const cwd = createProject({ manifest: vueHola });
        const mine = join(cwd, '.claude', 'skills', 'make-component');

        await expect(
            addPrimer({
                cwd,
                answer: () => settings,
                chooseSkills: () => ['make-component'],
                confirm: () => {
                    mkdirSync(mine, { recursive: true });
                    writeFileSync(join(mine, 'SKILL.md'), '# Mine\n');

                    return true;
                },
            }),
        ).rejects.toThrow(
            new ForgeError(
                ".claude/skills/make-component already exists, so Forge didn't write it. Forge stopped after it created AGENTS.md, created CLAUDE.md. Re-run Forge to finish.",
            ),
        );
        expect(readText(mine, 'SKILL.md')).toBe('# Mine\n');
        expect(listFiles(join(cwd, '.claude', 'skills'))).toEqual([
            'make-component',
        ]);
    });

    test('a skill that was not offered throws before any change (AC14)', async () => {
        const cwd = createProject({ manifest: vueHola });
        const before = snapshot(cwd);

        await expect(
            addPrimer({
                cwd,
                answer: () => settings,
                chooseSkills: () => ['tdd'],
                confirm: () => true,
            }),
        ).rejects.toThrow(
            new ForgeError(
                'Forge can\'t add the skill "tdd": it wasn\'t one of the skills offered.',
            ),
        );
        expect(snapshot(cwd)).toEqual(before);
    });

    test('declining writes no skill', async () => {
        const cwd = createProject({ manifest: vueHola });
        const before = snapshot(cwd);

        await expect(
            addPrimer({
                cwd,
                answer: () => settings,
                chooseSkills: () => ['make-component'],
                confirm: () => false,
            }),
        ).resolves.toMatchObject({
            declined: true,
            skills: { installed: [] },
        });
        expect(snapshot(cwd)).toEqual(before);
    });

    test('a rerun with --yes changes nothing (AC15)', async () => {
        const cwd = createProject({ manifest: vueHola });

        await addPrimer({
            cwd,
            answer: () => settings,
            chooseSkills: () => ['make-component'],
        });

        const before = snapshot(cwd);
        const skill = snapshot(
            join(cwd, '.claude', 'skills', 'make-component'),
        );

        await expect(addPrimer({ cwd })).resolves.toEqual({
            declined: false,
            agents: { action: 'kept', reason: 'existing' },
            claude: { action: 'imports' },
            skills: {
                installed: [],
                suggested: ['component-tests-and-stories'],
                blocked: false,
            },
            files: { written: [], changed: [] },
        });
        expect(snapshot(cwd)).toEqual(before);
        expect(
            snapshot(join(cwd, '.claude', 'skills', 'make-component')),
        ).toEqual(skill);
    });

    test('keeping AGENTS.md and ticking no skills writes nothing and asks no confirm (AC15)', async () => {
        const cwd = createProject({
            manifest: vueHola,
            files: { 'AGENTS.md': existingAgents, 'CLAUDE.md': '@AGENTS.md\n' },
        });
        const before = snapshot(cwd);
        const confirm = vi.fn(() => true);
        const chooseSkills = vi.fn(() => []);

        await addPrimer({
            cwd,
            chooseAgents: () => 'keep',
            chooseSkills,
            confirm,
        });

        expect(chooseSkills).toHaveBeenCalledTimes(1);
        expect(confirm).not.toHaveBeenCalled();
        expect(snapshot(cwd)).toEqual(before);
    });

    test('prints nothing with every callback injected (AC16)', async () => {
        const stdout = vi.spyOn(process.stdout, 'write');
        const stderr = vi.spyOn(process.stderr, 'write');

        await addPrimer({
            cwd: createProject({ manifest: vueHola }),
            answer: () => settings,
            chooseSkills: ({ suggested }) => suggested,
            confirm: () => true,
        });

        expect(stdout).not.toHaveBeenCalled();
        expect(stderr).not.toHaveBeenCalled();
    });
});
