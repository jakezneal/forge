import { leadingVersion, projectVersion } from '../../project/version';

export interface MajorVersion {
    /** The leading version, without any range operator. */
    version: string;
    major: number;
}

const toMajor = (
    found: { version: string; major: number } | undefined,
): MajorVersion | undefined =>
    found && { version: found.version, major: found.major };

/**
 * The leading version of a version or range, such as `2.0.0` from `^2.0.0`.
 * Ranges it can't read, such as `catalog:`, `workspace:*` or `<3`, give
 * `undefined`.
 */
export const majorVersion = (range: string): MajorVersion | undefined =>
    toMajor(leadingVersion(range));

/**
 * The Prettier version in use: the installed copy in the project root's
 * `node_modules`, or else the leading version of the declared range.
 */
export const prettierVersion = (
    cwd: string,
    declared: string,
): MajorVersion | undefined =>
    toMajor(projectVersion(cwd, 'prettier', declared));
