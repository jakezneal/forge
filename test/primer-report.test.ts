import { describe, expect, test } from 'vitest';
import type { AddPrimerResult, PrimerPlan } from '../src/tools/primer';
import { describePlan, reportResult } from '../src/tools/primer/report';

const base = {
    cwd: '/project',
    destructive: false,
} as const;

const noSkills = { installed: [], suggested: [], blocked: false };

const plan = (
    agents: PrimerPlan['agents'],
    claude: PrimerPlan['claude'] = { action: 'imports' },
    destructive = false,
    skills: PrimerPlan['skills'] = {
        install: [],
        suggested: [],
        blocked: false,
    },
): PrimerPlan => ({ ...base, agents, claude, skills, destructive });

const result = (
    agents: AddPrimerResult['agents'],
    claude: AddPrimerResult['claude'],
    files: AddPrimerResult['files'] = { written: [], changed: [] },
    declined = false,
    skills: AddPrimerResult['skills'] = noSkills,
): AddPrimerResult => ({ declined, agents, claude, skills, files });

const tree = (name: string) => ({ name, files: [] });

const BLOCKED = {
    level: 'info',
    text: ".claude/skills isn't a folder Forge can use, so Forge didn't offer Primer's skills",
} as const;

const hint = (names: string) =>
    ({
        level: 'info',
        text: `Suggested skills for this project: ${names}. Run forge add primer without --yes to add them to .claude/skills.`,
    }) as const;

const diff = ['@@ -1,2 +1,2 @@', ' # Rules', '-- Old', '+- New'];

describe('describePlan', () => {
    test.each<[PrimerPlan['agents'], string]>([
        [{ action: 'create', after: '' }, 'Create AGENTS.md'],
        [{ action: 'keep', reason: 'chosen' }, 'Keep AGENTS.md as it is'],
        [{ action: 'keep', reason: 'existing' }, 'Keep AGENTS.md as it is'],
        [
            { action: 'unchanged' },
            "Keep AGENTS.md (it already has Primer's rules)",
        ],
        [
            { action: 'left', reason: 'not-regular' },
            "Leave AGENTS.md alone (it isn't a regular file)",
        ],
        [
            { action: 'left', reason: 'unusable' },
            "Leave AGENTS.md alone (it's larger than 100 KB or isn't UTF-8 text)",
        ],
    ])('AGENTS.md: %o', (agents, line) => {
        expect(describePlan(plan(agents))[0]).toBe(line);
    });

    test.each<[PrimerPlan['claude'], string]>([
        [
            { action: 'create', after: '@AGENTS.md\n' },
            'Create CLAUDE.md (@AGENTS.md)',
        ],
        [
            {
                action: 'prepend',
                before: Buffer.from(''),
                after: Buffer.from(''),
            },
            'Add @AGENTS.md to the top of CLAUDE.md',
        ],
        [
            { action: 'imports' },
            'Keep CLAUDE.md (it already imports AGENTS.md)',
        ],
        [
            { action: 'left', reason: 'not-regular' },
            "Leave CLAUDE.md alone (it isn't a regular file)",
        ],
        [
            { action: 'left', reason: 'agents-not-regular' },
            "Leave CLAUDE.md alone (AGENTS.md isn't a regular file)",
        ],
    ])('CLAUDE.md: %o', (claude, line) => {
        expect(
            describePlan(plan({ action: 'create', after: '' }, claude)),
        ).toEqual(['Create AGENTS.md', line]);
    });

    test('one line per skill, after CLAUDE.md and before the review (AC12)', () => {
        expect(
            describePlan(
                plan(
                    {
                        action: 'replace',
                        before: Buffer.from(''),
                        after: '',
                        diff,
                        lost: [],
                    },
                    { action: 'imports' },
                    false,
                    {
                        install: [tree('db-migration'), tree('make-component')],
                        suggested: [],
                        blocked: false,
                    },
                ),
            ).slice(0, 5),
        ).toEqual([
            "Replace AGENTS.md with Primer's version (+1 \u22121 lines)",
            'Keep CLAUDE.md (it already imports AGENTS.md)',
            'Add skill db-migration to .claude/skills',
            'Add skill make-component to .claude/skills',
            '',
        ]);
    });

    test('replace shows the diff and every line kept', () => {
        expect(
            describePlan(
                plan({
                    action: 'replace',
                    before: Buffer.from(''),
                    after: '',
                    diff,
                    lost: [],
                }),
            ),
        ).toEqual([
            "Replace AGENTS.md with Primer's version (+1 \u22121 lines)",
            'Keep CLAUDE.md (it already imports AGENTS.md)',
            '',
            'Changes to AGENTS.md:',
            ...diff,
            '',
            'Every line of your AGENTS.md is in the new version.',
        ]);
    });

    test('merge shows the diff, lost lines and notes', () => {
        expect(
            describePlan(
                plan(
                    {
                        action: 'merge',
                        before: Buffer.from(''),
                        after: '',
                        diff,
                        lost: ['- Old'],
                        notes: ['Kept your tabs rule.', 'Dropped a duplicate.'],
                    },
                    { action: 'imports' },
                    true,
                ),
            ),
        ).toEqual([
            "Merge Primer's rules into AGENTS.md (+1 \u22121 lines)",
            'Keep CLAUDE.md (it already imports AGENTS.md)',
            '',
            'Changes to AGENTS.md:',
            ...diff,
            '',
            "1 line of your AGENTS.md isn't in the new version:",
            '  - Old',
            '',
            'Notes from Claude Code:',
            '- Kept your tabs rule.',
            '- Dropped a duplicate.',
        ]);
    });

    test('a merge without notes has no notes block', () => {
        const lines = describePlan(
            plan({
                action: 'merge',
                before: Buffer.from(''),
                after: '',
                diff,
                lost: [],
                notes: [],
            }),
        );

        expect(lines.at(-1)).toBe(
            'Every line of your AGENTS.md is in the new version.',
        );
    });

    test('lists at most 20 lost lines', () => {
        const lost = Array.from({ length: 23 }, (_, i) => `Rule ${i + 1}`);
        const lines = describePlan(
            plan({
                action: 'replace',
                before: Buffer.from(''),
                after: '',
                diff,
                lost,
            }),
        );
        const start = lines.indexOf(
            "23 lines of your AGENTS.md aren't in the new version:",
        );

        expect(lines.slice(start + 1)).toEqual([
            ...lost.slice(0, 20).map((line) => `  ${line}`),
            '  and 3 more',
        ]);
    });

    test('control characters from the existing file are never printed', () => {
        const lines = describePlan(
            plan({
                action: 'replace',
                before: Buffer.from(''),
                after: '',
                diff: ['@@ -1 +1 @@', '-\u001b[2Jx\ty'],
                lost: ['\u001b[2Jx'],
            }),
        );

        expect(lines).toContain('-\uFFFD[2Jx\ty');
        expect(lines).toContain('  \uFFFD[2Jx');
    });
});

describe('reportResult', () => {
    test('a fresh setup', () => {
        expect(
            reportResult(
                result(
                    { action: 'created' },
                    { action: 'created' },
                    { written: ['AGENTS.md', 'CLAUDE.md'], changed: [] },
                ),
            ),
        ).toEqual([
            { level: 'success', text: 'Created AGENTS.md' },
            { level: 'success', text: 'Created CLAUDE.md' },
        ]);
    });

    test('merged, replaced and prepended', () => {
        expect(
            reportResult(
                result(
                    { action: 'merged', notes: [], lost: [] },
                    { action: 'prepended' },
                ),
            ),
        ).toEqual([
            { level: 'success', text: "Merged Primer's rules into AGENTS.md" },
            { level: 'success', text: 'Added @AGENTS.md to CLAUDE.md' },
        ]);
        expect(
            reportResult(
                result({ action: 'replaced', lost: [] }, { action: 'imports' }),
            ),
        ).toEqual([
            {
                level: 'success',
                text: "Replaced AGENTS.md with Primer's version",
            },
            { level: 'info', text: 'CLAUDE.md already imports AGENTS.md' },
        ]);
    });

    test('kept under --yes gives the hint (AC7)', () => {
        expect(
            reportResult(
                result(
                    { action: 'kept', reason: 'existing' },
                    { action: 'created' },
                ),
            ),
        ).toEqual([
            {
                level: 'info',
                text: "AGENTS.md already exists, so Forge left it alone. Run forge add primer without --yes to merge Primer's rules into it.",
            },
            { level: 'success', text: 'Created CLAUDE.md' },
        ]);
    });

    test('kept by choice', () => {
        expect(
            reportResult(
                result(
                    { action: 'kept', reason: 'chosen' },
                    { action: 'prepended' },
                ),
            ),
        ).toEqual([
            {
                level: 'info',
                text: 'AGENTS.md already exists, so Forge left it alone',
            },
            { level: 'success', text: 'Added @AGENTS.md to CLAUDE.md' },
        ]);
    });

    test.each(['existing', 'chosen'] as const)(
        'Primer is already set up when AGENTS.md is kept (%s) and CLAUDE.md imports it (AC10)',
        (reason) => {
            expect(
                reportResult(
                    result({ action: 'kept', reason }, { action: 'imports' }),
                ),
            ).toEqual([{ level: 'info', text: 'Primer is already set up' }]);
        },
    );

    test('unchanged', () => {
        expect(
            reportResult(
                result({ action: 'unchanged' }, { action: 'imports' }),
            ),
        ).toEqual([
            { level: 'info', text: "AGENTS.md already has Primer's rules" },
            { level: 'info', text: 'CLAUDE.md already imports AGENTS.md' },
        ]);
    });

    test('files Forge left alone (AC8, AC9)', () => {
        expect(
            reportResult(
                result(
                    { action: 'left', reason: 'not-regular' },
                    { action: 'left', reason: 'agents-not-regular' },
                ),
            ),
        ).toEqual([
            {
                level: 'info',
                text: "AGENTS.md isn't a regular file, so Forge left it alone",
            },
            {
                level: 'info',
                text: "Forge left CLAUDE.md alone because AGENTS.md isn't a regular file",
            },
        ]);
        expect(
            reportResult(
                result(
                    { action: 'left', reason: 'unusable' },
                    { action: 'left', reason: 'not-regular' },
                ),
            ),
        ).toEqual([
            {
                level: 'info',
                text: "AGENTS.md is larger than 100 KB or isn't UTF-8 text, so Forge left it alone",
            },
            {
                level: 'info',
                text: "CLAUDE.md isn't a regular file, so Forge left it alone",
            },
        ]);
    });

    test('added skills, then the blocked line and the hint (AC12, AC13, AC14)', () => {
        expect(
            reportResult(
                result(
                    { action: 'created' },
                    { action: 'created' },
                    { written: ['AGENTS.md', 'CLAUDE.md'], changed: [] },
                    false,
                    {
                        installed: ['db-migration', 'make-component'],
                        suggested: ['component-tests-and-stories'],
                        blocked: false,
                    },
                ),
            ),
        ).toEqual([
            { level: 'success', text: 'Created AGENTS.md' },
            { level: 'success', text: 'Created CLAUDE.md' },
            {
                level: 'success',
                text: 'Added skill db-migration to .claude/skills',
            },
            {
                level: 'success',
                text: 'Added skill make-component to .claude/skills',
            },
            hint('component-tests-and-stories'),
        ]);
        expect(
            reportResult(
                result(
                    { action: 'created' },
                    { action: 'created' },
                    undefined,
                    false,
                    { installed: [], suggested: [], blocked: true },
                ),
            ),
        ).toEqual([
            { level: 'success', text: 'Created AGENTS.md' },
            { level: 'success', text: 'Created CLAUDE.md' },
            BLOCKED,
        ]);
    });

    test('Primer is already set up, then the hint or the blocked line (AC15)', () => {
        expect(
            reportResult(
                result(
                    { action: 'kept', reason: 'existing' },
                    { action: 'imports' },
                    undefined,
                    false,
                    {
                        installed: [],
                        suggested: [
                            'component-tests-and-stories',
                            'make-component',
                        ],
                        blocked: false,
                    },
                ),
            ),
        ).toEqual([
            { level: 'info', text: 'Primer is already set up' },
            hint('component-tests-and-stories, make-component'),
        ]);
        expect(
            reportResult(
                result(
                    { action: 'kept', reason: 'existing' },
                    { action: 'imports' },
                    undefined,
                    false,
                    { installed: [], suggested: [], blocked: true },
                ),
            ),
        ).toEqual([
            { level: 'info', text: 'Primer is already set up' },
            BLOCKED,
        ]);
    });

    test('no hint after the skills chooser was asked (R1)', () => {
        const suggested = { installed: [], suggested: ['make-component'] };

        expect(
            reportResult(
                result(
                    { action: 'created' },
                    { action: 'created' },
                    { written: ['AGENTS.md', 'CLAUDE.md'], changed: [] },
                    false,
                    {
                        installed: ['component-tests-and-stories'],
                        suggested: ['make-component'],
                        blocked: false,
                    },
                ),
                { skillsAsked: true },
            ),
        ).toEqual([
            { level: 'success', text: 'Created AGENTS.md' },
            { level: 'success', text: 'Created CLAUDE.md' },
            {
                level: 'success',
                text: 'Added skill component-tests-and-stories to .claude/skills',
            },
        ]);
        expect(
            reportResult(
                result(
                    { action: 'kept', reason: 'chosen' },
                    { action: 'imports' },
                    undefined,
                    false,
                    { ...suggested, blocked: false },
                ),
                { skillsAsked: true },
            ),
        ).toEqual([{ level: 'info', text: 'Primer is already set up' }]);
        expect(
            reportResult(
                result(
                    { action: 'kept', reason: 'existing' },
                    { action: 'imports' },
                    undefined,
                    false,
                    { ...suggested, blocked: false },
                ),
                { skillsAsked: false },
            ),
        ).toEqual([
            { level: 'info', text: 'Primer is already set up' },
            hint('make-component'),
        ]);
    });

    test('skills added beside a kept AGENTS.md are not "already set up"', () => {
        expect(
            reportResult(
                result(
                    { action: 'kept', reason: 'chosen' },
                    { action: 'imports' },
                    undefined,
                    false,
                    {
                        installed: ['make-component'],
                        suggested: [],
                        blocked: false,
                    },
                ),
            ),
        ).toEqual([
            {
                level: 'info',
                text: 'AGENTS.md already exists, so Forge left it alone',
            },
            { level: 'info', text: 'CLAUDE.md already imports AGENTS.md' },
            {
                level: 'success',
                text: 'Added skill make-component to .claude/skills',
            },
        ]);
    });

    test('declined (AC17)', () => {
        expect(
            reportResult(
                result(
                    { action: 'created' },
                    { action: 'created' },
                    { written: [], changed: [] },
                    true,
                ),
            ),
        ).toEqual([{ level: 'info', text: 'Left Primer unchanged' }]);
    });
});
