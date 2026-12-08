import { RuleSet, type RuleSetType } from '@jakezneal/primer';
import { ForgeError } from '../../errors';
import { FIELDS, type Field, type FieldKey } from './fields';

/** The context Forge passes to Primer, apart from `skills`, which Forge chooses separately. */
export interface PrimerSettings {
    name: string;
    /** Completes "<name> is …", such as "a Vue component library". */
    description: string;
    techStack: string[];
    /** What the codebase is for. Left out when there's nothing to say. */
    purpose?: string;
    layout: string[];
    commands: string[];
    /** Such as "British English". Left out when there's no clear convention. */
    writingStyle?: string;
    projectEssentials: string[];
    extraStopRules: string[];
    commits: string[];
    baselineCommands: string[];
    dodCommands: string[];
    extraDoneChecks: string[];
    /** Primer's rule sets for the project, from detection. */
    ruleSets: RuleSetType[];
    /** The project's tooling config files, from detection. */
    toolingConfig: string[];
}

/** What Forge detected: the settings, without a description when none is usable. */
export interface PrimerDefaults extends Omit<PrimerSettings, 'description'> {
    description?: string;
}

/**
 * Stand-in context for rendering `CLAUDE.md` when `AGENTS.md` is kept or left
 * alone. Its `AGENTS.md` is never written to the project.
 */
export const STAND_IN: Omit<PrimerSettings, 'name'> = {
    description: 'a project',
    techStack: ['unknown'],
    layout: [],
    commands: [],
    projectEssentials: [],
    extraStopRules: [],
    commits: [],
    baselineCommands: [],
    dodCommands: [],
    extraDoneChecks: [],
    ruleSets: [],
    toolingConfig: [],
};

const REQUIRED = 'Required';
const TOO_LONG = 'Keep it to 200 characters or fewer';
const NOT_PLAIN = 'Use plain text, without control characters';
const BACKTICK = 'Leave out backticks';
const TOO_FEW = 'Add at least one item';
const NOT_TEXT = 'Use text';
const NOT_LIST = 'Use a list of text';

const RULE_SETS: readonly string[] = Object.values(RuleSet);
const UNKNOWN_RULE_SET = `Use a known rule set (${RULE_SETS.join(', ')})`;

export const MAX_LENGTH = 200;
export const MAX_ITEMS = 15;

/** The most items the field's list may have. */
export const maxItemsOf = (field: Field): number => field.maxItems ?? MAX_ITEMS;

/** C0 and C1 controls, and the bidi embeddings, overrides and isolates. */
// oxlint-disable-next-line no-control-regex -- matching control characters is the point
export const CONTROL = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/;

const KEYS = FIELDS.map((field) => field.key);

/** A field that can't be used, with the message to show for it. */
export class FieldProblem extends Error {
    override name = 'FieldProblem';
    readonly label: string;
    readonly problem: string;

    constructor(field: Field, problem: string) {
        super(`${field.label}: ${problem}`);
        this.label = field.label;
        this.problem = problem;
    }
}

/** The text with every whitespace run collapsed to one space, and trimmed. */
export const normaliseText = (value: string): string =>
    value.replace(/\s+/g, ' ').trim();

/** Why the text can't be used once normalised, or undefined when it can. */
export const textProblem = (value: string | undefined): string | undefined => {
    const text = normaliseText(value ?? '');

    if (text === '') {
        return REQUIRED;
    }

    if (CONTROL.test(text)) {
        return NOT_PLAIN;
    }

    return [...text].length > MAX_LENGTH ? TOO_LONG : undefined;
};

/** Why one list item can't be used, or undefined when it can. */
export const itemProblem =
    (field: Field) =>
    (value: string | undefined): string | undefined =>
        textProblem(value) ??
        (field.commands && (value ?? '').includes('`')
            ? BACKTICK
            : undefined) ??
        (field.ruleSet && !RULE_SETS.includes(normaliseText(value ?? ''))
            ? UNKNOWN_RULE_SET
            : undefined);

/** Why a list, once empty items are dropped, can't be used. */
export const listProblem = (
    field: Field,
    items: readonly string[],
): string | undefined => {
    if (field.atLeastOne && items.length === 0) {
        return TOO_FEW;
    }

    if (items.length > maxItemsOf(field)) {
        return `Keep it to ${maxItemsOf(field)} items or fewer`;
    }

    const check = itemProblem(field);

    return items.map(check).find((problem) => problem !== undefined);
};

/** The list's items normalised, without empty ones. */
export const normaliseList = (items: readonly string[]): string[] =>
    items.map(normaliseText).filter((item) => item !== '');

/** The field's value checked and normalised, or undefined for an optional text left empty. */
const checkField = (
    field: Field,
    raw: unknown,
): string | string[] | undefined => {
    if (raw === undefined) {
        if (field.optional) {
            return undefined;
        }

        throw new FieldProblem(field, REQUIRED);
    }

    if (field.kind === 'text') {
        if (typeof raw !== 'string') {
            throw new FieldProblem(field, NOT_TEXT);
        }

        if (field.optional && normaliseText(raw) === '') {
            return undefined;
        }

        const problem = textProblem(raw);

        if (problem !== undefined) {
            throw new FieldProblem(field, problem);
        }

        return normaliseText(raw);
    }

    if (
        !Array.isArray(raw) ||
        raw.some((item: unknown) => typeof item !== 'string')
    ) {
        throw new FieldProblem(field, NOT_LIST);
    }

    const items = normaliseList(raw as string[]);
    const problem = listProblem(field, items);

    if (problem !== undefined) {
        throw new FieldProblem(field, problem);
    }

    return items;
};

/**
 * Checks and normalises the given fields of `value`, each of which must be
 * present unless it's optional. An optional text that's missing or blank is
 * left out. Throws `FieldProblem` for the first field that can't be used.
 */
export const checkFields = <K extends FieldKey>(
    value: Record<string, unknown>,
    keys: readonly K[],
): Pick<PrimerSettings, K> =>
    Object.fromEntries(
        FIELDS.filter((field) => keys.includes(field.key as K)).flatMap(
            (field) => {
                const checked = checkField(field, value[field.key]);

                return checked === undefined ? [] : [[field.key, checked]];
            },
        ),
    ) as Pick<PrimerSettings, K>;

export const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/** True when `value` has a key that isn't in `keys`. */
export const hasOtherKeys = (
    value: Record<string, unknown>,
    keys: readonly string[],
): boolean => Object.keys(value).some((key) => !keys.includes(key));

const unusableSettings = (problem: string): ForgeError =>
    new ForgeError(`Forge can't use those Primer settings: ${problem}`);

/**
 * Checks settings from any source and returns them normalised (whitespace
 * collapsed, empty list items dropped). Throws `ForgeError` when they can't
 * be used.
 */
export const checkSettings = (value: unknown): PrimerSettings => {
    if (!isRecord(value)) {
        throw unusableSettings("they aren't an object");
    }

    if (hasOtherKeys(value, KEYS)) {
        throw unusableSettings("they have a field Forge doesn't know");
    }

    try {
        return checkFields(value, KEYS);
    } catch (error) {
        if (error instanceof FieldProblem) {
            throw new ForgeError(
                `Forge can't use that Primer ${error.label}: ${error.problem}`,
            );
        }

        throw error;
    }
};

const NO_DESCRIPTION =
    "Forge couldn't detect what this project is for AGENTS.md (package.json has no usable description). Run forge add primer without --yes to describe it.";
const NO_STACK =
    "Forge couldn't detect this project's tech stack for AGENTS.md. Run forge add primer without --yes to describe it.";

/** The detected settings, for `--yes`. Stops without a description or a tech stack. */
export const settingsFromDefaults = (
    defaults: PrimerDefaults,
): PrimerSettings => {
    const { description } = defaults;

    if (typeof description !== 'string' || textProblem(description)) {
        throw new ForgeError(NO_DESCRIPTION);
    }

    if (
        !Array.isArray(defaults.techStack) ||
        normaliseList(defaults.techStack).length === 0
    ) {
        throw new ForgeError(NO_STACK);
    }

    return checkSettings({ ...defaults, description });
};
