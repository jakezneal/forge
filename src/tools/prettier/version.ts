import { readPackageVersion } from '@jakezneal/cli-kit';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export interface MajorVersion {
    /** The leading version, without any range operator. */
    version: string;
    major: number;
}

/**
 * The leading version of a version or range, such as `2.0.0` from `^2.0.0`.
 * Ranges it can't read, such as `catalog:`, `workspace:*` or `<3`, give
 * `undefined`.
 */
export const majorVersion = (range: string): MajorVersion | undefined => {
    const match = /^\s*(?:[~^]|>=?|=)?\s*v?((\d+)(?:\.(?:\d+|x|\*)){0,2})/.exec(
        range,
    );

    if (!match?.[1] || !match[2]) {
        return undefined;
    }

    return { version: match[1], major: Number(match[2]) };
};

/**
 * The Prettier version in use: the installed copy in the project root's
 * `node_modules`, or else the leading version of the declared range.
 */
export const prettierVersion = (
    cwd: string,
    declared: string,
): MajorVersion | undefined => {
    const installed = readPackageVersion(
        pathToFileURL(join(cwd, 'node_modules', 'prettier', 'package.json')),
    );

    return (
        (installed === undefined ? undefined : majorVersion(installed)) ??
        majorVersion(declared)
    );
};
