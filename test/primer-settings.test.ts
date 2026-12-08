import { describe, expect, test } from 'vitest';
import { ForgeError } from '../src/errors';
import { describeContext, fieldFor, FIELDS } from '../src/tools/primer/fields';
import {
    checkFields,
    checkSettings,
    itemProblem,
    normaliseText,
    settingsFromDefaults,
    STAND_IN,
    textProblem,
    type PrimerDefaults,
    type PrimerSettings,
} from '../src/tools/primer/settings';
import { demoSettings } from './helpers/primer';

const settings: PrimerSettings = demoSettings;

const unusable = (label: string, message: string): ForgeError =>
    new ForgeError(`Forge can't use that Primer ${label}: ${message}`);

describe('FIELDS', () => {
    test('lists the Primer context fields in order', () => {
        expect(FIELDS.map((field) => field.key)).toEqual([
            'name',
            'description',
            'techStack',
            'purpose',
            'layout',
            'commands',
            'writingStyle',
            'projectEssentials',
            'extraStopRules',
            'commits',
            'baselineCommands',
            'dodCommands',
            'extraDoneChecks',
            'ruleSets',
            'toolingConfig',
        ]);
    });

    test('has the Design labels, questions and singulars', () => {
        expect(
            FIELDS.map(
                ({
                    key,
                    kind,
                    label,
                    question,
                    singular,
                    commands,
                    optional,
                    source,
                    maxItems,
                    ruleSet,
                }) => ({
                    key,
                    kind,
                    label,
                    question,
                    singular,
                    commands,
                    optional,
                    source,
                    maxItems,
                    ruleSet,
                }),
            ),
        ).toEqual(
            [
                {
                    key: 'name',
                    kind: 'text',
                    label: 'Name',
                    question: 'Project name',
                },
                {
                    key: 'description',
                    kind: 'text',
                    label: 'What it is',
                    question:
                        'What is it? (for example "a Vue component library")',
                },
                {
                    key: 'techStack',
                    kind: 'list',
                    label: 'Tech stack',
                    question: 'Tech stack (comma-separated)',
                },
                {
                    key: 'purpose',
                    kind: 'text',
                    label: 'Purpose',
                    question: 'What is the codebase for? (leave empty to skip)',
                    optional: true,
                },
                {
                    key: 'layout',
                    kind: 'list',
                    label: 'Layout',
                    singular: 'a layout entry',
                },
                {
                    key: 'commands',
                    kind: 'list',
                    label: 'Commands',
                    singular: 'a command',
                },
                {
                    key: 'writingStyle',
                    kind: 'text',
                    label: 'Writing style',
                    question:
                        'Writing style for docs, comments and commits (for example "British English"; leave empty to skip)',
                    optional: true,
                },
                {
                    key: 'projectEssentials',
                    kind: 'list',
                    label: 'Project essentials',
                    singular: 'a project essential',
                },
                {
                    key: 'extraStopRules',
                    kind: 'list',
                    label: 'Extra stop rules',
                    singular: 'a stop rule',
                },
                {
                    key: 'commits',
                    kind: 'list',
                    label: 'Commit rules',
                    singular: 'a commit rule',
                },
                {
                    key: 'baselineCommands',
                    kind: 'list',
                    label: 'Baseline commands',
                    singular: 'a baseline command',
                    commands: true,
                },
                {
                    key: 'dodCommands',
                    kind: 'list',
                    label: 'Definition of Done commands',
                    singular: 'a Definition of Done command',
                    commands: true,
                },
                {
                    key: 'extraDoneChecks',
                    kind: 'list',
                    label: 'Extra Definition of Done checks',
                    singular: 'a Definition of Done check',
                },
                {
                    key: 'ruleSets',
                    kind: 'list',
                    label: 'Rule sets',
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
            ].map((row) => ({
                question: undefined,
                singular: undefined,
                commands: false,
                optional: undefined,
                source: undefined,
                maxItems: undefined,
                ruleSet: undefined,
                ...row,
            })),
        );
    });

    test('asks the agent about every field except the name and the detected ones', () => {
        expect(
            FIELDS.filter((field) => field.agent !== undefined).map(
                (field) => field.key,
            ),
        ).toEqual([
            'description',
            'techStack',
            'purpose',
            'layout',
            'commands',
            'writingStyle',
            'projectEssentials',
            'extraStopRules',
            'commits',
            'baselineCommands',
            'dodCommands',
            'extraDoneChecks',
        ]);
    });

    test('has the Design agent descriptions for the new fields', () => {
        expect(fieldFor('purpose').agent).toBe(
            "What the codebase is for, in one or two sentences, to start a Codebase section. Empty string when the codebase doesn't make it clear",
        );
        expect(fieldFor('layout').agent).toBe(
            'The main folders and files and what each holds, one per item, such as "`src/tools/`: one folder per tool". At most 10',
        );
        expect(fieldFor('commands').agent).toBe(
            'Useful commands beyond the checks below, each with what it does, such as "`pnpm play`: runs the CLI from source"',
        );
        expect(fieldFor('writingStyle').agent).toBe(
            'The writing style the docs and comments use, such as "British English". Empty string when there\'s no clear convention',
        );
        expect(fieldFor('commits').agent).toBe(
            'Commit message and branch rules the repository states, such as Conventional Commits in a commitlint config or CONTRIBUTING. Empty when none are stated',
        );
        expect(fieldFor('extraDoneChecks').agent).toBe(
            'Checks that aren\'t commands but must hold before work is done, as the docs state them, such as "The README documents every new flag." Empty when none',
        );
    });

    test('describeContext gives one line per field in order, with none for unset texts and empty lists (AC8)', () => {
        expect(
            describeContext({
                ...settings,
                purpose: 'Sets up tools in any codebase.',
                layout: ['`src/`: the code', '`test/`: the tests'],
                extraStopRules: ['Change the public API.'],
                baselineCommands: ['pnpm run typecheck', 'pnpm run test'],
                toolingConfig: ['tsconfig.json'],
            }),
        ).toEqual([
            'Name: demo-lib',
            'What it is: a tiny maths library',
            'Tech stack: TypeScript, Vitest',
            'Purpose: Sets up tools in any codebase.',
            'Layout: `src/`: the code, `test/`: the tests',
            'Commands: none',
            'Writing style: none',
            'Project essentials: none',
            'Extra stop rules: Change the public API.',
            'Commit rules: none',
            'Baseline commands: pnpm run typecheck, pnpm run test',
            'Definition of Done commands: pnpm run build',
            'Extra Definition of Done checks: none',
            'Rule sets: typescript',
            'Tooling config: tsconfig.json',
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
        expect(itemProblem(field('toolingConfig'))('`tsconfig.json`')).toBe(
            'Leave out backticks',
        );
        expect(
            itemProblem(field('projectEssentials'))('Use `as const` enums.'),
        ).toBeUndefined();
        expect(
            itemProblem(field('layout'))('`src/`: the code'),
        ).toBeUndefined();
        expect(
            itemProblem(field('commands'))('`pnpm play`: runs the CLI'),
        ).toBeUndefined();
    });

    test("rule set items must be one of Primer's ids", () => {
        expect(itemProblem(field('ruleSets'))('typescript')).toBeUndefined();
        expect(itemProblem(field('ruleSets'))('python')).toBe(
            'Use a known rule set (typescript, components, zod, go, terraform, migrations, auth, hola, changesets)',
        );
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

    test('allows 50 tooling config items but not 51 (AC6)', () => {
        const fifty = Array.from(
            { length: 50 },
            (_, i) => `tsconfig.${i}.json`,
        );

        expect(
            checkSettings({ ...settings, toolingConfig: fifty }).toolingConfig,
        ).toEqual(fifty);
        expect(() =>
            checkSettings({
                ...settings,
                toolingConfig: [...fifty, 'tsconfig.json'],
            }),
        ).toThrow(unusable('Tooling config', 'Keep it to 50 items or fewer'));
    });

    test.each([
        ['layout', 'Layout'],
        ['commands', 'Commands'],
        ['commits', 'Commit rules'],
        ['extraDoneChecks', 'Extra Definition of Done checks'],
        ['ruleSets', 'Rule sets'],
    ])('%s allows 15 items but not 16 (AC6)', (key, label) => {
        const sixteen = Array.from({ length: 16 }, () => 'typescript');

        expect(() => checkSettings({ ...settings, [key]: sixteen })).toThrow(
            unusable(label, 'Keep it to 15 items or fewer'),
        );
    });

    test('accepts and normalises the new fields (AC6)', () => {
        expect(
            checkSettings({
                ...settings,
                purpose: '  Sets up\ntools. ',
                writingStyle: 'British  English',
                layout: [' `src/`: the code ', ''],
                commands: ['`pnpm play`: runs the CLI'],
                commits: ['Use Conventional Commits.'],
                extraDoneChecks: ['The README documents every flag.'],
                ruleSets: [' typescript ', 'hola'],
                toolingConfig: ['tsconfig.json', ' '],
            }),
        ).toEqual({
            ...settings,
            purpose: 'Sets up tools.',
            writingStyle: 'British English',
            layout: ['`src/`: the code'],
            commands: ['`pnpm play`: runs the CLI'],
            commits: ['Use Conventional Commits.'],
            extraDoneChecks: ['The README documents every flag.'],
            ruleSets: ['typescript', 'hola'],
            toolingConfig: ['tsconfig.json'],
        });
    });

    test.each([
        ['missing', undefined],
        ['empty', ''],
        ['blank', ' \n\t '],
    ])('an optional text that is %s is left out (AC6)', (_name, value) => {
        const checked = checkSettings({
            ...settings,
            purpose: value,
            writingStyle: value,
        });

        expect(checked).not.toHaveProperty('purpose');
        expect(checked).not.toHaveProperty('writingStyle');
        expect(checked).toEqual(settings);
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
        [{ purpose: 42 }, 'Purpose', 'Use text'],
        [
            { writingStyle: 'x'.repeat(201) },
            'Writing style',
            'Keep it to 200 characters or fewer',
        ],
        [
            { purpose: 'a \u001b[31mpurpose' },
            'Purpose',
            'Use plain text, without control characters',
        ],
        [
            { toolingConfig: ['`tsconfig.json`'] },
            'Tooling config',
            'Leave out backticks',
        ],
        [
            { ruleSets: ['python'] },
            'Rule sets',
            'Use a known rule set (typescript, components, zod, go, terraform, migrations, auth, hola, changesets)',
        ],
        [{ layout: 'src' }, 'Layout', 'Use a list of text'],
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

    test.each([
        ['layout', 'Layout'],
        ['commands', 'Commands'],
        ['commits', 'Commit rules'],
        ['extraDoneChecks', 'Extra Definition of Done checks'],
        ['ruleSets', 'Rule sets'],
        ['toolingConfig', 'Tooling config'],
    ])('a missing %s is Required (AC6)', (key, label) => {
        const rest: Record<string, unknown> = { ...settings };

        delete rest[key];

        expect(() => checkSettings(rest)).toThrow(unusable(label, 'Required'));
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
    const defaults: PrimerDefaults = { ...demoSettings };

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
