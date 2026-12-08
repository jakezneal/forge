import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { format, resolveConfig } from 'prettier';
import { afterEach, describe, expect, test } from 'vitest';
import { ForgeError } from '../src/errors';
import { CONFIG_FILE, renderConfig } from '../src/tools/hola/render';
import type { HolaSettings } from '../src/tools/hola/settings';
import { cleanupProjects, tempDir } from './helpers/project';

afterEach(cleanupProjects);

const texts = {
    vueDetected: `/**
 * @type {import('@jakezneal/hola').HolaConfig}
 */
const config = {
    features: {
        storybook: false,
        tests: false,
    },
    framework: 'vue',
};

export default config;
`,
    everything: `/**
 * @type {import('@jakezneal/hola').HolaConfig}
 */
const config = {
    features: {
        storybook: true,
        tests: true,
    },
    defaultPath: 'src/components',
    prefix: 'App',
    framework: 'react',
};

export default config;
`,
};

const frameworks = ['react', 'vue'] as const;
const booleans = [false, true];
const paths = [undefined, 'src/components'];
const prefixes = [undefined, 'App'];

const combinations: [string, HolaSettings][] = frameworks.flatMap((framework) =>
    booleans.flatMap((storybook) =>
        booleans.flatMap((tests) =>
            paths.flatMap((defaultPath) =>
                prefixes.map((prefix): [string, HolaSettings] => [
                    `${framework}, storybook ${storybook}, tests ${tests}, path ${defaultPath ?? 'none'}, prefix ${prefix ?? 'none'}`,
                    {
                        framework,
                        storybook,
                        tests,
                        ...(defaultPath === undefined ? {} : { defaultPath }),
                        ...(prefix === undefined ? {} : { prefix }),
                    },
                ]),
            ),
        ),
    ),
);

const boundaries: [string, HolaSettings][] = [
    [
        'a 60-character path and a 20-character prefix',
        {
            framework: 'vue',
            storybook: true,
            tests: true,
            defaultPath: `src/${'a'.repeat(56)}`,
            prefix: `A${'b'.repeat(19)}`,
        },
    ],
    [
        'a path with punctuation',
        {
            framework: 'react',
            storybook: false,
            tests: false,
            defaultPath: 'src/[id]/~x/#a$b&c,d=e!f%g (h) +i@j',
        },
    ],
];

const variants = [...combinations, ...boundaries];

/** Forge's own Prettier options, from its prettier.config.mjs, without plugins. */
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

    return { ...options, parser: 'babel', plugins: [] };
};

describe('renderConfig (AC17)', () => {
    test('writes .hola.config.js', () => {
        expect(CONFIG_FILE).toBe('.hola.config.js');
    });

    test('renders Vue with the detected defaults exactly', () => {
        expect(
            renderConfig({ framework: 'vue', storybook: false, tests: false }),
        ).toBe(texts.vueDetected);
    });

    test('renders every setting exactly', () => {
        expect(
            renderConfig({
                framework: 'react',
                storybook: true,
                tests: true,
                defaultPath: 'src/components',
                prefix: 'App',
            }),
        ).toBe(texts.everything);
    });

    test('renders only one of the path and prefix', () => {
        expect(
            renderConfig({
                framework: 'vue',
                storybook: true,
                tests: false,
                prefix: 'App',
            }),
        ).toContain("    },\n    prefix: 'App',\n    framework: 'vue',\n");
        expect(
            renderConfig({
                framework: 'vue',
                storybook: true,
                tests: false,
                defaultPath: 'ui',
            }),
        ).toContain("    },\n    defaultPath: 'ui',\n    framework: 'vue',\n");
    });

    test('renders the cleaned values', () => {
        expect(
            renderConfig({
                framework: 'vue',
                storybook: false,
                tests: false,
                defaultPath: ' ./src/components/ ',
                prefix: ' App ',
            }),
        ).toContain("defaultPath: 'src/components',\n    prefix: 'App',");
    });

    test('never renders an unchecked value', () => {
        expect(() =>
            renderConfig({
                framework: 'vue',
                storybook: false,
                tests: false,
                defaultPath: "x', evil: (() => {})(), y: '",
            }),
        ).toThrow(ForgeError);
    });

    test.each(variants)('%s passes node --check', (_label, settings) => {
        const file = join(tempDir(), 'config.mjs');

        writeFileSync(file, renderConfig(settings));

        const result = spawnSync(process.execPath, ['--check', file], {
            encoding: 'utf-8',
        });

        expect(result.stderr).toBe('');
        expect(result.status).toBe(0);
    });

    test.each(variants)(
        "%s is unchanged by Prettier with Forge's options",
        async (_label, settings) => {
            const text = renderConfig(settings);

            await expect(format(text, await forgeOptions())).resolves.toBe(
                text,
            );
        },
    );
});
