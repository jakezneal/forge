import { log, note, spinner } from '@clack/prompts';
import { confirm, multiselect, select, text } from '@jakezneal/cli-kit';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { AgentError, type ClaudeRunner } from '../src/agent/claude';
import { primerPrompts } from '../src/tools/primer/ask';
import type {
    PrimerDefaults,
    PrimerSettings,
} from '../src/tools/primer/settings';

vi.mock('@jakezneal/cli-kit', () => ({
    PROMPT_CANCELLED: 'PROMPT_CANCELLED',
    select: vi.fn(),
    confirm: vi.fn(),
    text: vi.fn(),
    multiselect: vi.fn(),
}));

vi.mock('@clack/prompts', () => ({
    log: { info: vi.fn(), warn: vi.fn() },
    note: vi.fn(),
    spinner: vi.fn(),
}));

const spin = {
    start: vi.fn(),
    stop: vi.fn(),
    clear: vi.fn(),
    isCancelled: false,
};

beforeEach(() => {
    spin.isCancelled = false;
    vi.mocked(spinner).mockReturnValue(
        spin as unknown as ReturnType<typeof spinner>,
    );
});

afterEach(() => {
    vi.resetAllMocks();
});

const withoutTerminal =
    'Forge needs a terminal to ask how to set up Primer. Pass --yes to use the detected settings.';

const defaults: PrimerDefaults = {
    name: 'demo-lib',
    description: 'a tiny maths library',
    techStack: ['TypeScript', 'Vitest'],
    layout: [],
    commands: [],
    projectEssentials: [],
    extraStopRules: [],
    commits: [],
    baselineCommands: ['pnpm run test'],
    dodCommands: ['pnpm run build'],
    extraDoneChecks: [],
    ruleSets: ['typescript'],
    toolingConfig: ['tsconfig.json'],
};

/** What Claude Code answers: every agent field. */
const agentAnswer = {
    description: 'a maths library for Vue apps',
    techStack: ['TypeScript', 'Vue'],
    purpose: 'Maths helpers for Vue apps.',
    layout: ['`src/`: the helpers'],
    commands: [],
    writingStyle: '',
    projectEssentials: ['Export helpers from src/index.ts.'],
    extraStopRules: ['Change the public API.'],
    commits: [],
    baselineCommands: ['pnpm run typecheck', 'pnpm run test'],
    dodCommands: ['pnpm run build'],
    extraDoneChecks: [],
};

const context: PrimerSettings = {
    name: 'demo-lib',
    description: 'a maths library for Vue apps',
    techStack: ['TypeScript', 'Vue'],
    purpose: 'Maths helpers for Vue apps.',
    layout: ['`src/`: the helpers'],
    commands: [],
    projectEssentials: ['Export helpers from src/index.ts.'],
    extraStopRules: ['Change the public API.'],
    commits: [],
    baselineCommands: ['pnpm run typecheck', 'pnpm run test'],
    dodCommands: ['pnpm run build'],
    extraDoneChecks: [],
    ruleSets: ['typescript'],
    toolingConfig: ['tsconfig.json'],
};

const CLAUDE = '/usr/local/bin/claude';

/** Feeds answers in order, and records the order the prompts ran in. */
const answers = ({
    selects = [],
    confirms = [],
    texts = [],
}: {
    selects?: string[];
    confirms?: boolean[];
    texts?: (string | undefined)[];
}): string[] => {
    const order: string[] = [];

    vi.mocked(select).mockImplementation(async ({ message }) => {
        order.push(message);

        return selects.shift();
    });
    vi.mocked(confirm).mockImplementation(async ({ message }) => {
        order.push(message);

        return confirms.shift() ?? true;
    });
    vi.mocked(text).mockImplementation(async ({ message }) => {
        order.push(message);

        return texts.shift();
    });

    return order;
};

const prompts = ({
    found = true,
    run = vi.fn<ClaudeRunner>(),
}: { found?: boolean; run?: ReturnType<typeof vi.fn<ClaudeRunner>> } = {}) => ({
    run,
    ...primerPrompts({
        cwd: '/project',
        run,
        find: () => (found ? CLAUDE : undefined),
    }),
});

/** The questions for the detected defaults, answered by keeping everything. */
const keepEverything = [
    'demo-lib',
    'a tiny maths library',
    'TypeScript, Vitest',
    ...Array.from({ length: 10 }, () => undefined),
];

const PURPOSE = 'What is the codebase for? (leave empty to skip)';
const WRITING_STYLE =
    'Writing style for docs, comments and commits (for example "British English"; leave empty to skip)';

const QUESTIONS = [
    'Project name',
    'What is it? (for example "a Vue component library")',
    'Tech stack (comma-separated)',
    PURPOSE,
    'Add a layout entry (leave empty to finish)',
    'Add a command (leave empty to finish)',
    WRITING_STYLE,
    'Add a project essential (leave empty to finish)',
    'Add a stop rule (leave empty to finish)',
    'Add a commit rule (leave empty to finish)',
    'Keep these?',
    'Add a baseline command (leave empty to finish)',
    'Keep these?',
    'Add a Definition of Done command (leave empty to finish)',
    'Add a Definition of Done check (leave empty to finish)',
];

describe('chooseAgents (AC11)', () => {
    test('offers merge first when claude is found', async () => {
        answers({ selects: ['merge'] });

        const { chooseAgents, run } = prompts();

        await expect(chooseAgents()).resolves.toBe('merge');
        expect(select).toHaveBeenCalledWith({
            message:
                'AGENTS.md already exists. What should Forge do with it? (for Primer)',
            options: [
                {
                    value: 'merge',
                    label: "Merge Primer's rules into it",
                    hint: 'Claude Code merges, you review the result',
                },
                {
                    value: 'replace',
                    label: "Replace it with Primer's version",
                    hint: "you see what's removed first",
                },
                { value: 'keep', label: 'Keep it as it is' },
            ],
            initialValue: 'merge',
            withoutTerminal,
        });
        expect(log.info).not.toHaveBeenCalled();
        expect(run).not.toHaveBeenCalled();
    });

    test("without claude, says so and doesn't offer merge", async () => {
        answers({ selects: ['keep'] });

        const { chooseAgents, run } = prompts({ found: false });

        await expect(chooseAgents()).resolves.toBe('keep');
        expect(log.info).toHaveBeenCalledWith(
            "Claude Code (claude) isn't installed, so Forge can't merge AGENTS.md for you.",
        );
        expect(vi.mocked(log.info).mock.invocationCallOrder[0]).toBeLessThan(
            vi.mocked(select).mock.invocationCallOrder[0] ?? 0,
        );
        expect(select).toHaveBeenCalledWith(
            expect.objectContaining({
                options: [
                    expect.objectContaining({ value: 'replace' }),
                    expect.objectContaining({ value: 'keep' }),
                ],
                initialValue: 'keep',
            }),
        );
        expect(run).not.toHaveBeenCalled();
    });

    test('looks for claude only once', () => {
        const find = vi.fn(() => CLAUDE);
        const { chooseAgents, answer } = primerPrompts({
            cwd: '/project',
            find,
        });

        answers({
            selects: ['replace'],
            confirms: [false],
            texts: [...keepEverything],
        });

        return chooseAgents()
            .then(() => answer(defaults))
            .then(() => expect(find).toHaveBeenCalledTimes(1));
    });
});

describe('answer (AC12)', () => {
    test('without claude: no consent, the questions start from detection', async () => {
        const order = answers({ texts: [...keepEverything] });
        const { answer, run } = prompts({ found: false });

        await expect(answer(defaults)).resolves.toEqual(defaults);
        expect(order).toEqual(QUESTIONS);
        expect(run).not.toHaveBeenCalled();
        expect(spinner).not.toHaveBeenCalled();
    });

    test('declining the consent: questions from detection, no agent', async () => {
        const order = answers({
            confirms: [false],
            texts: [...keepEverything],
        });
        const { answer, run } = prompts();

        await expect(answer(defaults)).resolves.toEqual(defaults);
        expect(order).toEqual([
            'Let Claude Code read this codebase (read-only) to fill in AGENTS.md? (for Primer)',
            ...QUESTIONS,
        ]);
        expect(confirm).toHaveBeenNthCalledWith(1, {
            message:
                'Let Claude Code read this codebase (read-only) to fill in AGENTS.md? (for Primer)',
            initialValue: true,
            withoutTerminal,
        });
        expect(run).not.toHaveBeenCalled();
    });

    test('use: shows the context and returns it', async () => {
        const order = answers({ confirms: [true], selects: ['use'] });
        const run = vi.fn<ClaudeRunner>().mockResolvedValue(agentAnswer);
        const { answer } = prompts({ run });

        await expect(answer(defaults)).resolves.toEqual(context);
        expect(run).toHaveBeenCalledWith(
            expect.objectContaining({ cwd: '/project', tools: 'read' }),
            { command: CLAUDE, signal: expect.any(AbortSignal) },
        );
        expect(spin.start).toHaveBeenCalledWith(
            'Claude Code is reading the codebase (read-only)',
        );
        expect(note).toHaveBeenCalledWith(
            [
                'Name: demo-lib',
                'What it is: a maths library for Vue apps',
                'Tech stack: TypeScript, Vue',
                'Purpose: Maths helpers for Vue apps.',
                'Layout: `src/`: the helpers',
                'Commands: none',
                'Writing style: none',
                'Project essentials: Export helpers from src/index.ts.',
                'Extra stop rules: Change the public API.',
                'Commit rules: none',
                'Baseline commands: pnpm run typecheck, pnpm run test',
                'Definition of Done commands: pnpm run build',
                'Extra Definition of Done checks: none',
                'Rule sets: typescript',
                'Tooling config: tsconfig.json',
            ].join('\n'),
            'Context from Claude Code',
        );
        expect(select).toHaveBeenCalledWith({
            message: 'Use this context for AGENTS.md?',
            options: [
                { value: 'use', label: 'Use it' },
                { value: 'edit', label: 'Edit it' },
            ],
            initialValue: 'use',
            withoutTerminal,
        });
        expect(order).toEqual([
            'Let Claude Code read this codebase (read-only) to fill in AGENTS.md? (for Primer)',
            'Use this context for AGENTS.md?',
        ]);
        expect(text).not.toHaveBeenCalled();
    });

    test("edit: the questions start from the agent's values", async () => {
        answers({
            confirms: [true, true, true, true, true, false],
            selects: ['edit'],
        });

        // Each question is answered with the value it starts from.
        vi.mocked(text).mockImplementation(
            async ({ initialValue }) => initialValue,
        );

        const run = vi.fn<ClaudeRunner>().mockResolvedValue(agentAnswer);
        const { answer } = prompts({ run });

        await expect(answer(defaults)).resolves.toEqual({
            ...context,
            dodCommands: [],
        });
        expect(text).toHaveBeenNthCalledWith(1, {
            message: 'Project name',
            initialValue: 'demo-lib',
            validate: expect.any(Function),
            withoutTerminal,
        });
        expect(text).toHaveBeenNthCalledWith(2, {
            message: 'What is it? (for example "a Vue component library")',
            initialValue: 'a maths library for Vue apps',
            validate: expect.any(Function),
            withoutTerminal,
        });
        expect(text).toHaveBeenNthCalledWith(3, {
            message: 'Tech stack (comma-separated)',
            initialValue: 'TypeScript, Vue',
            validate: expect.any(Function),
            withoutTerminal,
        });
        expect(text).toHaveBeenNthCalledWith(4, {
            message: PURPOSE,
            initialValue: 'Maths helpers for Vue apps.',
            validate: expect.any(Function),
            withoutTerminal,
        });
        expect(text).toHaveBeenCalledWith({
            message: WRITING_STYLE,
            initialValue: '',
            validate: expect.any(Function),
            withoutTerminal,
        });
        expect(note).toHaveBeenCalledWith('- `src/`: the helpers', 'Layout');
        expect(note).toHaveBeenCalledWith(
            '- Export helpers from src/index.ts.',
            'Project essentials',
        );
        expect(note).toHaveBeenCalledWith(
            '- pnpm run typecheck\n- pnpm run test',
            'Baseline commands',
        );
    });

    test('a failed gather warns and asks from detection', async () => {
        const order = answers({ confirms: [true], texts: [...keepEverything] });
        const run = vi
            .fn<ClaudeRunner>()
            .mockRejectedValue(new AgentError('it stopped (error_max_turns)'));
        const { answer } = prompts({ run });

        await expect(answer(defaults)).resolves.toEqual(defaults);
        expect(log.warn).toHaveBeenCalledWith(
            "Claude Code couldn't gather the context: it stopped (error_max_turns). Answer the questions instead.",
        );
        expect(spin.clear).toHaveBeenCalled();
        expect(order.slice(1)).toEqual(QUESTIONS);
    });

    test('an answer that does not fit is a failure too', async () => {
        answers({ confirms: [true], texts: [...keepEverything] });

        const run = vi.fn<ClaudeRunner>().mockResolvedValue({ description: 3 });
        const { answer } = prompts({ run });

        await expect(answer(defaults)).resolves.toEqual(defaults);
        expect(log.warn).toHaveBeenCalledWith(
            expect.stringMatching(
                /^Claude Code couldn't gather the context: its answer didn't fit \(/,
            ),
        );
    });

    test('Ctrl+C during the spinner cancels', async () => {
        answers({ confirms: [true] });

        const run = vi.fn<ClaudeRunner>().mockImplementation(async () => {
            spin.isCancelled = true;

            throw new AgentError('it was stopped by SIGINT');
        });
        const { answer } = prompts({ run });

        await expect(answer(defaults)).rejects.toMatchObject({
            name: 'PROMPT_CANCELLED',
        });
        expect(log.warn).not.toHaveBeenCalled();
        expect(text).not.toHaveBeenCalled();
    });

    test('a signal to Forge cancels the spinner and aborts the run (R5)', async () => {
        answers({ confirms: [true] });

        let aborted: boolean | undefined;
        const run = vi
            .fn<ClaudeRunner>()
            .mockImplementation(async (_request, options) => {
                spin.isCancelled = true;
                vi.mocked(spinner).mock.calls[0]?.[0]?.onCancel?.();
                aborted = options?.signal?.aborted;

                throw new AgentError('it was cancelled');
            });
        const { answer } = prompts({ run });

        await expect(answer(defaults)).rejects.toMatchObject({
            name: 'PROMPT_CANCELLED',
        });
        expect(aborted).toBe(true);
        expect(log.warn).not.toHaveBeenCalled();
    });
});

describe('the questions (AC12, AC14)', () => {
    const validators = async () => {
        answers({ texts: [...keepEverything] });

        const { answer } = prompts({ found: false });

        await answer(defaults);

        return vi
            .mocked(text)
            .mock.calls.map(
                ([options]) =>
                    options.validate as (
                        value: string | undefined,
                    ) => string | undefined,
            );
    };

    test('validate the text rules', async () => {
        const [name, description] = await validators();

        expect(name?.(' ')).toBe('Required');
        expect(description?.('x'.repeat(201))).toBe(
            'Keep it to 200 characters or fewer',
        );
        expect(description?.('a \u001b[31mlibrary')).toBe(
            'Use plain text, without control characters',
        );
        expect(description?.('a library')).toBeUndefined();
    });

    test('the tech stack needs an item and at most 15', async () => {
        const [, , stack] = await validators();

        expect(stack?.(' , ,')).toBe('Add at least one item');
        expect(
            stack?.(Array.from({ length: 16 }, (_, i) => `T${i}`).join(',')),
        ).toBe('Keep it to 15 items or fewer');
        expect(stack?.('TypeScript, Vue')).toBeUndefined();
    });

    test('optional texts accept an empty answer (AC9)', async () => {
        const all = await validators();
        const purpose = all[3];
        const writingStyle = all[6];

        expect(purpose?.(undefined)).toBeUndefined();
        expect(purpose?.(' ')).toBeUndefined();
        expect(writingStyle?.('')).toBeUndefined();
        expect(writingStyle?.('x'.repeat(201))).toBe(
            'Keep it to 200 characters or fewer',
        );
        expect(purpose?.('a \u202Epurpose')).toBe(
            'Use plain text, without control characters',
        );
    });

    test('list items may be blank (to finish) but not have backticks in commands', async () => {
        const all = await validators();
        const layout = all[4];
        const essential = all[7];
        const baseline = all[10];

        expect(layout?.('`src/`: the code')).toBeUndefined();
        expect(essential?.(undefined)).toBeUndefined();
        expect(essential?.('Use `as const`.')).toBeUndefined();
        expect(baseline?.('`pnpm test`')).toBe('Leave out backticks');
        expect(baseline?.('x'.repeat(201))).toBe(
            'Keep it to 200 characters or fewer',
        );
    });

    test('answers are normalised, split and added to', async () => {
        answers({
            confirms: [false, true],
            texts: [
                ' demo  lib ',
                'a tiny\tlibrary',
                'TypeScript, , Vue ',
                '  Maths  helpers. ',
                '`src/`: the code',
                undefined,
                undefined,
                '  British English ',
                '  Keep the API small. ',
                undefined,
                undefined,
                'Use Conventional Commits.',
                undefined,
                'pnpm run lint',
                undefined,
                undefined,
                'The README is up to date.',
                undefined,
            ],
        });

        const { answer } = prompts({ found: false });

        await expect(answer(defaults)).resolves.toEqual({
            name: 'demo lib',
            description: 'a tiny library',
            techStack: ['TypeScript', 'Vue'],
            purpose: 'Maths helpers.',
            layout: ['`src/`: the code'],
            commands: [],
            writingStyle: 'British English',
            projectEssentials: ['Keep the API small.'],
            extraStopRules: [],
            commits: ['Use Conventional Commits.'],
            baselineCommands: ['pnpm run lint'],
            dodCommands: ['pnpm run build'],
            extraDoneChecks: ['The README is up to date.'],
            ruleSets: ['typescript'],
            toolingConfig: ['tsconfig.json'],
        });
    });

    test('stops asking for items at 15', async () => {
        const fifteen = Array.from({ length: 15 }, (_, i) => `Rule ${i}.`);

        answers({
            texts: [
                'demo-lib',
                'a library',
                'TypeScript',
                undefined,
                undefined,
                undefined,
                undefined,
                ...fifteen,
                ...Array.from({ length: 5 }, () => undefined),
            ],
        });

        const { answer } = prompts({ found: false });
        const settings = await answer(defaults);

        expect(settings.projectEssentials).toEqual(fifteen);
        expect(
            vi
                .mocked(text)
                .mock.calls.filter(
                    ([options]) =>
                        options.message ===
                        'Add a project essential (leave empty to finish)',
                ),
        ).toHaveLength(15);
    });

    test('every prompt passes withoutTerminal', async () => {
        answers({
            confirms: [true],
            selects: ['edit'],
            texts: [...keepEverything],
        });

        vi.mocked(multiselect).mockResolvedValue([]);

        const run = vi.fn<ClaudeRunner>().mockResolvedValue({
            ...agentAnswer,
            layout: [],
            projectEssentials: [],
            extraStopRules: [],
            baselineCommands: ['pnpm run test'],
        });
        const { answer, chooseSkills } = prompts({ run });

        await answer(defaults);
        await chooseSkills({ offered: ['make-component'], suggested: [] });

        for (const mock of [select, confirm, text, multiselect]) {
            for (const [options] of vi.mocked(mock).mock.calls) {
                expect(options).toMatchObject({ withoutTerminal });
            }
        }
    });
});

describe('the detected fields (AC9)', () => {
    test('rule sets and tooling config are never asked, and are carried over', async () => {
        const order = answers({ texts: [...keepEverything] });
        const { answer } = prompts({ found: false });
        const start: PrimerDefaults = {
            ...defaults,
            ruleSets: ['hola', 'changesets'],
            toolingConfig: ['.hola.config.js', '.changeset/config.json'],
        };

        await expect(answer(start)).resolves.toMatchObject({
            ruleSets: ['hola', 'changesets'],
            toolingConfig: ['.hola.config.js', '.changeset/config.json'],
        });
        expect(order).toEqual(QUESTIONS);
        expect(order.join('\n')).not.toMatch(/rule set|tooling/i);
    });
});

describe('chooseSkills (AC11)', () => {
    test('asks one multi-select, with the suggested skills ticked and hinted', async () => {
        vi.mocked(multiselect).mockResolvedValue(['make-component']);

        const { chooseSkills, run } = prompts();

        await expect(
            chooseSkills({
                offered: [
                    'component-tests-and-stories',
                    'db-migration',
                    'make-component',
                ],
                suggested: ['component-tests-and-stories', 'make-component'],
            }),
        ).resolves.toEqual(['make-component']);
        expect(multiselect).toHaveBeenCalledTimes(1);
        expect(multiselect).toHaveBeenCalledWith({
            message: 'Skills to add to .claude/skills (for Primer)',
            options: [
                {
                    value: 'component-tests-and-stories',
                    label: 'component-tests-and-stories',
                    hint: 'suggested',
                },
                { value: 'db-migration', label: 'db-migration' },
                {
                    value: 'make-component',
                    label: 'make-component',
                    hint: 'suggested',
                },
            ],
            initialValues: ['component-tests-and-stories', 'make-component'],
            required: false,
            withoutTerminal,
        });
        expect(run).not.toHaveBeenCalled();
    });

    test('nothing suggested: nothing ticked', async () => {
        vi.mocked(multiselect).mockResolvedValue([]);

        const { chooseSkills } = prompts({ found: false });

        await expect(
            chooseSkills({ offered: ['db-migration'], suggested: [] }),
        ).resolves.toEqual([]);
        expect(multiselect).toHaveBeenCalledWith(
            expect.objectContaining({
                options: [{ value: 'db-migration', label: 'db-migration' }],
                initialValues: [],
                required: false,
            }),
        );
    });
});

describe('merge (AC15, AC16)', () => {
    const primer = '## demo-lib rules\n\n### Essentials\n';
    const existing = '# Notes\n';

    test('a signal to Forge cancels the spinner and aborts the merge (R5)', async () => {
        let aborted: boolean | undefined;
        const run = vi
            .fn<ClaudeRunner>()
            .mockImplementation(async (_request, options) => {
                spin.isCancelled = true;
                vi.mocked(spinner).mock.calls[0]?.[0]?.onCancel?.();
                aborted = options?.signal?.aborted;

                throw new AgentError('it was cancelled');
            });
        const { merge } = prompts({ run });

        await expect(merge({ existing, primer })).rejects.toMatchObject({
            name: 'PROMPT_CANCELLED',
        });
        expect(aborted).toBe(true);
        expect(log.warn).not.toHaveBeenCalled();
        expect(select).not.toHaveBeenCalled();
    });

    test('runs the merge with a spinner', async () => {
        const run = vi.fn<ClaudeRunner>().mockResolvedValue({
            agentsMd: `${primer}\n# Notes\n`,
            notes: ['Kept Notes.'],
        });
        const { merge } = prompts({ run });

        await expect(merge({ existing, primer })).resolves.toEqual({
            action: 'merged',
            text: `${primer}\n# Notes\n`,
            notes: ['Kept Notes.'],
        });
        expect(run).toHaveBeenCalledWith(
            expect.objectContaining({ cwd: '/project', tools: 'none' }),
            { command: CLAUDE, signal: expect.any(AbortSignal) },
        );
        expect(spin.start).toHaveBeenCalledWith(
            'Claude Code is merging AGENTS.md',
        );
        expect(select).not.toHaveBeenCalled();
    });

    test('a failure warns, then offers replace or keep (keep first)', async () => {
        answers({ selects: ['replace'] });

        const run = vi.fn<ClaudeRunner>().mockResolvedValue({
            agentsMd: existing,
            notes: [],
        });
        const { merge } = prompts({ run });

        await expect(merge({ existing, primer })).resolves.toEqual({
            action: 'replace',
        });
        expect(log.warn).toHaveBeenCalledWith(
            "Claude Code couldn't merge AGENTS.md: its answer didn't fit (it's missing Primer's heading \"## demo-lib rules\").",
        );
        expect(select).toHaveBeenCalledWith({
            message: 'What should Forge do with AGENTS.md instead?',
            options: [
                { value: 'replace', label: "Replace it with Primer's version" },
                { value: 'keep', label: 'Keep it as it is' },
            ],
            initialValue: 'keep',
            withoutTerminal,
        });
    });

    test('a run failure keeps the file when chosen', async () => {
        answers({ selects: ['keep'] });

        const run = vi
            .fn<ClaudeRunner>()
            .mockRejectedValue(new AgentError("claude isn't installed"));
        const { merge } = prompts({ run });

        await expect(merge({ existing, primer })).resolves.toEqual({
            action: 'keep',
        });
        expect(log.warn).toHaveBeenCalledWith(
            "Claude Code couldn't merge AGENTS.md: claude isn't installed.",
        );
    });

    test('without claude, the fallback is offered straight away', async () => {
        answers({ selects: ['keep'] });

        const { merge, run } = prompts({ found: false });

        await expect(merge({ existing, primer })).resolves.toEqual({
            action: 'keep',
        });
        expect(run).not.toHaveBeenCalled();
        expect(log.warn).toHaveBeenCalledWith(
            "Claude Code couldn't merge AGENTS.md: claude isn't installed.",
        );
    });
});
