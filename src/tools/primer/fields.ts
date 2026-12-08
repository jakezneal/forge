import type { PrimerSettings } from './settings';

export type FieldKey = keyof PrimerSettings;

/**
 * One field of Primer's context. Every prompt, check, agent schema and
 * summary is built from these rows, so a new Primer field is one new row.
 */
export interface Field {
    key: FieldKey;
    kind: 'text' | 'list';
    /** How the field is shown in summaries and errors. */
    label: string;
    /** The question for fields asked as one text answer. */
    question?: string;
    /** For lists asked one item at a time: "Add <singular> (leave empty to finish)". */
    singular?: string;
    /** Items are shell commands, which Primer wraps in backticks. */
    commands: boolean;
    /** The list needs at least one item. */
    atLeastOne?: boolean;
    /** A text that may be left empty, which leaves it out of the settings. */
    optional?: boolean;
    /** Comes from Forge's detection: never asked, and Claude Code doesn't fill it in. */
    source?: 'detected';
    /** The most items the list may have. Defaults to `MAX_ITEMS` (15). */
    maxItems?: number;
    /** Each item must be one of Primer's rule set ids. */
    ruleSet?: boolean;
    /** What Claude Code is asked for. Undefined for fields it doesn't fill in. */
    agent?: string;
}

export const FIELDS: readonly Field[] = [
    {
        key: 'name',
        kind: 'text',
        label: 'Name',
        question: 'Project name',
        commands: false,
    },
    {
        key: 'description',
        kind: 'text',
        label: 'What it is',
        question: 'What is it? (for example "a Vue component library")',
        commands: false,
        agent: 'What the project is, as a short phrase starting with "a" or "an" that completes "<name> is …", such as "a Vue component library"',
    },
    {
        key: 'techStack',
        kind: 'list',
        label: 'Tech stack',
        question: 'Tech stack (comma-separated)',
        commands: false,
        atLeastOne: true,
        agent: 'The main languages, frameworks and tools, as short names such as "TypeScript"',
    },
    {
        key: 'purpose',
        kind: 'text',
        label: 'Purpose',
        question: 'What is the codebase for? (leave empty to skip)',
        commands: false,
        optional: true,
        agent: "What the codebase is for, in one or two sentences, to start a Codebase section. Empty string when the codebase doesn't make it clear",
    },
    {
        key: 'layout',
        kind: 'list',
        label: 'Layout',
        singular: 'a layout entry',
        commands: false,
        agent: 'The main folders and files and what each holds, one per item, such as "`src/tools/`: one folder per tool". At most 10',
    },
    {
        key: 'commands',
        kind: 'list',
        label: 'Commands',
        singular: 'a command',
        commands: false,
        agent: 'Useful commands beyond the checks below, each with what it does, such as "`pnpm play`: runs the CLI from source"',
    },
    {
        key: 'writingStyle',
        kind: 'text',
        label: 'Writing style',
        question:
            'Writing style for docs, comments and commits (for example "British English"; leave empty to skip)',
        commands: false,
        optional: true,
        agent: 'The writing style the docs and comments use, such as "British English". Empty string when there\'s no clear convention',
    },
    {
        key: 'projectEssentials',
        kind: 'list',
        label: 'Project essentials',
        singular: 'a project essential',
        commands: false,
        agent: 'Rules specific to this codebase that every change must follow, as the code or docs show them. Not generic advice. At most 8',
    },
    {
        key: 'extraStopRules',
        kind: 'list',
        label: 'Extra stop rules',
        singular: 'a stop rule',
        commands: false,
        agent: 'Actions an agent must ask about first in this project, each completing "Stop and ask before you …", such as "Change the database schema."',
    },
    {
        key: 'commits',
        kind: 'list',
        label: 'Commit rules',
        singular: 'a commit rule',
        commands: false,
        agent: 'Commit message and branch rules the repository states, such as Conventional Commits in a commitlint config or CONTRIBUTING. Empty when none are stated',
    },
    {
        key: 'baselineCommands',
        kind: 'list',
        label: 'Baseline commands',
        singular: 'a baseline command',
        commands: true,
        agent: 'Commands that type-check, lint and test the project, run from the root',
    },
    {
        key: 'dodCommands',
        kind: 'list',
        label: 'Definition of Done commands',
        singular: 'a Definition of Done command',
        commands: true,
        agent: 'Commands that must exit 0 before work is done, such as the build',
    },
    {
        key: 'extraDoneChecks',
        kind: 'list',
        label: 'Extra Definition of Done checks',
        singular: 'a Definition of Done check',
        commands: false,
        agent: 'Checks that aren\'t commands but must hold before work is done, as the docs state them, such as "The README documents every new flag." Empty when none',
    },
    {
        key: 'ruleSets',
        kind: 'list',
        label: 'Rule sets',
        commands: false,
        source: 'detected',
        ruleSet: true,
    },
    {
        key: 'toolingConfig',
        kind: 'list',
        label: 'Tooling config',
        commands: true,
        source: 'detected',
        maxItems: 50,
    },
];

/** The row for `key`. */
export const fieldFor = (key: FieldKey): Field => {
    const field = FIELDS.find((row) => row.key === key);

    if (!field) {
        throw new Error(`No Primer field ${key}`);
    }

    return field;
};

/**
 * The settings as `Label: value` lines, with lists joined by commas, and
 * `none` for an unset text or an empty list.
 */
export const describeContext = (settings: PrimerSettings): string[] =>
    FIELDS.map(({ key, label }) => {
        const value = settings[key];

        if (typeof value === 'string') {
            return `${label}: ${value}`;
        }

        return `${label}: ${value !== undefined && value.length > 0 ? value.join(', ') : 'none'}`;
    });
