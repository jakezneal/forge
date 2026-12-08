import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ForgeError } from '../src/errors';
import { renderBasis } from '../src/tools/primer/detect';
import { planPrimer, type PlanPrimerOptions } from '../src/tools/primer/plan';
import { renderPrimer } from '../src/tools/primer/render';
import type { PrimerSettings } from '../src/tools/primer/settings';
import { lineDiff } from '../src/tools/primer/text';
import { demoSettings, primedAgents } from './helpers/primer';
import { cleanupProjects, createProject, snapshot } from './helpers/project';

const posixOnly = test.skipIf(process.platform === 'win32');

afterEach(cleanupProjects);

const demo = {
    name: 'demo-lib',
    description: 'a tiny maths library',
    scripts: { test: 'vitest run', build: 'tsdown' },
    devDependencies: { typescript: '^5.9.0', vitest: '^4.0.0' },
};

const settings: PrimerSettings = demoSettings;

/** Primer's AGENTS.md for the settings, rendered for the project at `cwd`. */
const render = async (cwd: string, context = settings) =>
    renderPrimer(context, { basis: renderBasis(cwd) });

const existingAgents = '# Project notes\n\n- Use tabs.\n';

type AgentsKind = 'absent' | 'text' | 'symlink' | 'folder' | 'large' | 'binary';
type ClaudeKind = 'absent' | 'imports' | 'text' | 'symlink';

const project = (agents: AgentsKind, claude: ClaudeKind): string => {
    const cwd = createProject({ manifest: demo });

    if (agents === 'text') {
        writeFileSync(join(cwd, 'AGENTS.md'), existingAgents);
    } else if (agents === 'symlink') {
        writeFileSync(join(cwd, 'notes.md'), existingAgents);
        symlinkSync('notes.md', join(cwd, 'AGENTS.md'));
    } else if (agents === 'folder') {
        mkdirSync(join(cwd, 'AGENTS.md'));
    } else if (agents === 'large') {
        writeFileSync(join(cwd, 'AGENTS.md'), 'x'.repeat(102_401));
    } else if (agents === 'binary') {
        writeFileSync(join(cwd, 'AGENTS.md'), Buffer.from([0xff, 0xfe]));
    }

    if (claude === 'imports') {
        writeFileSync(join(cwd, 'CLAUDE.md'), '@AGENTS.md\n');
    } else if (claude === 'text') {
        writeFileSync(join(cwd, 'CLAUDE.md'), '# Claude\n');
    } else if (claude === 'symlink') {
        writeFileSync(join(cwd, 'claude-notes.md'), '# Claude\n');
        symlinkSync('claude-notes.md', join(cwd, 'CLAUDE.md'));
    }

    return cwd;
};

const callbacks = (choice?: 'merge' | 'replace' | 'keep') => ({
    answer: vi.fn<NonNullable<PlanPrimerOptions['answer']>>(() => settings),
    chooseAgents: vi.fn<NonNullable<PlanPrimerOptions['chooseAgents']>>(
        () => choice ?? 'keep',
    ),
    merge: vi.fn<NonNullable<PlanPrimerOptions['merge']>>(() => ({
        action: 'keep',
    })),
});

describe('every AGENTS.md and CLAUDE.md state (AC7, AC8, AC9)', () => {
    const agentsCases: [AgentsKind, string, string | undefined][] = [
        ['absent', 'create', undefined],
        ['text', 'keep', 'existing'],
        ['symlink', 'left', 'not-regular'],
        ['folder', 'left', 'not-regular'],
        ['large', 'left', 'unusable'],
        ['binary', 'left', 'unusable'],
    ];
    const claudeCases: ClaudeKind[] = ['absent', 'imports', 'text', 'symlink'];

    for (const [agents, action, reason] of agentsCases) {
        for (const claude of claudeCases) {
            posixOnly(`AGENTS.md ${agents}, CLAUDE.md ${claude}`, async () => {
                const cwd = project(agents, claude);
                const before = snapshot(cwd);
                const plan = await planPrimer(cwd);
                const notRegular = agents === 'symlink' || agents === 'folder';

                expect(plan.agents).toMatchObject({
                    action,
                    ...(reason === undefined ? {} : { reason }),
                });

                const expected = {
                    absent: { action: 'create', after: '@AGENTS.md\n' },
                    imports: { action: 'imports' },
                    text: notRegular
                        ? { action: 'left', reason: 'agents-not-regular' }
                        : {
                              action: 'prepend',
                              before: Buffer.from('# Claude\n'),
                              after: Buffer.from('@AGENTS.md\n\n# Claude\n'),
                          },
                    symlink: { action: 'left', reason: 'not-regular' },
                }[claude];

                expect(plan.claude).toEqual(expected);
                expect(plan.skills).toEqual({
                    install: [],
                    suggested: [],
                    blocked: false,
                });
                expect(plan.destructive).toBe(false);
                expect(snapshot(cwd)).toEqual(before);
            });
        }
    }
});

describe('callbacks', () => {
    test('create: asks for context, not for a choice', async () => {
        const cwd = project('absent', 'absent');
        const calls = callbacks();
        const plan = await planPrimer(cwd, calls);

        expect(calls.chooseAgents).not.toHaveBeenCalled();
        expect(calls.answer).toHaveBeenCalledWith(demoSettings);
        expect(plan.settings).toEqual(settings);
        expect(plan.agents).toEqual({
            action: 'create',
            after: await primedAgents(cwd, settings),
        });
    });

    test('a hostile package.json name never reaches the questions (R1)', async () => {
        const cwd = createProject({
            manifest: { ...demo, name: 'demo\u001b]0;pwned\u0007\u001b[2J' },
        });
        const calls = callbacks();

        await planPrimer(cwd, calls);

        expect(calls.answer).toHaveBeenCalledWith(
            expect.objectContaining({ name: basename(cwd) }),
        );
    });

    test('the answer is checked and normalised', async () => {
        const cwd = project('absent', 'absent');
        const calls = callbacks();

        calls.answer.mockReturnValue({
            ...settings,
            description: ' a tiny\nmaths library ',
        });

        await expect(planPrimer(cwd, calls)).resolves.toMatchObject({
            settings,
        });

        calls.answer.mockReturnValue({ ...settings, techStack: [] });

        await expect(planPrimer(cwd, calls)).rejects.toThrow(
            new ForgeError(
                "Forge can't use that Primer Tech stack: Add at least one item",
            ),
        );
    });

    test('keep: asks for a choice but no context', async () => {
        const cwd = project('text', 'absent');
        const calls = callbacks('keep');
        const plan = await planPrimer(cwd, calls);

        expect(calls.chooseAgents).toHaveBeenCalledTimes(1);
        expect(calls.answer).not.toHaveBeenCalled();
        expect(calls.merge).not.toHaveBeenCalled();
        expect(plan.settings).toBeUndefined();
        expect(plan.agents).toEqual({ action: 'keep', reason: 'chosen' });
    });

    test('a file Forge leaves alone: no choice, no context', async () => {
        const cwd = project('large', 'absent');
        const calls = callbacks('replace');

        await planPrimer(cwd, calls);

        expect(calls.chooseAgents).not.toHaveBeenCalled();
        expect(calls.answer).not.toHaveBeenCalled();
    });

    test('without chooseAgents, an existing AGENTS.md is kept without context', async () => {
        const cwd = createProject({
            manifest: {},
            files: { 'AGENTS.md': existingAgents },
        });

        await expect(planPrimer(cwd)).resolves.toMatchObject({
            agents: { action: 'keep', reason: 'existing' },
        });
    });

    test('replace: shows the diff and lost lines', async () => {
        const cwd = project('text', 'imports');
        const calls = callbacks('replace');
        const plan = await planPrimer(cwd, calls);
        const { agentsMd } = await render(cwd);

        expect(calls.answer).toHaveBeenCalledTimes(1);
        expect(calls.merge).not.toHaveBeenCalled();
        expect(plan.agents).toEqual({
            action: 'replace',
            before: Buffer.from(existingAgents),
            after: agentsMd,
            diff: lineDiff(existingAgents, agentsMd),
            lost: ['# Project notes', '- Use tabs.'],
        });
        expect(plan.destructive).toBe(true);
    });

    test('replace keeps the BOM and CRLF of the existing file', async () => {
        const cwd = createProject({
            manifest: demo,
            files: { 'AGENTS.md': '\uFEFF# Notes\r\n' },
        });
        const plan = await planPrimer(cwd, callbacks('replace'));
        const { agentsMd } = await render(cwd);

        expect(plan.agents).toMatchObject({
            action: 'replace',
            after: `\uFEFF${agentsMd.replace(/\n/g, '\r\n')}`,
        });
    });

    test('merge: passes both texts and plans the merged one', async () => {
        const cwd = project('text', 'text');
        const calls = callbacks('merge');
        const { agentsMd } = await render(cwd);
        const merged = `${agentsMd}\n### Project notes\n\n- Use tabs.\n`;

        calls.merge.mockReturnValue({
            action: 'merged',
            text: merged,
            notes: ['Kept your tabs rule.'],
        });

        const plan = await planPrimer(cwd, calls);

        expect(calls.merge).toHaveBeenCalledWith({
            existing: existingAgents,
            primer: agentsMd,
        });
        expect(plan.agents).toEqual({
            action: 'merge',
            before: Buffer.from(existingAgents),
            after: merged,
            diff: lineDiff(existingAgents, merged),
            lost: ['# Project notes'],
            notes: ['Kept your tabs rule.'],
        });
        expect(plan.destructive).toBe(true);
        expect(plan.claude).toMatchObject({ action: 'prepend' });
    });

    test('merge: nothing lost is not destructive', async () => {
        const cwd = createProject({
            manifest: demo,
            files: { 'AGENTS.md': '- Use tabs.\n' },
        });
        const calls = callbacks('merge');
        const { agentsMd } = await render(cwd);

        calls.merge.mockReturnValue({
            action: 'merged',
            text: `${agentsMd}- Use tabs.\n`,
            notes: [],
        });

        const plan = await planPrimer(cwd, calls);

        expect(plan.agents).toMatchObject({ action: 'merge', lost: [] });
        expect(plan.destructive).toBe(false);
    });

    test('merge: the same content is unchanged', async () => {
        const cwd = project('text', 'imports');
        const calls = callbacks('merge');
        const { agentsMd } = await render(cwd);

        writeFileSync(join(cwd, 'AGENTS.md'), agentsMd.replace(/\n/g, '\r\n'));
        calls.merge.mockReturnValue({
            action: 'merged',
            text: agentsMd,
            notes: [],
        });

        await expect(planPrimer(cwd, calls)).resolves.toMatchObject({
            agents: { action: 'unchanged' },
        });
    });

    test('merge outcome replace and keep', async () => {
        const cwd = project('text', 'absent');
        const calls = callbacks('merge');

        calls.merge.mockReturnValue({ action: 'replace' });
        await expect(planPrimer(cwd, calls)).resolves.toMatchObject({
            agents: { action: 'replace' },
        });

        calls.merge.mockReturnValue({ action: 'keep' });
        await expect(planPrimer(cwd, calls)).resolves.toMatchObject({
            agents: { action: 'keep', reason: 'chosen' },
        });
    });

    test('a merged text that drops a Primer heading is refused', async () => {
        const cwd = project('text', 'absent');
        const before = snapshot(cwd);
        const calls = callbacks('merge');

        calls.merge.mockReturnValue({
            action: 'merged',
            text: existingAgents,
            notes: [],
        });

        await expect(planPrimer(cwd, calls)).rejects.toThrow(
            new ForgeError(
                "Forge can't use that merged AGENTS.md: it's missing Primer's heading \"## demo-lib rules\"",
            ),
        );
        expect(snapshot(cwd)).toEqual(before);
    });

    test('merge chosen without a merge callback stops before asking anything else', async () => {
        const cwd = project('text', 'absent');
        const calls = callbacks('merge');
        const before = snapshot(cwd);

        await expect(
            planPrimer(cwd, {
                answer: calls.answer,
                chooseAgents: calls.chooseAgents,
            }),
        ).rejects.toThrow(
            new ForgeError(
                'Forge needs a merge callback to merge AGENTS.md. Pass merge, or choose replace or keep.',
            ),
        );
        expect(calls.answer).not.toHaveBeenCalled();
        expect(snapshot(cwd)).toEqual(before);
    });

    test('an unknown choice stops', async () => {
        const cwd = project('text', 'absent');

        await expect(
            planPrimer(cwd, {
                chooseAgents: () => 'delete' as 'keep',
            }),
        ).rejects.toThrow(
            new ForgeError(
                'Forge can\'t use that AGENTS.md choice. Use "merge", "replace" or "keep".',
            ),
        );
    });

    test('an unknown merge outcome stops', async () => {
        const cwd = project('text', 'absent');
        const calls = callbacks('merge');

        calls.merge.mockReturnValue({ action: 'delete' } as never);

        await expect(planPrimer(cwd, calls)).rejects.toThrow(
            new ForgeError(
                'Forge can\'t use that merge outcome. Use "merged", "replace" or "keep".',
            ),
        );
    });
});

describe('--yes stops (AC5, AC6)', () => {
    test('a missing description stops when AGENTS.md would be created', async () => {
        const cwd = createProject({
            manifest: { ...demo, description: undefined },
        });

        await expect(planPrimer(cwd)).rejects.toThrow(
            "Forge couldn't detect what this project is for AGENTS.md",
        );
    });

    test('a hostile package.json name: --yes uses the folder name (R1)', async () => {
        const cwd = createProject({
            manifest: { ...demo, name: 'demo\u001b]0;pwned\u0007\u001b[2J' },
        });

        await expect(planPrimer(cwd)).resolves.toMatchObject({
            settings: { ...settings, name: basename(cwd) },
        });
    });

    test('no package.json: the description stop', async () => {
        const cwd = createProject({ manifest: false });

        await expect(planPrimer(cwd)).rejects.toThrow(
            "Forge couldn't detect what this project is for AGENTS.md",
        );
    });

    test('no tech stack', async () => {
        const cwd = createProject({
            manifest: { description: 'a tiny maths library' },
        });

        await expect(planPrimer(cwd)).rejects.toThrow(
            "Forge couldn't detect this project's tech stack for AGENTS.md.",
        );
    });

    test('no stop when AGENTS.md exists', async () => {
        const cwd = createProject({
            manifest: false,
            files: { 'AGENTS.md': existingAgents },
        });

        await expect(planPrimer(cwd)).resolves.toMatchObject({
            agents: { action: 'keep' },
            claude: { action: 'create', after: '@AGENTS.md\n' },
        });
    });
});

describe('the skill offer (AC11, AC13, AC14)', () => {
    const vueHola = {
        ...demo,
        devDependencies: {
            ...demo.devDependencies,
            '@jakezneal/hola': '^1.11.0',
            vue: '^3.5.0',
        },
    };
    const holaSettings: PrimerSettings = {
        ...settings,
        ruleSets: ['typescript', 'components', 'hola'],
    };
    const ALL = [
        'component-tests-and-stories',
        'db-migration',
        'make-component',
    ];
    const SUGGESTED = ['component-tests-and-stories', 'make-component'];

    const chooser = (chosen: string[] = []) =>
        vi.fn<NonNullable<PlanPrimerOptions['chooseSkills']>>(() => chosen);

    test('offers every skill, suggesting from the confirmed settings', async () => {
        const cwd = createProject({ manifest: demo });
        const before = snapshot(cwd);
        const chooseSkills = chooser(['make-component']);
        const plan = await planPrimer(cwd, {
            answer: () => holaSettings,
            chooseSkills,
        });

        expect(chooseSkills).toHaveBeenCalledWith({
            offered: ALL,
            suggested: SUGGESTED,
        });
        expect(plan.skills.install.map((tree) => tree.name)).toEqual([
            'make-component',
        ]);
        expect(plan.skills.install[0]?.files.map((file) => file.path)).toEqual([
            'SKILL.md',
        ]);
        expect(plan.skills).toMatchObject({
            suggested: ['component-tests-and-stories'],
            blocked: false,
        });
        expect(snapshot(cwd)).toEqual(before);
        expect(existsSync(join(cwd, '.claude'))).toBe(false);
    });

    test('is asked after the context and before the merge', async () => {
        const cwd = project('text', 'absent');
        const calls = callbacks('merge');
        const chooseSkills = chooser();

        calls.merge.mockReturnValue({ action: 'keep' });
        await planPrimer(cwd, { ...calls, chooseSkills });

        const order = (mock: { mock: { invocationCallOrder: number[] } }) =>
            mock.mock.invocationCallOrder[0] ?? 0;

        expect(order(calls.chooseAgents)).toBeLessThan(order(calls.answer));
        expect(order(calls.answer)).toBeLessThan(order(chooseSkills));
        expect(order(chooseSkills)).toBeLessThan(order(calls.merge));
    });

    test('suggests from detection when AGENTS.md is kept', async () => {
        const cwd = createProject({
            manifest: vueHola,
            files: { 'AGENTS.md': existingAgents },
        });
        const chooseSkills = chooser();
        const answer = vi.fn(() => settings);

        const plan = await planPrimer(cwd, {
            chooseAgents: () => 'keep',
            answer,
            chooseSkills,
        });

        expect(answer).not.toHaveBeenCalled();
        expect(chooseSkills).toHaveBeenCalledWith({
            offered: ALL,
            suggested: SUGGESTED,
        });
        expect(plan.skills).toEqual({
            install: [],
            suggested: SUGGESTED,
            blocked: false,
        });
    });

    test('a skill folder that exists, of any kind, is not offered', async () => {
        const cwd = createProject({ manifest: vueHola });
        const chooseSkills = chooser();

        mkdirSync(join(cwd, '.claude', 'skills', 'make-component'), {
            recursive: true,
        });
        writeFileSync(join(cwd, '.claude', 'skills', 'db-migration'), '');

        const plan = await planPrimer(cwd, {
            answer: () => holaSettings,
            chooseSkills,
        });

        expect(chooseSkills).toHaveBeenCalledWith({
            offered: ['component-tests-and-stories'],
            suggested: ['component-tests-and-stories'],
        });
        expect(plan.skills.suggested).toEqual(['component-tests-and-stories']);
    });

    test('nothing left to offer: chooseSkills is not called', async () => {
        const cwd = createProject({ manifest: demo });
        const chooseSkills = chooser();

        for (const name of ALL) {
            mkdirSync(join(cwd, '.claude', 'skills', name), {
                recursive: true,
            });
        }

        await expect(
            planPrimer(cwd, { answer: () => holaSettings, chooseSkills }),
        ).resolves.toMatchObject({
            skills: { install: [], suggested: [], blocked: false },
        });
        expect(chooseSkills).not.toHaveBeenCalled();
    });

    test.each([
        [
            '.claude is a file',
            (cwd: string) => writeFileSync(join(cwd, '.claude'), ''),
        ],
        [
            '.claude/skills is a file',
            (cwd: string) => {
                mkdirSync(join(cwd, '.claude'));
                writeFileSync(join(cwd, '.claude', 'skills'), '');
            },
        ],
    ])('blocked when %s: nothing is offered', async (_name, make) => {
        const cwd = createProject({ manifest: vueHola });
        const chooseSkills = chooser();

        make(cwd);

        await expect(
            planPrimer(cwd, { answer: () => holaSettings, chooseSkills }),
        ).resolves.toMatchObject({
            skills: { install: [], suggested: [], blocked: true },
        });
        expect(chooseSkills).not.toHaveBeenCalled();
    });

    posixOnly('blocked when .claude is a symlink to a folder', async () => {
        const cwd = createProject({ manifest: vueHola });

        mkdirSync(join(cwd, 'real'));
        symlinkSync('real', join(cwd, '.claude'));

        await expect(
            planPrimer(cwd, {
                answer: () => holaSettings,
                chooseSkills: chooser(),
            }),
        ).resolves.toMatchObject({ skills: { blocked: true } });
    });

    test('without chooseSkills, no skill is installed and the suggested ones are named', async () => {
        const cwd = createProject({ manifest: vueHola });

        await expect(planPrimer(cwd)).resolves.toMatchObject({
            skills: { install: [], suggested: SUGGESTED, blocked: false },
        });
    });

    test('the chosen skills are rendered once each, in name order', async () => {
        const cwd = createProject({ manifest: demo });
        const plan = await planPrimer(cwd, {
            answer: () => holaSettings,
            chooseSkills: chooser([
                'make-component',
                'db-migration',
                'make-component',
            ]),
        });

        expect(plan.skills.install.map((tree) => tree.name)).toEqual([
            'db-migration',
            'make-component',
        ]);
        expect(plan.skills.suggested).toEqual(['component-tests-and-stories']);
    });

    test('a skill that was not offered stops before any change', async () => {
        const cwd = createProject({ manifest: demo });
        const before = snapshot(cwd);

        mkdirSync(join(cwd, '.claude', 'skills', 'make-component'), {
            recursive: true,
        });

        for (const name of ['make-component', 'tdd']) {
            await expect(
                planPrimer(cwd, {
                    answer: () => holaSettings,
                    chooseSkills: chooser([name]),
                }),
            ).rejects.toThrow(
                new ForgeError(
                    `Forge can't add the skill "${name}": it wasn't one of the skills offered.`,
                ),
            );
        }

        expect(snapshot(cwd)).toEqual({ ...before, '.claude': '<dir>' });
    });
});

describe('the render basis (R3)', () => {
    test('comes from the snapshot detection took, before any question', async () => {
        const manifest = {
            ...demo,
            devDependencies: {
                ...demo.devDependencies,
                '@jakezneal/hola': '^1.11.0',
                vue: '^3.5.0',
            },
        };
        const holaSettings: PrimerSettings = {
            ...settings,
            ruleSets: ['typescript', 'components', 'hola'],
        };
        const cwd = createProject({ manifest });
        const expected = await primedAgents(cwd, holaSettings);
        const answer = vi.fn(() => {
            // The user adds a make:component script while Forge asks.
            writeFileSync(
                join(cwd, 'package.json'),
                JSON.stringify({
                    ...manifest,
                    scripts: {
                        ...manifest.scripts,
                        'make:component': 'hola make:component',
                    },
                }),
            );

            return holaSettings;
        });

        expect(expected).toContain('`pnpm exec hola make:component ');
        await expect(planPrimer(cwd, { answer })).resolves.toMatchObject({
            agents: { action: 'create', after: expected },
        });
        expect(answer).toHaveBeenCalledTimes(1);
    });
});
