import {
    closeSync,
    constants,
    fstatSync,
    lstatSync,
    openSync,
    readFileSync,
    type Stats,
} from 'node:fs';
import { join } from 'node:path';
import { ForgeError } from '../../errors';
import { AGENT_TOOLS, MANIFEST_FILE, type AgentTool } from './package';
import { refuseFolders, UPDATE_WORDING } from './plan';

/** What `.agents/shield.manifest` records in its header, made safe to show. */
export interface ShieldManifestHeader {
    /** The recorded version, only when it reads as `x.y.z` (or with a pre-release). */
    version?: string;
    /** The recorded agent tools, in shield's order. All three when none is. */
    tools: AgentTool[];
    /** The recorded role ids that look like ids, at most 40. */
    roles: string[];
}

/** shield writes a few kilobytes; anything this large isn't its manifest. */
const MAX_MANIFEST_BYTES = 1_048_576;

const MAX_ROLES = 40;

/** Longer than this, a recorded version isn't one shield wrote. */
const MAX_VERSION_LENGTH = 64;

const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

const ROLE_ID = /^[a-z][a-z0-9-]*$/;

const CANT_READ = `Forge can't read ${MANIFEST_FILE}, so nothing was changed. Check that .agents is a folder and the manifest is a file you can read.`;

const refuse = (problem: string): ForgeError =>
    new ForgeError(
        `Forge can't update shield, and nothing was changed: ${MANIFEST_FILE} ${problem}, then rerun forge update shield.`,
    );

const isMissing = (error: unknown): boolean =>
    error instanceof Error && 'code' in error && error.code === 'ENOENT';

/** Throws the refusal for a manifest that isn't a small regular file. */
const checkStats = (stats: Stats): void => {
    if (stats.isSymbolicLink()) {
        throw new ForgeError(
            `Forge won't update shield through a symlink, and nothing was changed: ${MANIFEST_FILE} is a symlink, and shield would write through it. Make it a regular file, then rerun forge update shield.`,
        );
    }

    if (!stats.isFile()) {
        throw refuse("isn't a regular file. Make it the file shield wrote");
    }

    if (stats.size > MAX_MANIFEST_BYTES) {
        throw refuse(
            "is larger than 1 MiB, so shield didn't write it. Check the file",
        );
    }
};

/** Reads the manifest without following a link, checking it again once open. */
const readManifestText = (path: string): string => {
    let fd: number | undefined;

    try {
        fd = openSync(
            path,
            constants.O_RDONLY |
                (constants.O_NOFOLLOW ?? 0) |
                (constants.O_NONBLOCK ?? 0),
        );
    } catch {
        throw new ForgeError(CANT_READ);
    }

    try {
        checkStats(fstatSync(fd));

        return readFileSync(fd, 'utf-8');
    } catch (error) {
        throw error instanceof ForgeError ? error : new ForgeError(CANT_READ);
    } finally {
        closeSync(fd);
    }
};

/** The rest of the first line starting with `prefix`, as shield reads it. */
const headerValue = (lines: string[], prefix: string): string =>
    lines.find((line) => line.startsWith(prefix))?.slice(prefix.length) ?? '';

/**
 * Reads the header of `.agents/shield.manifest` in `cwd`: the version on
 * its first line (`# shield <version>`), then the first `# tools: ` and
 * `# roles: ` lines, as shield's own `manifest.js` reads them. Read-only.
 *
 * Returns undefined when there is no manifest. Throws `ForgeError`, with
 * nothing changed, when `.agents` is a symlink or isn't a folder, or the
 * manifest is a symlink, isn't a regular file, is over 1 MiB, or can't be
 * read.
 *
 * Every value is untrusted text, so only safe ones are kept: a version that
 * reads as `x.y.z` (optionally with a pre-release), the three agent tools
 * shield knows (all three when none is recorded, as shield does), and role
 * ids that look like ids, at most 40.
 */
export const readShieldManifest = (
    cwd: string,
): ShieldManifestHeader | undefined => {
    refuseFolders(cwd, ['.agents'], UPDATE_WORDING);

    const path = join(cwd, MANIFEST_FILE);
    let stats: Stats;

    try {
        stats = lstatSync(path);
    } catch (error) {
        if (isMissing(error)) {
            return undefined;
        }

        throw new ForgeError(CANT_READ);
    }

    checkStats(stats);

    const lines = readManifestText(path).split('\n');
    const first = lines[0] ?? '';
    const recorded = first.startsWith('# shield ')
        ? first.slice('# shield '.length)
        : '';
    const listed = headerValue(lines, '# tools: ').split(/\s+/);
    const tools = AGENT_TOOLS.filter((tool) => listed.includes(tool));
    const roles = [
        ...new Set(
            headerValue(lines, '# roles: ')
                .split(/\s+/)
                .filter((role) => ROLE_ID.test(role)),
        ),
    ].slice(0, MAX_ROLES);

    return {
        ...(recorded.length <= MAX_VERSION_LENGTH &&
            VERSION.test(recorded) && { version: recorded }),
        tools: tools.length > 0 ? tools : [...AGENT_TOOLS],
        roles,
    };
};
