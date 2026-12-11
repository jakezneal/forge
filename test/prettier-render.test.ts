import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharedConfig from '@jakezneal/prettier-config';
import { format } from 'prettier';
import { describe, expect, test } from 'vitest';
import { LOCKFILES } from '../src/tools/prettier/ignore';
import { PACKAGEJSON, SORT_IMPORTS } from '../src/tools/prettier/plugins';
import {
    appendIgnore,
    manualSnippet,
    renderConfig,
    renderIgnore,
} from '../src/tools/prettier/render';

const allMissing = [...LOCKFILES];
const packagejson = 'prettier-plugin-packagejson';
const sortImports = '@ianvs/prettier-plugin-sort-imports';
const block =
    '# Lockfiles\npackage-lock.json\npnpm-lock.yaml\nyarn.lock\nbun.lock\nbun.lockb';

const formatted = (text: string): Promise<string> =>
    format(text, { ...sharedConfig, parser: 'babel' });

describe('renderConfig', () => {
    test('creates the config without the plugin', () => {
        expect(renderConfig({ plugins: [], overrides: {} })).toBe(
            `import sharedConfig from '@jakezneal/prettier-config';

/**
 * @see https://prettier.io/docs/configuration
 * @type {import('prettier').Config}
 */
const config = {
    ...sharedConfig,
};

export default config;
`,
        );
    });

    test('creates the config with both plugins (AC13)', () => {
        expect(
            renderConfig({
                plugins: [packagejson, sortImports],
                overrides: {},
            }),
        ).toBe(
            `import sharedConfig from '@jakezneal/prettier-config';

/**
 * @see https://prettier.io/docs/configuration
 * @type {import('prettier').Config}
 */
const config = {
    ...sharedConfig,
    plugins: [
        'prettier-plugin-packagejson',
        '@ianvs/prettier-plugin-sort-imports',
    ],
};

export default config;
`,
        );
    });

    test.each([
        [packagejson, `    plugins: ['prettier-plugin-packagejson'],\n`],
        [
            sortImports,
            `    plugins: ['@ianvs/prettier-plugin-sort-imports'],\n`,
        ],
    ])('creates the config with %s alone (AC13)', (plugin, line) => {
        expect(renderConfig({ plugins: [plugin], overrides: {} })).toBe(
            `import sharedConfig from '@jakezneal/prettier-config';

/**
 * @see https://prettier.io/docs/configuration
 * @type {import('prettier').Config}
 */
const config = {
    ...sharedConfig,
${line}};

export default config;
`,
        );
    });

    test('keeps migrated options as overrides, with plugins last', () => {
        expect(
            renderConfig({
                plugins: [
                    'prettier-plugin-organize-imports',
                    'prettier-plugin-tailwindcss',
                ],
                overrides: { semi: false, printWidth: 100 },
                source: '.prettierrc.json',
            }),
        ).toBe(
            `import sharedConfig from '@jakezneal/prettier-config';

/**
 * @see https://prettier.io/docs/configuration
 * @type {import('prettier').Config}
 */
const config = {
    ...sharedConfig,
    // Kept from .prettierrc.json
    semi: false,
    printWidth: 100,
    plugins: [
        'prettier-plugin-organize-imports',
        'prettier-plugin-tailwindcss',
    ],
};

export default config;
`,
        );
    });

    test('quotes keys that are not identifiers', () => {
        const text = renderConfig({
            plugins: [],
            overrides: { 'quote-props': 'as-needed', __proto__x: 1 },
            source: '.prettierrc',
        });

        expect(text).toContain(`    'quote-props': "as-needed",\n`);
        expect(text).toContain('    __proto__x: 1,\n');
    });

    test('keeps a __proto__ key as a property', async () => {
        const options = JSON.parse('{"__proto__": {"semi": false}}') as Record<
            string,
            unknown
        >;
        const text = renderConfig({
            plugins: [],
            overrides: options,
            source: '.prettierrc',
        });

        expect(text).toContain(`    ['__proto__']: {\n`);
        await expect(formatted(text)).resolves.toContain('__proto__');
    });

    test('escapes plugin names safely', () => {
        expect(
            renderConfig({ plugins: ["it's\\odd\n"], overrides: {} }),
        ).toContain(`    plugins: ['it\\'s\\\\odd\\n'],\n`);
    });

    test('renders nested overrides that Prettier can parse', async () => {
        const text = renderConfig({
            plugins: [],
            overrides: {
                overrides: [
                    { files: '*.md', options: { proseWrap: 'always' } },
                ],
            },
            source: 'package.json',
        });

        expect(text).toContain(`    overrides: [
        {
            "files": "*.md",
            "options": {
                "proseWrap": "always"
            }
        }
    ],
`);
        await expect(formatted(text)).resolves.toContain('proseWrap');
    });

    test.each([
        ['without plugins', []],
        ['with organize-imports', ['prettier-plugin-organize-imports']],
        ['with packagejson only', [packagejson]],
        ['with sort-imports only', [sortImports]],
        ['with both plugins', [packagejson, sortImports]],
        [
            'with all three plugins (AC10)',
            [packagejson, sortImports, 'prettier-plugin-tailwindcss'],
        ],
    ])(
        'is stable under Prettier with the shared config, %s',
        async (_label, plugins) => {
            const text = renderConfig({ plugins, overrides: {} });

            expect(await formatted(text)).toBe(text);
        },
    );

    test("Forge's own prettier.config.mjs is what Forge writes", () => {
        const own = readFileSync(
            fileURLToPath(new URL('../prettier.config.mjs', import.meta.url)),
            'utf8',
        );

        expect(own).toBe(
            renderConfig({
                plugins: [PACKAGEJSON, SORT_IMPORTS],
                overrides: {},
            }),
        );
    });
});

describe('renderIgnore', () => {
    test('lists the lockfiles', () => {
        expect(renderIgnore()).toBe(`${block}\n`);
    });
});

describe('appendIgnore', () => {
    test.each([
        ['dist with LF', 'dist\n', allMissing, `dist\n\n${block}\n`],
        ['dist with no final newline', 'dist', allMissing, `dist\n\n${block}`],
        [
            'dist with CRLF',
            'dist\r\n',
            allMissing,
            `dist\r\n\r\n${block.replace(/\n/g, '\r\n')}\r\n`,
        ],
        ['an empty file', '', allMissing, `${block}\n`],
        [
            'dist ending in a blank line',
            'dist\n\n',
            allMissing,
            `dist\n\n${block}\n`,
        ],
        [
            'dist with CRLF ending in a blank line',
            'dist\r\n\r\n',
            allMissing,
            `dist\r\n\r\n${block.replace(/\n/g, '\r\n')}\r\n`,
        ],
        ['a file with only a newline', '\n', allMissing, `\n${block}\n`],
        [
            'a file with only a CRLF',
            '\r\n',
            allMissing,
            `\r\n${block.replace(/\n/g, '\r\n')}\r\n`,
        ],
        [
            'a BOM and only a newline',
            '\uFEFF\n',
            allMissing,
            `\uFEFF\n${block}\n`,
        ],
        [
            'a BOM, dist and a blank line',
            '\uFEFFdist\n\n',
            allMissing,
            `\uFEFFdist\n\n${block}\n`,
        ],
        ['a BOM', '\uFEFFdist\n', allMissing, `\uFEFFdist\n\n${block}\n`],
        [
            'a file with pnpm-lock.yaml',
            'pnpm-lock.yaml\n',
            ['package-lock.json', 'yarn.lock', 'bun.lock', 'bun.lockb'],
            'pnpm-lock.yaml\n\n# Lockfiles\npackage-lock.json\nyarn.lock\nbun.lock\nbun.lockb\n',
        ],
    ] as const)('appends to %s', (_label, contents, missing, expected) => {
        const result = appendIgnore(contents, [...missing]);

        expect(result).toBe(expected);
        expect(result.startsWith(contents)).toBe(true);
    });
});

describe('manualSnippet', () => {
    test('gives the import and spread', () => {
        expect(manualSnippet([])).toBe(
            "import sharedConfig from '@jakezneal/prettier-config';\n\n...sharedConfig,",
        );
    });

    test('adds both plugins on one line (AC9)', () => {
        expect(manualSnippet([packagejson, sortImports])).toBe(
            "import sharedConfig from '@jakezneal/prettier-config';\n\n...sharedConfig,\nplugins: ['prettier-plugin-packagejson', '@ianvs/prettier-plugin-sort-imports'],",
        );
    });

    test('adds the plugin line', () => {
        expect(manualSnippet(['prettier-plugin-organize-imports'])).toBe(
            "import sharedConfig from '@jakezneal/prettier-config';\n\n...sharedConfig,\nplugins: ['prettier-plugin-organize-imports'],",
        );
    });
});
