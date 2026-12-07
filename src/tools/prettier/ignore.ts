import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { existingAt } from '../../project/files';

export const IGNORE_FILE = '.prettierignore';

export const LOCKFILES = [
    'package-lock.json',
    'pnpm-lock.yaml',
    'yarn.lock',
    'bun.lock',
    'bun.lockb',
] as const;

export type Lockfile = (typeof LOCKFILES)[number];

export type IgnoreState =
    | { kind: 'absent' }
    | { kind: 'notRegular' }
    | { kind: 'file'; bytes: Buffer; contents: string; missing: Lockfile[] };

/**
 * The lockfile names a `.prettierignore` doesn't list yet, in the fixed order.
 * A name counts as listed as `name`, `/name` or `!name` on a line of its own,
 * ignoring surrounding whitespace. `!name` is the user's choice to format it.
 */
export const missingLockfiles = (contents: string): Lockfile[] => {
    const lines = new Set(
        contents
            .replace(/^\uFEFF/, '')
            .split(/\r?\n|\r/)
            .map((line) => line.trim()),
    );

    return LOCKFILES.filter(
        (name) =>
            ![name, `/${name}`, `!${name}`].some((form) => lines.has(form)),
    );
};

/** Reads `.prettierignore` only when it is a regular file. */
export const inspectIgnore = (cwd: string): IgnoreState => {
    const path = join(cwd, IGNORE_FILE);
    const existing = existingAt(path);

    if (existing === 'absent') {
        return { kind: 'absent' };
    }

    if (existing === 'other') {
        return { kind: 'notRegular' };
    }

    const bytes = readFileSync(path);
    const contents = bytes.toString('utf-8');

    return {
        kind: 'file',
        bytes,
        contents,
        missing: missingLockfiles(contents),
    };
};
