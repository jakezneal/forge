import { symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
    IMPORT_SORTERS,
    mentionedPlugins,
    offerPlugins,
    PACKAGEJSON,
    pickPlugins,
    SORT_IMPORTS,
    type PrettierPluginOffer,
} from '../src/tools/prettier/plugins';
import { cleanupProjects, createProject } from './helpers/project';

afterEach(cleanupProjects);

const organizeImports = 'prettier-plugin-organize-imports';

const both: PrettierPluginOffer[] = [
    { name: PACKAGEJSON, installed: false },
    { name: SORT_IMPORTS, installed: false },
];

describe('the plugin names', () => {
    test('are the two offered plugins and the four import sorters', () => {
        expect(PACKAGEJSON).toBe('prettier-plugin-packagejson');
        expect(SORT_IMPORTS).toBe('@ianvs/prettier-plugin-sort-imports');
        expect(IMPORT_SORTERS).toEqual([
            organizeImports,
            '@trivago/prettier-plugin-sort-imports',
            'prettier-plugin-sort-imports',
            SORT_IMPORTS,
        ]);
    });
});

describe('offerPlugins (AC2, AC6, AC7)', () => {
    test.each([
        ['without TypeScript', {}],
        ['with TypeScript 5', { typescript: '^5' }],
        ['with TypeScript 7', { typescript: '^7.0.2' }],
    ])('offers both plugins %s', (_label, dependencies) => {
        expect(offerPlugins({ dependencies, present: [] })).toEqual(both);
    });

    test.each(IMPORT_SORTERS)(
        "doesn't offer sort-imports when %s is present",
        (sorter) => {
            expect(
                offerPlugins({ dependencies: {}, present: [sorter] }),
            ).toEqual([{ name: PACKAGEJSON, installed: false }]);
        },
    );

    test("doesn't offer packagejson when it is present", () => {
        expect(
            offerPlugins({
                dependencies: {},
                present: ['prettier-plugin-tailwindcss', PACKAGEJSON],
            }),
        ).toEqual([{ name: SORT_IMPORTS, installed: false }]);
    });

    test('offers nothing when both kinds are present', () => {
        expect(
            offerPlugins({
                dependencies: {},
                present: [PACKAGEJSON, organizeImports],
            }),
        ).toEqual([]);
    });

    test('marks declared plugins as installed', () => {
        expect(
            offerPlugins({
                dependencies: { [PACKAGEJSON]: '^3.0.0', [SORT_IMPORTS]: '^4' },
                present: [],
            }),
        ).toEqual([
            { name: PACKAGEJSON, installed: true },
            { name: SORT_IMPORTS, installed: true },
        ]);
    });

    test("doesn't count a declared import sorter that isn't configured", () => {
        expect(
            offerPlugins({
                dependencies: { [organizeImports]: '^4.0.0' },
                present: [],
            }),
        ).toEqual(both);
    });
});

describe('mentionedPlugins (AC9)', () => {
    test('finds a plugin named in a hand-written config', () => {
        const cwd = createProject({
            files: {
                'prettier.config.js': `export default { plugins: ['${organizeImports}'] };\n`,
            },
        });

        expect(mentionedPlugins(cwd, ['prettier.config.js'], {})).toEqual([
            organizeImports,
        ]);
    });

    test('finds plugins in every source', () => {
        const cwd = createProject({
            files: {
                '.prettierrc.yaml': `plugins:\n  - ${PACKAGEJSON}\n`,
                '.prettierrc.toml': `plugins = ["@trivago/prettier-plugin-sort-imports"]\n`,
            },
        });

        expect(
            mentionedPlugins(cwd, ['.prettierrc.yaml', '.prettierrc.toml'], {}),
        ).toEqual([
            PACKAGEJSON,
            '@trivago/prettier-plugin-sort-imports',
            // A substring of the scoped name, and a sorter either way.
            'prettier-plugin-sort-imports',
        ]);
    });

    test('reads the prettier value in package.json when it is a source', () => {
        const cwd = createProject();

        expect(
            mentionedPlugins(cwd, ['package.json'], {
                prettier: `@vendor/prettier-config-with-${PACKAGEJSON}`,
            }),
        ).toEqual([PACKAGEJSON]);
        expect(
            mentionedPlugins(cwd, ['package.json'], {
                prettier: { plugins: [organizeImports] },
            }),
        ).toEqual([organizeImports]);
    });

    test("ignores the prettier value in package.json when it isn't a source", () => {
        const cwd = createProject({
            files: { 'prettier.config.js': 'export default {};\n' },
        });

        expect(
            mentionedPlugins(cwd, ['prettier.config.js'], {
                prettier: { plugins: [organizeImports] },
            }),
        ).toEqual([]);
    });

    test("doesn't read a symlinked config", () => {
        const cwd = createProject({
            files: {
                'real.js': `export default { plugins: ['${PACKAGEJSON}'] };\n`,
            },
        });

        symlinkSync(join(cwd, 'real.js'), join(cwd, 'prettier.config.js'));

        expect(mentionedPlugins(cwd, ['prettier.config.js'], {})).toEqual([]);
    });

    test('finds nothing in a config without plugins', () => {
        const cwd = createProject({
            files: {
                'prettier.config.js': 'export default { semi: false };\n',
            },
        });

        expect(mentionedPlugins(cwd, ['prettier.config.js'], {})).toEqual([]);
    });
});

describe('pickPlugins (AC11)', () => {
    test('keeps offer order and drops unknown names and duplicates', () => {
        expect(
            pickPlugins(both, [
                'prettier-plugin-x',
                SORT_IMPORTS,
                PACKAGEJSON,
                SORT_IMPORTS,
            ]),
        ).toEqual([PACKAGEJSON, SORT_IMPORTS]);
    });

    test("drops names that weren't offered", () => {
        expect(
            pickPlugins(
                [{ name: SORT_IMPORTS, installed: false }],
                [PACKAGEJSON, SORT_IMPORTS],
            ),
        ).toEqual([SORT_IMPORTS]);
    });

    test('accepts an empty answer', () => {
        expect(pickPlugins(both, [])).toEqual([]);
    });
});
