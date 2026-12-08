import { VUE_CONFIG, type SharedConfig } from './packages';

export const CONFIG_FILE = 'eslint.config.mjs';

const PRETTIER_IMPORT =
    "import prettierConfig from 'eslint-config-prettier/flat';";
const IGNORES = "{ ignores: ['dist/', 'build/', 'coverage/'] }";
const INDENT = '    ';
const PRINT_WIDTH = 80;

export interface RenderConfigOptions {
    sharedConfig: SharedConfig;
    /** Adds `eslint-config-prettier` last, to turn off rules that clash with Prettier. */
    prettier: boolean;
}

/** The name the config imports the shared config as. */
export const importName = (sharedConfig: SharedConfig): string =>
    sharedConfig === VUE_CONFIG ? 'vue' : 'basic';

/** The imports, in module order: the shared config, then eslint-config-prettier. */
const imports = ({ sharedConfig, prettier }: RenderConfigOptions): string[] => [
    `import ${importName(sharedConfig)} from '${sharedConfig}';`,
    ...(prettier ? [PRETTIER_IMPORT] : []),
];

/** The config array, on one line when it fits, as Prettier would print it. */
const renderArray = (entries: string[]): string => {
    const oneLine = `const config = [${entries.join(', ')}];`;

    if (oneLine.length <= PRINT_WIDTH) {
        return oneLine;
    }

    return [
        'const config = [',
        ...entries.map((entry) => `${INDENT}${entry},`),
        '];',
    ].join('\n');
};

export const renderConfig = (options: RenderConfigOptions): string => {
    const entries = [
        IGNORES,
        `...${importName(options.sharedConfig)}`,
        ...(options.prettier ? ['prettierConfig'] : []),
    ];

    return `${imports(options).join('\n')}

/**
 * @see https://eslint.org/docs/latest/use/configure/configuration-files
 * @type {import('eslint').Linter.Config[]}
 */
${renderArray(entries)}

export default config;
`;
};

/** What to add to a config Forge leaves alone. */
export const manualSnippet = (options: RenderConfigOptions): string =>
    [
        ...imports(options),
        '',
        `...${importName(options.sharedConfig)},`,
        ...(options.prettier ? ['prettierConfig, // keep this last'] : []),
    ].join('\n');
