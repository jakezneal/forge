import { describe, expect, test } from 'vitest';
import { ForgeError } from '../src/errors';
import { FIELDS, describeContext, fieldFor } from '../src/tools/primer/fields';
import {
    STAND_IN,
    checkFields,
    checkSettings,
    itemProblem,
    normaliseText,
    settingsFromDefaults,
    textProblem,
    type PrimerDefaults,
    type PrimerSettings,
} from '../src/tools/primer/settings';

const settings: PrimerSettings = {
    name: 'demo-lib',
    description: 'a tiny maths library',
    techStack: ['TypeScript', 'Vitest'],
    projectEssentials: [],
    extraStopRules: [],
    baselineCommands: ['pnpm run test'],
    dodCommands: ['pnpm run build'],
};

const unusable = (label: string, message: string): ForgeError =>
    new ForgeError(`Forge can't use that Primer ${label}: ${message}`);

describe('FIELDS', () => {
    test('lists the Primer context fields in order', () => {
        expect(FIELDS.map((field) => field.key)).toEqual([
            'name',
            'description',
            'techStack',
            'projectEssentials',
            'extraStopRules',
            'baselineCommands',
            'dodCommands',
        ]);
    });

    test('has the Design labels, questions and singulars', () => {
        expect(
            FIELDS.map(
                ({ key, kind, label, question, singular, commands }) => ({
                    key,
                    kind,
                    label,
                    question,
                    singular,
                    commands,
                }),
            ),
        ).toEqual([
            {
                key: 'name',
                kind: 'text',
                label: 'Name',
                question: 'Project name',
                singular: undefined,
                commands: false,
            },
            {
                key: 'description',
                kind: 'text',
                label: 'What it is',
                question: 'What is it? (for example "a Vue component library")',
                singular: undefined,
                commands: false,
            },
            {
                key: 'techStack',
                kind: 'list',
                label: 'Tech stack',
                question: 'Tech stack (comma-separated)',
                singular: undefined,
                commands: false,
            },
            {
                key: 'projectEssentials',
                kind: 'list',
                label: 'Project essentials',
                question: undefined,
                singular: 'a project essential',
                commands: false,
            },
            {
                key: 'extraStopRules',
                kind: 'list',
                label: 'Extra stop rules',
                question: undefined,
                singular: 'a stop rule',
                commands: false,
            },
            {
                key: 'baselineCommands',
                kind: 'list',
                label: 'Baseline commands',
                question: undefined,
                singular: 'a baseline command',
                commands: true,
            },
            {
                key: 'dodCommands',
                kind: 'list',
                label: 'Definition of Done commands',
                question: undefined,
                singular: 'a Definition of Done command',
                commands: true,
            },
        ]);
    });

    test('asks the agent about every field except the name', () => {
        expect(
            FIELDS.filter((field) => field.agent !== undefined).map(
                (field) => field.key,
            ),
        ).toEqual([
            'description',
            'techStack',
            'projectEssentials',
            'extraStopRules',
            'baselineCommands',
            'dodCommands',
        ]);
    });

    test('describeContext gives one line per field, with none for empty lists', () => {
        expect(
            describeContext({
                ...settings,
                extraStopRules: ['Change the public API.'],
                baselineCommands: ['pnpm run typecheck', 'pnpm run test'],
            }),
        ).toEqual([
            'Name: demo-lib',
            'What it is: a tiny maths library',
            'Tech stack: TypeScript, Vitest',
            'Project essentials: none',
            'Extra stop rules: Change the public API.',
            'Baseline commands: pnpm run typecheck, pnpm run test',
            'Definition of Done commands: pnpm run build',
        ]);
    });
});

describe('normaliseText (AC14)', () => {
    test('collapses whitespace runs, newlines included, and trims', () => {
        expect(normaliseText('  a\tsmall \r\n\n  library  ')).toBe(
            'a small library',
        );
    });
});

describe('textProblem (AC14)', () => {
    test('accepts plain text up to 200 characters', () => {
        expect(textProblem('a library')).toBeUndefined();
        expect(textProblem('x'.repeat(200))).toBeUndefined();
        expect(textProblem(` ${'x'.repeat(200)}\n`)).toBeUndefined();
    });

    test('Required for blank text', () => {
        expect(textProblem(undefined)).toBe('Required');
        expect(textProblem('')).toBe('Required');
        expect(textProblem(' \n\t ')).toBe('Required');
    });

    test('Keep it to 200 characters or fewer', () => {
        expect(textProblem('x'.repeat(201))).toBe(
            'Keep it to 200 characters or fewer',
        );
    });

    test('counts characters, not UTF-16 units', () => {
        expect(textProblem('\u{1F600}'.repeat(200))).toBeUndefined();
    });

    test.each([
        ['a NUL', 'a\u0000b'],
        ['an escape', '\u001b[31mred'],
        ['a DEL', 'a\u007fb'],
        ['a C1 character', 'a\u0085b'],
        ['a C1 character at the end of the range', 'a\u009fb'],
        ['a bidi override', 'a\u202Eb'],
        ['a bidi embedding', 'a\u202Ab'],
        ['a bidi isolate', 'a\u2066b'],
        ['a bidi isolate end', 'a\u2069b'],
    ])('Use plain text, without control characters: %s', (_name, value) => {
        expect(textProblem(value)).toBe(
            'Use plain text, without control characters',
        );
    });
});

describe('itemProblem (AC14)', () => {
    const field = (key: string) => {
        const found = FIELDS.find((row) => row.key === key);

        if (!found) {
            throw new Error(key);
        }

        return found;
    };

    test('Leave out backticks, only in command lists', () => {
        expect(itemProblem(field('baselineCommands'))('`pnpm test`')).toBe(
            'Leave out backticks',
        );
        expect(itemProblem(field('dodCommands'))('pnpm `build`')).toBe(
            'Leave out backticks',
        );
        expect(
            itemProblem(field('projectEssentials'))('Use `as const` enums.'),
        ).toBeUndefined();
    });

    test('applies the text rules', () => {
        expect(itemProblem(field('techStack'))('x'.repeat(201))).toBe(
            'Keep it to 200 characters or fewer',
        );
    });

    test('fieldFor finds a row by key', () => {
        expect(fieldFor('dodCommands').label).toBe(
            'Definition of Done commands',
        );
    });
});

describe('checkSettings (AC14)', () => {
    test('accepts and normalises settings', () => {
        expect(
            checkSettings({
                ...settings,
                description: ' a tiny\nmaths  library ',
                techStack: ['TypeScript', '  ', 'Vitest', ''],
            }),
        ).toEqual(settings);
    });

    test('STAND_IN passes', () => {
        expect(checkSettings({ ...STAND_IN, name: 'demo' })).toEqual({
            ...STAND_IN,
            name: 'demo',
        });
        expect(STAND_IN).toEqual({
            description: 'a project',
            techStack: ['unknown'],
            projectEssentials: [],
            extraStopRules: [],
            baselineCommands: [],
            dodCommands: [],
        });
    });

    test('allows 15 list items but not 16', () => {
        const fifteen = Array.from({ length: 15 }, (_, i) => `Rule ${i}.`);

        expect(
            checkSettings({ ...settings, extraStopRules: fifteen })
                .extraStopRules,
        ).toEqual(fifteen);
        expect(() =>
            checkSettings({
                ...settings,
                extraStopRules: [...fifteen, 'One more.'],
            }),
        ).toThrow(unusable('Extra stop rules', 'Keep it to 15 items or fewer'));
    });

    test('counts items after dropping empty ones', () => {
        const fifteen = Array.from({ length: 15 }, (_, i) => `Rule ${i}.`);

        expect(
            checkSettings({ ...settings, extraStopRules: [...fifteen, ' '] })
                .extraStopRules,
        ).toHaveLength(15);
    });

    test.each([
        [{ description: ' ' }, 'What it is', 'Required'],
        [
            { name: 'x'.repeat(201) },
            'Name',
            'Keep it to 200 characters or fewer',
        ],
        [
            { description: 'a \u202Eproject' },
            'What it is',
            'Use plain text, without control characters',
        ],
        [{ techStack: [] }, 'Tech stack', 'Add at least one item'],
        [{ techStack: [' ', ''] }, 'Tech stack', 'Add at least one item'],
        [
            { baselineCommands: ['`pnpm test`'] },
            'Baseline commands',
            'Leave out backticks',
        ],
        [
            { projectEssentials: ['a\u0085b'] },
            'Project essentials',
            'Use plain text, without control characters',
        ],
        [{ description: 42 }, 'What it is', 'Use text'],
        [{ techStack: 'TypeScript' }, 'Tech stack', 'Use a list of text'],
        [{ techStack: ['TypeScript', 3] }, 'Tech stack', 'Use a list of text'],
    ])('%o: %s: %s', (change, label, message) => {
        expect(() => checkSettings({ ...settings, ...change })).toThrow(
            unusable(label, message),
        );
    });

    test('a missing field is Required', () => {
        const { dodCommands: _, ...rest } = settings;

        expect(() => checkSettings(rest)).toThrow(
            unusable('Definition of Done commands', 'Required'),
        );
    });

    test('rejects a field it does not know', () => {
        expect(() => checkSettings({ ...settings, skills: ['tdd'] })).toThrow(
            new ForgeError(
                "Forge can't use those Primer settings: they have a field Forge doesn't know",
            ),
        );
    });

    test('rejects something that is not an object', () => {
        expect(() => checkSettings(undefined)).toThrow(
            new ForgeError(
                "Forge can't use those Primer settings: they aren't an object",
            ),
        );
        expect(() => checkSettings([settings])).toThrow(ForgeError);
    });

    test('checkFields checks only the given keys', () => {
        expect(
            checkFields({ description: 'a library', techStack: ['Go'] }, [
                'description',
                'techStack',
            ]),
        ).toEqual({ description: 'a library', techStack: ['Go'] });
    });
});

describe('settingsFromDefaults (AC5)', () => {
    const defaults: PrimerDefaults = {
        name: 'demo-lib',
        description: 'a tiny maths library',
        techStack: ['TypeScript', 'Vitest'],
        projectEssentials: [],
        extraStopRules: [],
        baselineCommands: ['pnpm run test'],
        dodCommands: ['pnpm run build'],
    };

    const NO_DESCRIPTION =
        "Forge couldn't detect what this project is for AGENTS.md (package.json has no usable description). Run forge add primer without --yes to describe it.";
    const NO_STACK =
        "Forge couldn't detect this project's tech stack for AGENTS.md. Run forge add primer without --yes to describe it.";

    test('uses the detected settings', () => {
        expect(settingsFromDefaults(defaults)).toEqual(settings);
    });

    test('stops without a usable description', () => {
        const { description: _, ...rest } = defaults;

        expect(() => settingsFromDefaults(rest)).toThrow(
            new ForgeError(NO_DESCRIPTION),
        );
        expect(() =>
            settingsFromDefaults({ ...defaults, description: ' ' }),
        ).toThrow(new ForgeError(NO_DESCRIPTION));
    });

    test('stops without a tech stack', () => {
        expect(() =>
            settingsFromDefaults({ ...defaults, techStack: [] }),
        ).toThrow(new ForgeError(NO_STACK));
    });

    test('the description stop comes first', () => {
        const { description: _, ...rest } = defaults;

        expect(() => settingsFromDefaults({ ...rest, techStack: [] })).toThrow(
            new ForgeError(NO_DESCRIPTION),
        );
    });
});
