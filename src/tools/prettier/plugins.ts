import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { existingAt } from '../../project/files';
import type { Manifest } from '../../project/package-json';
import { PACKAGE_SOURCE } from './detect';

export const PACKAGEJSON = 'prettier-plugin-packagejson';
export const SORT_IMPORTS = '@ianvs/prettier-plugin-sort-imports';

/** Plugins that sort imports. Only one should run, so any of them blocks sort-imports. */
export const IMPORT_SORTERS = [
    'prettier-plugin-organize-imports',
    '@trivago/prettier-plugin-sort-imports',
    'prettier-plugin-sort-imports',
    SORT_IMPORTS,
] as const;

export type PrettierPluginName = typeof PACKAGEJSON | typeof SORT_IMPORTS;

export interface PrettierPluginOffer {
    name: PrettierPluginName;
    /** True when the plugin is already in `dependencies` or `devDependencies`. */
    installed: boolean;
}

/** Picks the plugins to add from those offered. */
export type PrettierPluginChooser = (
    offer: PrettierPluginOffer[],
) => string[] | Promise<string[]>;

const KNOWN = [PACKAGEJSON, ...IMPORT_SORTERS];

/**
 * The known plugin names that appear in a hand-written config's sources.
 * Reads regular files as text and the `package.json` `prettier` value when
 * that is a source. Never runs anything, and skips symlinks, folders and
 * files it can't read.
 */
export const mentionedPlugins = (
    cwd: string,
    sources: string[],
    manifest: Manifest,
): string[] => {
    const texts = sources.map((source) => {
        if (source === PACKAGE_SOURCE) {
            return JSON.stringify(manifest.prettier) ?? '';
        }

        const path = join(cwd, source);

        if (existingAt(path) !== 'file') {
            return '';
        }

        try {
            return readFileSync(path, 'utf-8');
        } catch {
            return '';
        }
    });

    return KNOWN.filter((name) => texts.some((text) => text.includes(name)));
};

/**
 * The plugins to offer, in order. `present` is what the config already lists
 * or mentions: a plugin already there isn't offered, and neither is
 * sort-imports when any import sorter is there.
 */
export const offerPlugins = ({
    dependencies,
    present,
}: {
    dependencies: Record<string, unknown>;
    present: readonly string[];
}): PrettierPluginOffer[] => {
    const names: PrettierPluginName[] = [];

    if (!present.includes(PACKAGEJSON)) {
        names.push(PACKAGEJSON);
    }

    if (!IMPORT_SORTERS.some((sorter) => present.includes(sorter))) {
        names.push(SORT_IMPORTS);
    }

    return names.map((name) => ({
        name,
        installed: Object.hasOwn(dependencies, name),
    }));
};

/** The offered plugins named in `answer`, in offer order. Ignores anything else. */
export const pickPlugins = (
    offer: PrettierPluginOffer[],
    answer: readonly string[],
): PrettierPluginName[] =>
    offer.map(({ name }) => name).filter((name) => answer.includes(name));
