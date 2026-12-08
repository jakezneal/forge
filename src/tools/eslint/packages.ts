export const ESLINT = 'eslint';
export const TYPESCRIPT_ESLINT = 'typescript-eslint';
export const TYPESCRIPT = 'typescript';
export const BASIC_CONFIG = '@jakezneal/eslint-config-basic';
export const VUE_CONFIG = '@jakezneal/eslint-config-vue';
export const PRETTIER_CONFIG = 'eslint-config-prettier';

/** The shared configs Forge sets up. `@jakezneal/eslint-config` is being replaced. */
export const SHARED_CONFIGS = [BASIC_CONFIG, VUE_CONFIG] as const;

export type SharedConfig = (typeof SHARED_CONFIGS)[number];

/**
 * The ranges Forge installs. They are fixed because the newest ESLint and
 * TypeScript aren't supported by the shared configs, older shared configs
 * export a single object instead of a list, and `eslint-config-prettier`
 * has the `/flat` export only from 10.1.1. A declared package older than
 * its `minimum` is installed again.
 */
export const PACKAGES = {
    [ESLINT]: { range: '^9.30.1' },
    [TYPESCRIPT_ESLINT]: { range: '^8.74.0' },
    [TYPESCRIPT]: { range: '~6.0.0' },
    [BASIC_CONFIG]: { range: '^0.2.0', minimum: '0.2.0' },
    [VUE_CONFIG]: { range: '^0.4.0', minimum: '0.4.0' },
    [PRETTIER_CONFIG]: { range: '^10.1.1', minimum: '10.1.1' },
} as const satisfies Record<string, { range: string; minimum?: string }>;

export type PackageName = keyof typeof PACKAGES;

/** The packages Forge installs again when the declared one is too old. */
export type UpgradableName = SharedConfig | typeof PRETTIER_CONFIG;

/** The name and range to pass to the package manager, such as `eslint@^9.30.1`. */
export const spec = (name: PackageName): string =>
    `${name}@${PACKAGES[name].range}`;
