import { checkSettings, type HolaSettings } from './settings';

export const CONFIG_FILE = '.hola.config.js';

/**
 * The text of `.hola.config.js`, as Prettier prints it with the shared
 * config, with keys in Hola's order. Checks the settings first, so the
 * single-quoted values never need escaping.
 */
export const renderConfig = (settings: HolaSettings): string => {
    const { framework, storybook, tests, defaultPath, prefix } =
        checkSettings(settings);

    return [
        '/**',
        " * @type {import('@jakezneal/hola').HolaConfig}",
        ' */',
        'const config = {',
        '    features: {',
        `        storybook: ${storybook},`,
        `        tests: ${tests},`,
        '    },',
        ...(defaultPath === undefined
            ? []
            : [`    defaultPath: '${defaultPath}',`]),
        ...(prefix === undefined ? [] : [`    prefix: '${prefix}',`]),
        `    framework: '${framework}',`,
        '};',
        '',
        'export default config;',
        '',
    ].join('\n');
};
