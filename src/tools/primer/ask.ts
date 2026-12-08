import { log, note, spinner } from '@clack/prompts';
import {
    confirm,
    multiselect,
    PROMPT_CANCELLED,
    select,
    text,
} from '@jakezneal/cli-kit';
import {
    AgentError,
    findClaude,
    runClaude,
    type ClaudeRunner,
} from '../../agent/claude';
import { describeContext, FIELDS, type Field } from './fields';
import { gatherContext } from './gather';
import { mergeAgents, type MergeInput } from './merge';
import type { AgentsChoice, MergeOutcome, PrimerSkillOffer } from './plan';
import {
    itemProblem,
    listProblem,
    maxItemsOf,
    normaliseList,
    normaliseText,
    textProblem,
    type PrimerDefaults,
    type PrimerSettings,
} from './settings';

const WITHOUT_TERMINAL =
    'Forge needs a terminal to ask how to set up Primer. Pass --yes to use the detected settings.';

export interface PrimerPromptOptions {
    /** The project root, where Claude Code runs. */
    cwd: string;
    run?: ClaudeRunner;
    /** Finds Claude Code's full path, or undefined when it isn't installed. */
    find?: () => string | undefined;
}

export interface PrimerPrompts {
    chooseAgents: () => Promise<AgentsChoice>;
    answer: (defaults: PrimerDefaults) => Promise<PrimerSettings>;
    merge: (input: MergeInput) => Promise<MergeOutcome>;
    chooseSkills: (offer: PrimerSkillOffer) => Promise<string[]>;
}

interface ChoiceOption {
    value: AgentsChoice;
    label: string;
    hint?: string;
}

const cancelled = (): Error => {
    const error = new Error();

    error.name = PROMPT_CANCELLED;

    return error;
};

/**
 * Runs `work` behind a spinner.
 *
 * - Ctrl+C at the keyboard: clack calls `process.exit(0)`, and `runClaude`'s
 *   exit hook sends Claude Code SIGTERM.
 * - SIGINT or SIGTERM sent to Forge: the spinner catches it, shows
 *   "Canceled" and calls `onCancel`, which aborts `work`'s signal. Claude
 *   Code gets SIGTERM, then SIGKILL if it's still running after the grace
 *   period, and this throws `PROMPT_CANCELLED`.
 */
const withSpinner = async <T>(
    message: string,
    done: string,
    work: (signal: AbortSignal) => Promise<T>,
): Promise<T> => {
    const controller = new AbortController();
    const spin = spinner({ onCancel: () => controller.abort() });

    spin.start(message);

    try {
        const value = await work(controller.signal);

        if (spin.isCancelled) {
            throw cancelled();
        }

        spin.stop(done);

        return value;
    } catch (error) {
        if (spin.isCancelled) {
            throw cancelled();
        }

        spin.clear();
        throw error;
    }
};

/** One text answer, normalised. An optional field may be left empty (`''`). */
const askText = async (field: Field, initialValue: string): Promise<string> =>
    normaliseText(
        (await text({
            message: field.question ?? field.label,
            initialValue,
            validate: field.optional
                ? (value) =>
                      normaliseText(value ?? '') === ''
                          ? undefined
                          : textProblem(value)
                : textProblem,
            withoutTerminal: WITHOUT_TERMINAL,
        })) ?? '',
    );

const splitList = (value: string | undefined): string[] =>
    normaliseList((value ?? '').split(','));

const askCommaList = async (
    field: Field,
    initial: readonly string[],
): Promise<string[]> =>
    splitList(
        await text({
            message: field.question ?? field.label,
            initialValue: initial.join(', '),
            validate: (value) => listProblem(field, splitList(value)),
            withoutTerminal: WITHOUT_TERMINAL,
        }),
    );

/** Primer's keep-or-add loop: show the items, ask to keep them, then add more. */
const askItems = async (
    field: Field,
    initial: readonly string[],
): Promise<string[]> => {
    let items = [...initial];

    if (items.length > 0) {
        note(items.map((item) => `- ${item}`).join('\n'), field.label);

        const keep = await confirm({
            message: 'Keep these?',
            initialValue: true,
            withoutTerminal: WITHOUT_TERMINAL,
        });

        if (!keep) {
            items = [];
        }
    }

    const problem = itemProblem(field);

    while (items.length < maxItemsOf(field)) {
        const added = normaliseText(
            (await text({
                message: `Add ${field.singular ?? 'an item'} (leave empty to finish)`,
                validate: (value) =>
                    normaliseText(value ?? '') === ''
                        ? undefined
                        : problem(value),
                withoutTerminal: WITHOUT_TERMINAL,
            })) ?? '',
        );

        if (added === '') {
            break;
        }

        items.push(added);
    }

    return items;
};

/**
 * Primer's questions, starting from `start`, in `FIELDS` order. Texts are
 * one answer (an optional one left empty is left out), a list with a
 * question is one comma-separated answer, other lists use the keep-or-add
 * loop, and detected fields are carried over without asking.
 */
const askQuestions = async (start: PrimerDefaults): Promise<PrimerSettings> => {
    const settings: Record<string, string | string[]> = {};

    for (const field of FIELDS) {
        const initial = start[field.key];

        if (field.source === 'detected') {
            if (initial !== undefined) {
                settings[field.key] = initial;
            }
        } else if (field.kind === 'text') {
            const value = await askText(
                field,
                typeof initial === 'string' ? initial : '',
            );

            if (value !== '') {
                settings[field.key] = value;
            }
        } else {
            const items = Array.isArray(initial) ? initial : [];

            settings[field.key] =
                field.question === undefined
                    ? await askItems(field, items)
                    : await askCommaList(field, items);
        }
    }

    return settings as unknown as PrimerSettings;
};

/**
 * The interactive callbacks for `addPrimer`: what to do with an existing
 * `AGENTS.md`, the context (from Claude Code, with consent, or from Primer's
 * questions), the skills to add and the merge. This is the only Primer module that prompts or
 * starts Claude Code. Throws `PROMPT_CANCELLED` or `PROMPT_NEEDS_TERMINAL`
 * before any change.
 */
export const primerPrompts = ({
    cwd,
    run = runClaude,
    find = findClaude,
}: PrimerPromptOptions): PrimerPrompts => {
    let found: { path: string | undefined } | undefined;

    const claude = (): string | undefined => {
        found ??= { path: find() };

        return found.path;
    };

    const chooseAgents = async (): Promise<AgentsChoice> => {
        const path = claude();

        if (path === undefined) {
            log.info(
                "Claude Code (claude) isn't installed, so Forge can't merge AGENTS.md for you.",
            );
        }

        return select<ChoiceOption[], AgentsChoice>({
            message:
                'AGENTS.md already exists. What should Forge do with it? (for Primer)',
            options: [
                ...(path === undefined
                    ? []
                    : [
                          {
                              value: 'merge' as const,
                              label: "Merge Primer's rules into it",
                              hint: 'Claude Code merges, you review the result',
                          },
                      ]),
                {
                    value: 'replace',
                    label: "Replace it with Primer's version",
                    hint: "you see what's removed first",
                },
                { value: 'keep', label: 'Keep it as it is' },
            ],
            initialValue: path === undefined ? 'keep' : 'merge',
            withoutTerminal: WITHOUT_TERMINAL,
        });
    };

    const answer = async (
        defaults: PrimerDefaults,
    ): Promise<PrimerSettings> => {
        const path = claude();

        if (path === undefined) {
            return askQuestions(defaults);
        }

        const consent = await confirm({
            message:
                'Let Claude Code read this codebase (read-only) to fill in AGENTS.md? (for Primer)',
            initialValue: true,
            withoutTerminal: WITHOUT_TERMINAL,
        });

        if (!consent) {
            return askQuestions(defaults);
        }

        let context: PrimerSettings;

        try {
            context = await withSpinner(
                'Claude Code is reading the codebase (read-only)',
                'Claude Code read the codebase',
                (signal) =>
                    gatherContext(cwd, defaults, run, {
                        command: path,
                        signal,
                    }),
            );
        } catch (error) {
            if (!(error instanceof AgentError)) {
                throw error;
            }

            log.warn(
                `Claude Code couldn't gather the context: ${error.reason}. Answer the questions instead.`,
            );

            return askQuestions(defaults);
        }

        note(describeContext(context).join('\n'), 'Context from Claude Code');

        const use = await select<
            { value: 'use' | 'edit'; label: string }[],
            'use' | 'edit'
        >({
            message: 'Use this context for AGENTS.md?',
            options: [
                { value: 'use', label: 'Use it' },
                { value: 'edit', label: 'Edit it' },
            ],
            initialValue: 'use',
            withoutTerminal: WITHOUT_TERMINAL,
        });

        return use === 'use' ? context : askQuestions(context);
    };

    const merge = async ({
        existing,
        primer,
    }: MergeInput): Promise<MergeOutcome> => {
        const path = claude();

        try {
            if (path === undefined) {
                throw new AgentError("claude isn't installed");
            }

            const merged = await withSpinner(
                'Claude Code is merging AGENTS.md',
                'Claude Code merged AGENTS.md',
                (signal) =>
                    mergeAgents(cwd, { existing, primer }, run, {
                        command: path,
                        signal,
                    }),
            );

            return { action: 'merged', ...merged };
        } catch (error) {
            if (!(error instanceof AgentError)) {
                throw error;
            }

            log.warn(`Claude Code couldn't merge AGENTS.md: ${error.reason}.`);
        }

        const instead = await select<
            { value: 'replace' | 'keep'; label: string }[],
            'replace' | 'keep'
        >({
            message: 'What should Forge do with AGENTS.md instead?',
            options: [
                { value: 'replace', label: "Replace it with Primer's version" },
                { value: 'keep', label: 'Keep it as it is' },
            ],
            initialValue: 'keep',
            withoutTerminal: WITHOUT_TERMINAL,
        });

        return { action: instead };
    };

    const chooseSkills = ({
        offered,
        suggested,
    }: PrimerSkillOffer): Promise<string[]> =>
        multiselect({
            message: 'Skills to add to .claude/skills (for Primer)',
            options: offered.map((name) => ({
                value: name,
                label: name,
                ...(suggested.includes(name) ? { hint: 'suggested' } : {}),
            })),
            initialValues: offered.filter((name) => suggested.includes(name)),
            required: false,
            withoutTerminal: WITHOUT_TERMINAL,
        });

    return { chooseAgents, answer, merge, chooseSkills };
};
