import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
    CONFIG_SOURCES,
    detectDefaults,
    findConfig,
} from '../src/tools/hola/detect';
import { cleanupProjects, tempDir } from './helpers/project';

afterEach(cleanupProjects);

const extensions = [
    'js',
    'ts',
    'mjs',
    'cjs',
    'mts',
    'cts',
    'json',
    'jsonc',
    'json5',
    'yaml',
    'yml',
    'toml',
];

describe('CONFIG_SOURCES (AC8)', () => {
    test('lists the 40 paths in the order Hola searches them', () => {
        expect(CONFIG_SOURCES).toEqual([
            '.hola.config',
            ...extensions.map((ext) => `.hola.config.${ext}`),
            '.config/.hola',
            ...extensions.map((ext) => `.config/.hola.${ext}`),
            '.config/.hola.config',
            ...extensions.map((ext) => `.config/.hola.config.${ext}`),
            '.holarc',
        ]);
        expect(CONFIG_SOURCES).toHaveLength(40);
    });
});

describe('findConfig (AC8)', () => {
    test('gives undefined when there is no config', () => {
        expect(findConfig(tempDir())).toBeUndefined();
    });

    test.each([
        '.hola.config',
        '.hola.config.js',
        '.hola.config.toml',
        '.holarc',
    ])('finds a file at %s', (name) => {
        const cwd = tempDir();

        writeFileSync(join(cwd, name), '');

        expect(findConfig(cwd)).toBe(name);
    });

    test.each(['.config/.hola.ts', '.config/.hola.config.json'])(
        'finds %s',
        (name) => {
            const cwd = tempDir();

            mkdirSync(join(cwd, '.config'));
            writeFileSync(join(cwd, name), '');

            expect(findConfig(cwd)).toBe(name);
        },
    );

    test.each(['.config/.hola', '.config/.hola.config'])(
        'finds a file at %s, with no extension',
        (name) => {
            const cwd = tempDir();

            mkdirSync(join(cwd, '.config'));
            writeFileSync(join(cwd, name), '');

            expect(findConfig(cwd)).toBe(name);
        },
    );

    test.each(['.config/.hola', '.config/.hola.config'])(
        'finds %s as a folder with an index.js',
        (name) => {
            const cwd = tempDir();

            mkdirSync(join(cwd, name), { recursive: true });
            writeFileSync(join(cwd, name, 'index.js'), '');

            expect(findConfig(cwd)).toBe(name);
        },
    );

    test('finds a directory', () => {
        const cwd = tempDir();

        mkdirSync(join(cwd, '.hola.config'));

        expect(findConfig(cwd)).toBe('.hola.config');
    });

    test('finds a symlink', () => {
        const cwd = tempDir();

        writeFileSync(join(cwd, 'real.js'), '');
        symlinkSync('real.js', join(cwd, '.hola.config.mjs'));

        expect(findConfig(cwd)).toBe('.hola.config.mjs');
    });

    test('finds a dangling symlink', () => {
        const cwd = tempDir();

        symlinkSync('missing.js', join(cwd, '.hola.config.js'));

        expect(findConfig(cwd)).toBe('.hola.config.js');
    });

    test('gives the first one in search order', () => {
        const cwd = tempDir();

        writeFileSync(join(cwd, '.hola.config.ts'), '');
        writeFileSync(join(cwd, '.hola.config.js'), '');
        writeFileSync(join(cwd, '.holarc'), '');

        expect(findConfig(cwd)).toBe('.hola.config.js');
    });

    test('treats a .config file as no config', () => {
        const cwd = tempDir();

        writeFileSync(join(cwd, '.config'), '');

        expect(findConfig(cwd)).toBeUndefined();
    });

    test('still finds a later config beside a .config file', () => {
        const cwd = tempDir();

        writeFileSync(join(cwd, '.config'), '');
        writeFileSync(join(cwd, '.holarc'), '');

        expect(findConfig(cwd)).toBe('.holarc');
    });
});

describe('detectDefaults (AC5)', () => {
    const none = { react: false, vue: false };

    test('detects nothing in an empty project', () => {
        expect(detectDefaults({})).toEqual({
            detected: none,
            storybook: false,
            tests: false,
        });
    });

    test.each(['vue', 'nuxt'])('detects Vue from %s', (name) => {
        expect(detectDefaults({ [name]: '^3' })).toEqual({
            framework: 'vue',
            detected: { react: false, vue: true },
            storybook: false,
            tests: false,
        });
    });

    test.each(['react', 'next'])('detects React from %s', (name) => {
        expect(detectDefaults({ [name]: '^19' })).toEqual({
            framework: 'react',
            detected: { react: true, vue: false },
            storybook: false,
            tests: false,
        });
    });

    test('detects no framework when both are declared', () => {
        expect(detectDefaults({ react: '^19', nuxt: '^4' })).toEqual({
            detected: { react: true, vue: true },
            storybook: false,
            tests: false,
        });
    });

    test.each(['storybook', '@storybook/vue3-vite', '@storybook/addon-docs'])(
        'detects Storybook from %s',
        (name) => {
            expect(detectDefaults({ [name]: '^9' })).toMatchObject({
                storybook: true,
                tests: false,
            });
        },
    );

    test('detects tests only with Vitest and Storybook', () => {
        expect(detectDefaults({ vitest: '^4' })).toMatchObject({
            storybook: false,
            tests: false,
        });
        expect(
            detectDefaults({ vitest: '^4', '@storybook/react': '^9' }),
        ).toMatchObject({ storybook: true, tests: true });
        expect(detectDefaults({ vitest: '^4', storybook: '^9' })).toMatchObject(
            { storybook: true, tests: true },
        );
    });

    test.each([
        '@vitejs/plugin-react',
        'eslint-plugin-vue',
        '@jakezneal/eslint-config-vue',
        'react-dom',
        'vue-router',
        '@nuxt/kit',
        'next-auth',
    ])("doesn't count %s as a framework", (name) => {
        expect(detectDefaults({ [name]: '^1' })).toEqual({
            detected: none,
            storybook: false,
            tests: false,
        });
    });

    test.each([
        ['@vitest/coverage-v8', { storybook: '^9' }],
        ['vitest-browser-react', { storybook: '^9' }],
        ['eslint-plugin-storybook', { vitest: '^4' }],
        ['storybook-addon-x', { vitest: '^4' }],
        ['@storybookx/foo', { vitest: '^4' }],
    ])("doesn't count %s", (name, others) => {
        expect(detectDefaults({ [name]: '^1', ...others })).toMatchObject({
            tests: false,
        });
    });
});
