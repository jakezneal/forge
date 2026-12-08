import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { format, resolveConfig } from 'prettier';
import { afterEach, describe, expect, test } from 'vitest';
import {
    CONFIG_FILES_FOR_TYPE,
    configFileFor,
    manualSnippet,
    renderConfig,
} from '../src/tools/oxlint/render';
import { cleanupProjects, tempDir } from './helpers/project';

afterEach(cleanupProjects);

const text = `import config from '@jakezneal/oxlint-config';
import { defineConfig } from 'oxlint';

export default defineConfig({
    extends: [config],
    ignorePatterns: ['dist/', 'build/', 'coverage/', 'node_modules/'],
});
`;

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

describe('the config file name (AC5)', () => {
    test('maps the package type to a file name', () => {
        expect(CONFIG_FILES_FOR_TYPE).toEqual({
            module: 'oxlint.config.ts',
            other: 'oxlint.config.mts',
        });
    });

    test.each([
        ['"module"', { type: 'module' }, 'oxlint.config.ts'],
        ['"commonjs"', { type: 'commonjs' }, 'oxlint.config.mts'],
        ['no type', {}, 'oxlint.config.mts'],
        ['a number', { type: 1 }, 'oxlint.config.mts'],
        ['"Module"', { type: 'Module' }, 'oxlint.config.mts'],
    ])('%s gives the right name', (_label, manifest, expected) => {
        expect(configFileFor(manifest)).toBe(expected);
    });
});

describe('renderConfig (AC17)', () => {
    test('renders the config exactly', () => {
        expect(renderConfig()).toBe(text);
    });

    test('passes node --check', () => {
        const dir = tempDir();
        const file = join(dir, 'oxlint.config.mjs');

        writeFileSync(file, renderConfig());

        const result = spawnSync(process.execPath, ['--check', file], {
            encoding: 'utf-8',
        });

        expect(result.stderr).toBe('');
        expect(result.status).toBe(0);
    });

    test("is unchanged by Prettier with Forge's options", async () => {
        await expect(
            format(renderConfig(), {
                ...(await forgeOptions()),
                parser: 'typescript',
            }),
        ).resolves.toBe(text);
    });
});

describe('manualSnippet (AC17)', () => {
    test('gives the import and the extends line', () => {
        expect(manualSnippet()).toBe(
            "import config from '@jakezneal/oxlint-config';\n\nextends: [config],",
        );
    });
});
