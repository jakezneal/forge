import { LOCKFILES } from './ignore';

export const SHARED_CONFIG = '@jakezneal/prettier-config';
export const CONFIG_FILE = 'prettier.config.mjs';
export const ORGANIZE_IMPORTS = 'prettier-plugin-organize-imports';

const IMPORT_LINE = `import sharedConfig from '${SHARED_CONFIG}';`;
const SPREAD_LINE = '...sharedConfig,';
const INDENT = '    ';
const PRINT_WIDTH = 80;

/** A JS single-quoted string literal for any string. */
const quote = (value: string): string => {
    const inner = JSON.stringify(value)
        .slice(1, -1)
        .replace(/\\"/g, '"')
        .replace(/'/g, "\\'");

    return `'${inner}'`;
};

const isIdentifier = (key: string): boolean => /^[A-Za-z_$][\w$]*$/.test(key);

const renderKey = (key: string): string => {
    // A literal `__proto__` key would set the prototype instead of a property.
    if (key === '__proto__') {
        return `['__proto__']`;
    }

    return isIdentifier(key) ? key : quote(key);
};

const renderValue = (value: unknown): string =>
    JSON.stringify(value, null, 4).replace(/\n/g, `\n${INDENT}`);

const renderPlugins = (plugins: string[]): string => {
    const oneLine = `${INDENT}plugins: [${plugins.map(quote).join(', ')}],`;

    if (oneLine.length <= PRINT_WIDTH) {
        return oneLine;
    }

    return [
        `${INDENT}plugins: [`,
        ...plugins.map((plugin) => `${INDENT}${INDENT}${quote(plugin)},`),
        `${INDENT}],`,
    ].join('\n');
};

export interface RenderConfigOptions {
    plugins: string[];
    /** Options kept from an old config, in their original order. */
    overrides: Record<string, unknown>;
    /** Where the overrides came from, for the comment above them. */
    source?: string;
}

export const renderConfig = ({
    plugins,
    overrides,
    source,
}: RenderConfigOptions): string => {
    const entries = Object.entries(overrides);
    const body = [
        `${INDENT}${SPREAD_LINE}`,
        ...(entries.length > 0 && source
            ? [`${INDENT}// Kept from ${source}`]
            : []),
        ...entries.map(
            ([key, value]) =>
                `${INDENT}${renderKey(key)}: ${renderValue(value)},`,
        ),
        ...(plugins.length > 0 ? [renderPlugins(plugins)] : []),
    ];

    return `${IMPORT_LINE}

/**
 * @see https://prettier.io/docs/configuration
 * @type {import('prettier').Config}
 */
const config = {
${body.join('\n')}
};

export default config;
`;
};

export const renderIgnore = (): string =>
    `# Lockfiles\n${LOCKFILES.join('\n')}\n`;

/**
 * The text to add to the end of an existing `.prettierignore` so it lists the
 * missing lockfiles. Uses the file's EOL and keeps its final-newline state.
 */
export const ignoreSuffix = (contents: string, missing: string[]): string => {
    const eol = contents.includes('\r\n') ? '\r\n' : '\n';
    const block = ['# Lockfiles', ...missing].join(eol);
    const text = contents.replace(/^\uFEFF/, '');

    if (text === '') {
        return `${block}${eol}`;
    }

    const endsWithNewline = /\n$/.test(text);
    // The file already ends with an empty line, so it needs no separator.
    const endsWithBlankLine = /(^|\n)\r?\n$/.test(text);
    const separator = endsWithBlankLine
        ? ''
        : `${endsWithNewline ? '' : eol}${eol}`;

    return `${separator}${block}${endsWithNewline ? eol : ''}`;
};

/** The existing text, unchanged, followed by the missing lockfile block. */
export const appendIgnore = (contents: string, missing: string[]): string =>
    `${contents}${ignoreSuffix(contents, missing)}`;

/** What to add to a hand-written config. */
export const manualSnippet = (plugins: string[]): string =>
    [
        IMPORT_LINE,
        '',
        SPREAD_LINE,
        ...(plugins.length > 0
            ? [`plugins: [${plugins.map(quote).join(', ')}],`]
            : []),
    ].join('\n');
