import { join } from 'node:path';
import { isRecord } from '@jakezneal/cli-kit';
import { ForgeError } from '../errors';
import { existingAt } from './files';
import type { Manifest } from './package-json';

/** The `scripts` object, an empty one if there is none, or undefined if it isn't an object. */
export const scriptsOf = (
    manifest: Manifest,
): Record<string, unknown> | undefined => {
    if (manifest.scripts === undefined) {
        return {};
    }

    return isRecord(manifest.scripts) && !Array.isArray(manifest.scripts)
        ? manifest.scripts
        : undefined;
};

/**
 * Which of `scripts` to add (the free names) and which to keep (the names
 * already taken). A `scripts` field that isn't an object is left exactly as
 * it is, so every name is kept.
 */
export const planScripts = <Name extends string>(
    manifest: Manifest,
    scripts: Readonly<Record<Name, string>>,
): { add: Name[]; keep: Name[] } => {
    const names = Object.keys(scripts) as Name[];
    const existing = scriptsOf(manifest);

    if (!existing) {
        return { add: [], keep: names };
    }

    return {
        add: names.filter((name) => !Object.hasOwn(existing, name)),
        keep: names.filter((name) => Object.hasOwn(existing, name)),
    };
};

/** Stops before any change when `package.json` is a symlink or not a regular file. */
export const assertManifestWritable = (cwd: string): void => {
    if (existingAt(join(cwd, 'package.json')) !== 'file') {
        throw new ForgeError(
            "package.json is a symlink or not a regular file, so Forge can't edit it safely. Nothing was changed.",
        );
    }
};
