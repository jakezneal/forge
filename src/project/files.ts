import { randomBytes } from 'node:crypto';
import {
    chmodSync,
    lstatSync,
    renameSync,
    unlinkSync,
    writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { ForgeError } from '../errors';

export type Existing = 'absent' | 'file' | 'other';

const isMissing = (error: unknown): boolean =>
    error instanceof Error && 'code' in error && error.code === 'ENOENT';

/** What is at `path`, without following a symlink. */
export const existingAt = (path: string): Existing => {
    try {
        return lstatSync(path).isFile() ? 'file' : 'other';
    } catch (error) {
        if (isMissing(error)) {
            return 'absent';
        }

        throw error;
    }
};

const notRegular = (path: string): ForgeError =>
    new ForgeError(
        `${basename(path)} isn't a regular file, so Forge left it alone.`,
    );

/** Creates a file that must not exist yet. Fails on any existing path, symlinks included. */
export const writeNewFile = (path: string, contents: string): void => {
    try {
        writeFileSync(path, contents, { flag: 'wx' });
    } catch (error) {
        if (
            error instanceof Error &&
            'code' in error &&
            error.code === 'EEXIST'
        ) {
            throw new ForgeError(
                `${basename(path)} already exists, so Forge didn't write it.`,
            );
        }

        throw error;
    }
};

/**
 * Replaces a regular file atomically: writes a temp file beside it with the
 * same mode, then renames it over the original.
 */
export const replaceFile = (path: string, contents: string | Buffer): void => {
    if (existingAt(path) !== 'file') {
        throw notRegular(path);
    }

    const mode = lstatSync(path).mode & 0o7777;
    const temp = join(
        dirname(path),
        `${basename(path)}.forge-${randomBytes(6).toString('hex')}.tmp`,
    );

    try {
        writeFileSync(temp, contents, { flag: 'wx', mode });
        chmodSync(temp, mode);
        renameSync(temp, path);
    } catch (error) {
        try {
            unlinkSync(temp);
        } catch {
            // The temp file was never created, or is already gone.
        }

        throw error;
    }
};

/** Deletes a regular file. Never deletes a symlink, directory or anything else. */
export const removeFile = (path: string): void => {
    if (existingAt(path) !== 'file') {
        throw notRegular(path);
    }

    unlinkSync(path);
};
