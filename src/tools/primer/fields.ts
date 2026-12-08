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
];

/** The row for `key`. */
export const fieldFor = (key: FieldKey): Field => {
    const field = FIELDS.find((row) => row.key === key);

    if (!field) {
        throw new Error(`No Primer field ${key}`);
    }

    return field;
};

/** The settings as `Label: value` lines, with lists joined by commas or `none`. */
export const describeContext = (settings: PrimerSettings): string[] =>
    FIELDS.map(({ key, kind, label }) => {
        const value = settings[key];

        if (kind === 'text' || typeof value === 'string') {
            return `${label}: ${String(value)}`;
        }

        return `${label}: ${value.length > 0 ? value.join(', ') : 'none'}`;
    });
