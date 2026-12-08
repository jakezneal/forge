import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { format, resolveConfig } from 'prettier';
import { afterEach, describe, expect, test } from 'vitest';
import {
    CONFIG_FILE,
    manualSnippet,
    renderConfig,
} from '../src/tools/eslint/render';
import { cleanupProjects, tempDir } from './helpers/project';

afterEach(cleanupProjects);

const basic = '@jakezneal/eslint-config-basic';
const vue = '@jakezneal/eslint-config-vue';

const texts = {
    basic: `import basic from '@jakezneal/eslint-config-basic';

/**
 * @see https://eslint.org/docs/latest/use/configure/configuration-files
 * @type {import('eslint').Linter.Config[]}
 */
const config = [{ ignores: ['dist/', 'build/', 'coverage/'] }, ...basic];

export default config;
`,
    vue: `import vue from '@jakezneal/eslint-config-vue';

/**
 * @see https://eslint.org/docs/latest/use/configure/configuration-files
 * @type {import('eslint').Linter.Config[]}
 */
const config = [{ ignores: ['dist/', 'build/', 'coverage/'] }, ...vue];

export default config;
`,
    basicPrettier: `import basic from '@jakezneal/eslint-config-basic';
import prettierConfig from 'eslint-config-prettier/flat';

/**
 * @see https://eslint.org/docs/latest/use/configure/configuration-files
 * @type {import('eslint').Linter.Config[]}
 */
const config = [
    { ignores: ['dist/', 'build/', 'coverage/'] },
    ...basic,
    prettierConfig,
];

export default config;
`,
    vuePrettier: `import vue from '@jakezneal/eslint-config-vue';
import prettierConfig from 'eslint-config-prettier/flat';

/**
 * @see https://eslint.org/docs/latest/use/configure/configuration-files
 * @type {import('eslint').Linter.Config[]}
 */
const config = [
    { ignores: ['dist/', 'build/', 'coverage/'] },
    ...vue,
    prettierConfig,
];

export default config;
`,
};

const variants = [
    ['basic', { sharedConfig: basic, prettier: false }, texts.basic],
    ['vue', { sharedConfig: vue, prettier: false }, texts.vue],
    [
        'basic with Prettier',
        { sharedConfig: basic, prettier: true },
        texts.basicPrettier,
    ],
    [
        'vue with Prettier',
        { sharedConfig: vue, prettier: true },
        texts.vuePrettier,
    ],
] as const;

/** Forge's own Prettier options, from its prettier.config.mjs. */
const forgeOptions = async () => {
    const config = fileURLToPath(
        new URL('../prettier.config.mjs', import.meta.url),
    );
    const options = await resolveConfig(config, {
        config,
        editorconfig: false,
    });

    if (!options) {
        throw new Error("Couldn't load Forge's prettier.config.mjs");
    }

    return options;
};

describe('renderConfig (AC17)', () => {
    test('writes eslint.config.mjs', () => {
        expect(CONFIG_FILE).toBe('eslint.config.mjs');
    });

    test.each(variants)('renders %s exactly', (_label, options, expected) => {
        expect(renderConfig(options)).toBe(expected);
    });

    test.each(variants)('%s passes node --check', (_label, options) => {
        const dir = tempDir();
        const file = join(dir, CONFIG_FILE);

        writeFileSync(file, renderConfig(options));

        const result = spawnSync(process.execPath, ['--check', file], {
            encoding: 'utf-8',
        });

        expect(result.stderr).toBe('');
        expect(result.status).toBe(0);
    });

    test.each(variants)(
        "%s is unchanged by Prettier with Forge's options",
        async (_label, options) => {
            const text = renderConfig(options);

            await expect(
                format(text, { ...(await forgeOptions()), parser: 'babel' }),
            ).resolves.toBe(text);
        },
    );
});

describe('manualSnippet', () => {
    test('gives the import and spread', () => {
        expect(manualSnippet({ sharedConfig: basic, prettier: false })).toBe(
            "import basic from '@jakezneal/eslint-config-basic';\n\n...basic,",
        );
    });

    test('adds the Prettier lines when Prettier is declared', () => {
        expect(manualSnippet({ sharedConfig: basic, prettier: true })).toBe(
            "import basic from '@jakezneal/eslint-config-basic';\nimport prettierConfig from 'eslint-config-prettier/flat';\n\n...basic,\nprettierConfig, // keep this last",
        );
    });

    test('uses vue for the Vue config', () => {
        expect(manualSnippet({ sharedConfig: vue, prettier: true })).toBe(
            "import vue from '@jakezneal/eslint-config-vue';\nimport prettierConfig from 'eslint-config-prettier/flat';\n\n...vue,\nprettierConfig, // keep this last",
        );
    });
});
