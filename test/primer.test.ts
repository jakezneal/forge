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
import { prime } from '@jakezneal/primer';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ForgeError } from '../src/errors';
import {
    addPrimer,
    type AddPrimerOptions,
    type PrimerPlan,
} from '../src/tools/primer';
import { renderPrimer } from '../src/tools/primer/render';
import type { PrimerSettings } from '../src/tools/primer/settings';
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

const settings: PrimerSettings = {
    name: 'demo-lib',
    description: 'a tiny maths library',
    techStack: ['TypeScript', 'Vitest'],
    projectEssentials: [],
    extraStopRules: [],
    baselineCommands: ['pnpm run test'],
    dodCommands: ['pnpm run build'],
};

const existingAgents = '# Project notes\n\n- Use tabs.\n';

const primerAgents = async (context = settings): Promise<string> =>
    (await renderPrimer(context)).agentsMd;

const fresh = (files: Record<string, string> = {}) =>
    createProject({ manifest: demo, files });

describe('a fresh project with --yes (AC4, AC20)', () => {
    test("writes Primer's AGENTS.md and CLAUDE.md", async () => {
        const cwd = fresh();
        const manifest = readFileSync(join(cwd, 'package.json'));

        await expect(addPrimer({ cwd })).resolves.toEqual({
            declined: false,
            agents: { action: 'created' },
            claude: { action: 'created' },
            files: { written: ['AGENTS.md', 'CLAUDE.md'], changed: [] },
        });

        const empty = tempDir();

        await prime({ cwd: empty, context: { ...settings, skills: [] } });

        expect(readText(cwd, 'AGENTS.md')).toBe(readText(empty, 'AGENTS.md'));
        expect(readText(cwd, 'AGENTS.md').split('\n')[2]).toMatch(
            /^demo-lib is a tiny maths library: TypeScript, Vitest\./,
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
