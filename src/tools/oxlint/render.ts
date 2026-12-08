import type { Manifest } from '../../project/package-json';
import { SHARED_CONFIG } from './packages';

/**
 * The config file Forge writes, by `package.json` `"type"`. oxlint can't
 * load `oxlint.config.ts` in a CommonJS package, while `.mts` always loads.
 */
export const CONFIG_FILES_FOR_TYPE = {
    module: 'oxlint.config.ts',
    other: 'oxlint.config.mts',
} as const;

export type ConfigFile =
    (typeof CONFIG_FILES_FOR_TYPE)[keyof typeof CONFIG_FILES_FOR_TYPE];

/** The config file to write for this package. Never changes `"type"`. */
export const configFileFor = (manifest: Manifest): ConfigFile =>
    manifest.type === 'module'
        ? CONFIG_FILES_FOR_TYPE.module
        : CONFIG_FILES_FOR_TYPE.other;

const IMPORT = `import config from '${SHARED_CONFIG}';`;

/** The same text for both file names. */
export const renderConfig = (): string => `${IMPORT}
import { defineConfig } from 'oxlint';

export default defineConfig({
    extends: [config],
    ignorePatterns: ['dist/', 'build/', 'coverage/', 'node_modules/'],
});
`;

/** What to add to a config Forge leaves alone. */
export const manualSnippet = (): string => `${IMPORT}\n\nextends: [config],`;
