import { join } from 'node:path';
import { existingAt } from '../../project/files';
import type { Framework } from './settings';

/** The config file extensions Hola reads, in the order it tries them. */
const EXTENSIONS = [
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

/**
 * Every place Hola looks for its config, relative to the project root, in the
 * order it searches them (through c12 3.3.4). The names without an extension
 * also cover a folder holding an `index.<ext>`.
 */
export const CONFIG_SOURCES = [
    '.hola.config',
    ...EXTENSIONS.map((ext) => `.hola.config.${ext}`),
    '.config/.hola',
    ...EXTENSIONS.map((ext) => `.config/.hola.${ext}`),
    '.config/.hola.config',
    ...EXTENSIONS.map((ext) => `.config/.hola.config.${ext}`),
    '.holarc',
];

const isNotDirectory = (error: unknown): boolean =>
    error instanceof Error && 'code' in error && error.code === 'ENOTDIR';

/** True when anything is at `path`, a dangling symlink included. */
const exists = (path: string): boolean => {
    try {
        return existingAt(path) !== 'absent';
    } catch (error) {
        // `.config` is a file, not a folder, so nothing can be inside it.
        if (isNotDirectory(error)) {
            return false;
        }

        throw error;
    }
};

/**
 * The first Hola config in the project, in Hola's search order, or undefined.
 * Only checks what exists: it never reads, imports or runs a config.
 */
export const findConfig = (cwd: string): string | undefined =>
    CONFIG_SOURCES.find((source) => exists(join(cwd, source)));

export interface HolaDefaults {
    /** The single framework detected. Undefined when both or neither are. */
    framework?: Framework;
    /** Which frameworks are declared. */
    detected: { react: boolean; vue: boolean };
    storybook: boolean;
    /** True only with Vitest and Storybook, because Hola's tests import stories. */
    tests: boolean;
}

/**
 * Hola's settings as far as the declared dependencies show them. Matches
 * exact package names only, so `@vitejs/plugin-react` isn't React.
 */
export const detectDefaults = (
    dependencies: Record<string, unknown>,
): HolaDefaults => {
    const declared = (name: string): boolean =>
        Object.hasOwn(dependencies, name);
    const react = declared('react') || declared('next');
    const vue = declared('vue') || declared('nuxt');
    const storybook =
        declared('storybook') ||
        Object.keys(dependencies).some((name) =>
            name.startsWith('@storybook/'),
        );
    const framework: Framework | undefined =
        react === vue ? undefined : react ? 'react' : 'vue';

    return {
        ...(framework === undefined ? {} : { framework }),
        detected: { react, vue },
        storybook,
        tests: storybook && declared('vitest'),
    };
};
