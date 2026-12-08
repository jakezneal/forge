import { readPackageVersion } from '@jakezneal/cli-kit';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export interface Version {
    /** The leading version as written, without any range operator. */
    version: string;
    major: number;
    minor: number;
    patch: number;
}

const part = (value: string | undefined): number =>
    value === undefined || value === 'x' || value === '*' ? 0 : Number(value);

/**
 * The leading version of a version or range, such as `9.30.1` from `^9.30.1`.
 * Missing, `x` or `*` parts read as 0. Ranges it can't read, such as
 * `catalog:`, `workspace:*` or `<6`, give `undefined`.
 */
export const leadingVersion = (range: string): Version | undefined => {
    const match =
        /^\s*(?:[~^]|>=?|=)?\s*v?((\d+)(?:\.(\d+|x|\*)(?:\.(\d+|x|\*))?)?)/.exec(
            range,
        );

    if (!match?.[1] || !match[2]) {
        return undefined;
    }

    return {
        version: match[1],
        major: Number(match[2]),
        minor: part(match[3]),
        patch: part(match[4]),
    };
};

/** Negative when `a` is older than `b`, positive when newer, 0 when equal. */
export const compareVersions = (
    a: Pick<Version, 'major' | 'minor' | 'patch'>,
    b: Pick<Version, 'major' | 'minor' | 'patch'>,
): number => a.major - b.major || a.minor - b.minor || a.patch - b.patch;

/**
 * The version of `name` the project uses: the installed copy in the project
 * root's `node_modules`, or else the leading version of the declared range.
 */
export const projectVersion = (
    cwd: string,
    name: string,
    declared: string,
): Version | undefined => {
    const installed = readPackageVersion(
        pathToFileURL(join(cwd, 'node_modules', name, 'package.json')),
    );

    return (
        (installed === undefined ? undefined : leadingVersion(installed)) ??
        leadingVersion(declared)
    );
};
