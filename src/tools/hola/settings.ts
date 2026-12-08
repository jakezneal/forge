import { ForgeError } from '../../errors';
import type { HolaDefaults } from './detect';

export type Framework = 'react' | 'vue';

/** The settings Forge writes into `.hola.config.js`. */
export interface HolaSettings {
    framework: Framework;
    storybook: boolean;
    tests: boolean;
    /** Where Hola puts new components, relative to the project root. */
    defaultPath?: string;
    /** Put before every component name, such as `App`. */
    prefix?: string;
}

const PATH_INSIDE = 'Use a path inside the project, like src/components';
const PATH_PLAIN =
    'Use plain characters, without quotes, backticks or backslashes';
const PATH_LENGTH = 'Keep the path to 60 characters or fewer';
const PREFIX =
    'Start with a capital letter and use only letters and numbers, up to 20 characters, like App';

const MAX_PATH = 60;

const DRIVE = /^[A-Za-z]:/;
/**
 * Printable ASCII without quotes, backticks or backslashes. These rules let
 * Forge write the value inside single quotes with no escaping, and keep the
 * file as Prettier would print it.
 */
const PLAIN = /^[\x20-\x21\x23-\x26\x28-\x5B\x5D-\x5F\x61-\x7E]*$/;
const PREFIX_PATTERN = /^[A-Z][A-Za-z0-9]{0,19}$/;

/**
 * The path as Forge writes it: each segment trimmed, with empty and `.`
 * segments dropped. Cleaning a cleaned path changes nothing.
 */
const cleanPath = (value: string): string =>
    value
        .split('/')
        .map((segment) => segment.trim())
        .filter((segment) => segment !== '' && segment !== '.')
        .join('/');

/**
 * Why the default path can't be used, or undefined when it can (blank
 * included). Apart from a leading `/`, which cleaning removes, the checks run
 * on the cleaned path, so a path that passes still passes once cleaned.
 */
export const pathProblem = (value: string | undefined): string | undefined => {
    const raw = value ?? '';

    if (raw.trim().startsWith('/')) {
        return PATH_INSIDE;
    }

    const path = cleanPath(raw);

    if (path === '') {
        return undefined;
    }

    if (DRIVE.test(path) || path.split('/').includes('..')) {
        return PATH_INSIDE;
    }

    if (!PLAIN.test(path)) {
        return PATH_PLAIN;
    }

    return path.length > MAX_PATH ? PATH_LENGTH : undefined;
};

/** Why the prefix can't be used, or undefined when it can (blank included). */
export const prefixProblem = (
    value: string | undefined,
): string | undefined => {
    const trimmed = (value ?? '').trim();

    return trimmed === '' || PREFIX_PATTERN.test(trimmed) ? undefined : PREFIX;
};

/** The default path without spaces, `.` or extra slashes, or undefined when blank. */
export const normaliseDefaultPath = (
    value: string | undefined,
): string | undefined => {
    const path = cleanPath(value ?? '');

    return path === '' ? undefined : path;
};

/** The prefix without spaces, or undefined when blank. */
export const normalisePrefix = (
    value: string | undefined,
): string | undefined => {
    const prefix = (value ?? '').trim();

    return prefix === '' ? undefined : prefix;
};

const unusable = (field: string, message: string): ForgeError =>
    new ForgeError(`Forge can't use that Hola ${field}: ${message}`);

const isOptionalText = (value: unknown): value is string | undefined =>
    value === undefined || typeof value === 'string';

/**
 * Checks settings from any source and returns them cleaned, with blank
 * values left out. Throws `ForgeError` when one can't be used.
 */
export const checkSettings = (settings: HolaSettings): HolaSettings => {
    const { framework, storybook, tests, defaultPath, prefix } = (settings ??
        {}) as Partial<Record<keyof HolaSettings, unknown>>;

    if (framework !== 'react' && framework !== 'vue') {
        throw unusable('framework', 'Use react or vue');
    }

    if (typeof storybook !== 'boolean') {
        throw unusable('storybook setting', 'Use true or false');
    }

    if (typeof tests !== 'boolean') {
        throw unusable('tests setting', 'Use true or false');
    }

    if (!isOptionalText(defaultPath)) {
        throw unusable('default path', PATH_INSIDE);
    }

    const pathMessage = pathProblem(defaultPath);

    if (pathMessage !== undefined) {
        throw unusable('default path', pathMessage);
    }

    if (!isOptionalText(prefix)) {
        throw unusable('prefix', PREFIX);
    }

    const prefixMessage = prefixProblem(prefix);

    if (prefixMessage !== undefined) {
        throw unusable('prefix', prefixMessage);
    }

    const path = normaliseDefaultPath(defaultPath);
    const cleanPrefix = normalisePrefix(prefix);

    return {
        framework,
        storybook,
        tests,
        ...(path === undefined ? {} : { defaultPath: path }),
        ...(cleanPrefix === undefined ? {} : { prefix: cleanPrefix }),
    };
};

/** The detected settings, for `--yes`. Stops when no single framework is detected. */
export const settingsFromDefaults = (defaults: HolaDefaults): HolaSettings => {
    if (defaults.framework === undefined) {
        throw new ForgeError(
            "Forge couldn't tell whether this is a React or Vue project. Run forge add hola without --yes to choose.",
        );
    }

    return {
        framework: defaults.framework,
        storybook: defaults.storybook,
        tests: defaults.tests,
    };
};
