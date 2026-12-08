import { describe, expect, test } from 'vitest';
import { ForgeError } from '../src/errors';
import {
    checkSettings,
    normaliseDefaultPath,
    normalisePrefix,
    pathProblem,
    prefixProblem,
    settingsFromDefaults,
    type HolaSettings,
} from '../src/tools/hola/settings';

const inside = 'Use a path inside the project, like src/components';
const plain = 'Use plain characters, without quotes, backticks or backslashes';
const tooLong = 'Keep the path to 60 characters or fewer';
const prefixMessage =
    'Start with a capital letter and use only letters and numbers, up to 20 characters, like App';

const sixty = `src/${'a'.repeat(56)}`;
const sixtyOne = `src/${'a'.repeat(57)}`;

describe('default path (AC13)', () => {
    test.each([
        ['src/components', 'src/components'],
        ['  src/components  ', 'src/components'],
        ['./src/components/', 'src/components'],
        ['src//./components', 'src/components'],
        ['~x/#a$b', '~x/#a$b'],
        [
            'src/[id]/~x/#a$b&c,d=e!f%g (h) +i@j',
            'src/[id]/~x/#a$b&c,d=e!f%g (h) +i@j',
        ],
        [sixty, sixty],
        [`./${sixty}/`, sixty],
    ])('accepts %j as %j', (value, expected) => {
        expect(pathProblem(value)).toBeUndefined();
        expect(normaliseDefaultPath(value)).toBe(expected);
    });

    test.each([undefined, '', '   ', '.', './', ' ./. '])(
        'treats %j as blank',
        (value) => {
            expect(pathProblem(value)).toBeUndefined();
            expect(normaliseDefaultPath(value)).toBeUndefined();
        },
    );

    test.each([
        ['/abs', inside],
        [' /abs', inside],
        ['/', inside],
        ['C:', inside],
        ['C:/x', inside],
        ['c:x', inside],
        ['a/../b', inside],
        ['..', inside],
        ['../x', inside],
        ['src\\x', plain],
        ["it's", plain],
        ['say "hi"', plain],
        ['a`b', plain],
        ['ünï', plain],
        ['a\tb', plain],
        ['a\u007fb', plain],
        [sixtyOne, tooLong],
    ])('rejects %j', (value, message) => {
        expect(pathProblem(value)).toBe(message);
    });

    test('allows dots inside segment names', () => {
        expect(pathProblem('a/..b/c..')).toBeUndefined();
        expect(normaliseDefaultPath('a/..b/c..')).toBe('a/..b/c..');
    });

    test.each([
        ['./ /x', 'x'],
        ['./ x', 'x'],
        ['x /.', 'x'],
        [' src / components ', 'src/components'],
        ['src/ my parts /x', 'src/my parts/x'],
    ])('trims each segment of %j, giving %j', (value, expected) => {
        expect(pathProblem(value)).toBeUndefined();
        expect(normaliseDefaultPath(value)).toBe(expected);
        expect(pathProblem(expected)).toBeUndefined();
        expect(normaliseDefaultPath(expected)).toBe(expected);
    });

    test.each([
        ['./ ../x', inside],
        ['x/ .. /y', inside],
        ['./ C:/x', inside],
        ['./C:/x', inside],
    ])('rejects %j once cleaned', (value, message) => {
        expect(pathProblem(value)).toBe(message);
    });
});

describe('prefix (AC13)', () => {
    test.each([
        ['App', 'App'],
        [' App ', 'App'],
        ['A1', 'A1'],
        ['A', 'A'],
        [`A${'b'.repeat(19)}`, `A${'b'.repeat(19)}`],
    ])('accepts %j', (value, expected) => {
        expect(prefixProblem(value)).toBeUndefined();
        expect(normalisePrefix(value)).toBe(expected);
    });

    test.each([undefined, '', '   '])('treats %j as blank', (value) => {
        expect(prefixProblem(value)).toBeUndefined();
        expect(normalisePrefix(value)).toBeUndefined();
    });

    test.each(['app', '1A', 'Ab-c', 'A b', "A'", `A${'b'.repeat(20)}`, 'Äpp'])(
        'rejects %j',
        (value) => {
            expect(prefixProblem(value)).toBe(prefixMessage);
        },
    );
});

describe('checkSettings (AC13)', () => {
    const base: HolaSettings = {
        framework: 'vue',
        storybook: false,
        tests: false,
    };

    test('returns cleaned settings', () => {
        expect(
            checkSettings({
                ...base,
                defaultPath: ' ./src/components/ ',
                prefix: ' App ',
            }),
        ).toEqual({ ...base, defaultPath: 'src/components', prefix: 'App' });
    });

    test('leaves out blank values', () => {
        const checked = checkSettings({
            ...base,
            defaultPath: ' . ',
            prefix: '',
        });

        expect(checked).toEqual(base);
        expect(Object.keys(checked)).toEqual([
            'framework',
            'storybook',
            'tests',
        ]);
    });

    test.each([
        [
            { framework: 'svelte' },
            "Forge can't use that Hola framework: Use react or vue",
        ],
        [
            { framework: undefined },
            "Forge can't use that Hola framework: Use react or vue",
        ],
        [
            { storybook: 'yes' },
            "Forge can't use that Hola storybook setting: Use true or false",
        ],
        [
            { tests: 1 },
            "Forge can't use that Hola tests setting: Use true or false",
        ],
        [
            { defaultPath: '../x' },
            `Forge can't use that Hola default path: ${inside}`,
        ],
        [
            { defaultPath: "x'; process.exit(); '" },
            `Forge can't use that Hola default path: ${plain}`,
        ],
        [
            { defaultPath: 42 },
            `Forge can't use that Hola default path: ${inside}`,
        ],
        [
            { prefix: 'app' },
            `Forge can't use that Hola prefix: ${prefixMessage}`,
        ],
        [
            { prefix: true },
            `Forge can't use that Hola prefix: ${prefixMessage}`,
        ],
    ])('rejects %j', (change, message) => {
        expect(() =>
            checkSettings({ ...base, ...change } as unknown as HolaSettings),
        ).toThrow(new ForgeError(message));
    });

    test.each(['./ /x', './ x', 'x /.', ' ./src//./components/ '])(
        'gives the same result when checked again (%j)',
        (defaultPath) => {
            const checked = checkSettings({ ...base, defaultPath });

            expect(checkSettings(checked)).toEqual(checked);
        },
    );

    test.each(['./ ../x', './ C:/x'])(
        'rejects %j on the first check',
        (defaultPath) => {
            expect(() => checkSettings({ ...base, defaultPath })).toThrow(
                new ForgeError(
                    `Forge can't use that Hola default path: ${inside}`,
                ),
            );
        },
    );

    test('rejects settings that are not an object', () => {
        expect(() =>
            checkSettings(undefined as unknown as HolaSettings),
        ).toThrow(ForgeError);
    });
});

describe('settingsFromDefaults (AC6)', () => {
    test('uses the detected settings', () => {
        expect(
            settingsFromDefaults({
                framework: 'react',
                detected: { react: true, vue: false },
                storybook: true,
                tests: true,
            }),
        ).toEqual({ framework: 'react', storybook: true, tests: true });
    });

    test.each([
        { react: false, vue: false },
        { react: true, vue: true },
    ])('stops when no single framework is detected (%j)', (detected) => {
        expect(() =>
            settingsFromDefaults({ detected, storybook: false, tests: false }),
        ).toThrow(
            new ForgeError(
                "Forge couldn't tell whether this is a React or Vue project. Run forge add hola without --yes to choose.",
            ),
        );
    });
});
