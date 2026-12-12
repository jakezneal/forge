import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { ForgeError } from '../../errors';
import { SHIELD_PACKAGE } from './package';

export interface ShieldRunResult {
    code: number;
    stdout: string;
    stderr: string;
}

/**
 * Runs shield's installer once with `args` in `cwd`. Resolves with its exit
 * code and output, whatever the code; rejects only when it can't start.
 */
export type ShieldRunner = (
    args: string[],
    cwd: string,
) => Promise<ShieldRunResult>;

/** A role group in shield's catalogue, with its roles' names in order. */
export interface ShieldGroup {
    id: string;
    name: string;
    roles: string[];
}

export interface ShieldChange {
    /** shield's label, such as `added`, `created` or `updated`. */
    label: string;
    /** Relative to the project root. */
    path: string;
}

export interface ShieldDryRun {
    changes: ShieldChange[];
    notes: string[];
    /** The count from shield's last line. */
    count: number;
}

/** The most of each output stream Forge keeps, in bytes. */
const MAX_OUTPUT = 1_048_576;

const MAX_STDERR_LINES = 40;

const PACKAGE_BROKEN = `Forge couldn't find shield's installer (${SHIELD_PACKAGE}). Reinstall or update Forge.`;

const CATALOGUE_UNREADABLE =
    "Forge couldn't read shield's role catalogue. Update Forge.";

const requireFromForge = createRequire(import.meta.url);

/** ANSI escape sequences: CSI, OSC (ended by BEL or ST) and two-byte escapes. */
const ANSI =
    // oxlint-disable-next-line no-control-regex -- matching control characters is the point
    /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|\u001b[@-_]/g;

/** C0 and C1 controls except `\n`, and the marks that reorder text. */
const CONTROL =
    // oxlint-disable-next-line no-control-regex -- matching control characters is the point
    /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** Text safe to print: no escape sequences, controls (but `\n`) or bidi marks. */
export const stripControl = (text: string): string =>
    text.replace(ANSI, '').replace(CONTROL, '');

/**
 * Starts `bin` with Forge's own Node in `cwd`, without a shell and with no
 * stdin, so shield never prompts. `SHIELD_INTERACTIVE` and
 * `SHIELD_MEMORY_MAX_BYTES` (which changes how much shield's memory script
 * prints) are removed from its environment, then the variables in `set` are
 * added. Keeps the first 1 MiB of stdout and of stderr and reads and drops
 * the rest, so shield never blocks on a full pipe.
 */
export const spawnShield = (
    bin: string,
    args: string[],
    cwd: string,
    set: Record<string, string> = {},
): Promise<ShieldRunResult> =>
    new Promise((resolvePromise, reject) => {
        const env = { ...process.env };

        delete env.SHIELD_INTERACTIVE;
        delete env.SHIELD_MEMORY_MAX_BYTES;
        Object.assign(env, set);

        const child = spawn(process.execPath, [bin, ...args], {
            cwd,
            env,
            stdio: ['ignore', 'pipe', 'pipe'],
            shell: false,
        });

        const collect = (stream: Readable): (() => string) => {
            const chunks: Buffer[] = [];
            let bytes = 0;

            stream.on('data', (chunk: Buffer) => {
                if (bytes < MAX_OUTPUT) {
                    const kept = chunk.subarray(0, MAX_OUTPUT - bytes);

                    chunks.push(kept);
                    bytes += kept.length;
                }
            });

            return () => Buffer.concat(chunks).toString('utf-8');
        };

        const stdout = collect(child.stdout);
        const stderr = collect(child.stderr);

        child.on('error', (error) => {
            reject(
                new ForgeError(`Forge couldn't start shield: ${error.message}`),
            );
        });

        child.on('close', (code) => {
            // A child stopped by a signal has no code: count it as a failure.
            resolvePromise({
                code: code ?? 1,
                stdout: stdout(),
                stderr: stderr(),
            });
        });
    });

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

const readJsonFile = (path: string): unknown => {
    try {
        return JSON.parse(readFileSync(path, 'utf-8')) as unknown;
    } catch {
        throw new ForgeError(PACKAGE_BROKEN);
    }
};

/** The bin's path from `bin` (a string, or an object with `shield`), inside `root`. */
const binPath = (root: string, bin: unknown): string => {
    const name =
        typeof bin === 'string'
            ? bin
            : isRecord(bin) && typeof bin.shield === 'string'
              ? bin.shield
              : '';
    const full = resolve(root, name);
    const inside = relative(root, full);

    if (
        name === '' ||
        isAbsolute(name) ||
        inside === '' ||
        inside === '..' ||
        inside.startsWith(`..${sep}`) ||
        isAbsolute(inside)
    ) {
        throw new ForgeError(PACKAGE_BROKEN);
    }

    return full;
};

/**
 * Reads shield's bin (as a full path inside the package) and version from
 * its `package.json` at `path`. Throws `ForgeError` if either is unusable.
 */
export const readShieldPackage = (
    path: string,
): { bin: string; version: string } => {
    const manifest = readJsonFile(path);

    if (!isRecord(manifest)) {
        throw new ForgeError(PACKAGE_BROKEN);
    }

    const bin = binPath(dirname(path), manifest.bin);
    const { version } = manifest;

    if (typeof version !== 'string' || !SEMVER.test(version)) {
        throw new ForgeError(PACKAGE_BROKEN);
    }

    return { bin, version };
};

const resolveFromForge = (specifier: string): string => {
    try {
        return requireFromForge.resolve(specifier);
    } catch {
        throw new ForgeError(PACKAGE_BROKEN);
    }
};

const shieldPackage = (): { bin: string; version: string } =>
    readShieldPackage(resolveFromForge(`${SHIELD_PACKAGE}/package.json`));

/** The full path of the installed `@jakezneal/shield` bin. */
export const resolveShieldBin = (): string => shieldPackage().bin;

/** The installed `@jakezneal/shield` version. */
export const shieldVersion = (): string => shieldPackage().version;

/** Runs the installed `@jakezneal/shield` bin. */
export const runShield: ShieldRunner = async (args, cwd) =>
    spawnShield(resolveShieldBin(), args, cwd);

const ID = /^[a-z][a-z0-9-]*$/;
const NAME = /^[ -~]{1,60}$/;

const isId = (value: unknown): value is string =>
    typeof value === 'string' && ID.test(value);

const isName = (value: unknown): value is string =>
    typeof value === 'string' && NAME.test(value);

const unreadable = (): ForgeError => new ForgeError(CATALOGUE_UNREADABLE);

/**
 * Checks shield's `@jakezneal/shield/catalogue` module and returns its
 * `groups` export in order, each with its roles' names in order. Ids become
 * command-line arguments and names are printed, so both are checked
 * strictly, and every role must belong to the group that lists it. Throws
 * `ForgeError` when anything is off.
 */
export const readShieldCatalogue = (module: unknown): ShieldGroup[] => {
    const entries = isRecord(module) ? module.groups : undefined;

    if (!Array.isArray(entries) || entries.length === 0) {
        throw unreadable();
    }

    const groups: ShieldGroup[] = [];

    for (const group of entries as unknown[]) {
        if (
            !isRecord(group) ||
            !isId(group.id) ||
            !isName(group.name) ||
            !Array.isArray(group.roles) ||
            groups.some(({ id }) => id === group.id)
        ) {
            throw unreadable();
        }

        const roles: string[] = [];

        for (const role of group.roles as unknown[]) {
            if (
                !isRecord(role) ||
                role.group !== group.id ||
                !isId(role.id) ||
                !isName(role.name) ||
                !Array.isArray(role.requires) ||
                !(role.requires as unknown[]).every(isId)
            ) {
                throw unreadable();
            }

            roles.push(role.name);
        }

        groups.push({ id: group.id, name: group.name, roles });
    }

    return groups;
};

/** Loads the installed `@jakezneal/shield` role catalogue (`./catalogue`). */
export const loadShieldCatalogue = async (): Promise<ShieldGroup[]> => {
    let module: unknown;

    try {
        const path = requireFromForge.resolve(`${SHIELD_PACKAGE}/catalogue`);

        module = (await import(pathToFileURL(path).href)) as unknown;
    } catch {
        throw unreadable();
    }

    return readShieldCatalogue(module);
};

const CHANGE = /^ {2}(\S+) +(.+)$/;
const SUMMARY = /^Dry run complete: (\d+) change\(s\) would be made\.$/;
const UP_TO_DATE = 'Already up to date.';

/**
 * Reads the changes, notes and count from shield's `--dry-run` stdout.
 * Returns `'up-to-date'` for `Already up to date.`, and undefined when the
 * last non-empty line is neither that nor the dry-run summary. Labels other
 * than `note` are kept as they are, so a new label still shows.
 */
export const parseDryRun = (
    stdout: string,
): ShieldDryRun | 'up-to-date' | undefined => {
    const lines = stdout.split('\n').map((line) => line.replace(/\r$/, ''));
    const last = lines
        .filter((line) => line.trim() !== '')
        .at(-1)
        ?.trimEnd();

    if (last === UP_TO_DATE) {
        return 'up-to-date';
    }

    const summary = last === undefined ? null : SUMMARY.exec(last);

    if (!summary) {
        return undefined;
    }

    const changes: ShieldChange[] = [];
    const notes: string[] = [];

    for (const line of lines) {
        const match = CHANGE.exec(line);

        if (!match) {
            continue;
        }

        const label = stripControl(match[1] ?? '');
        const text = stripControl(match[2] ?? '').trim();

        if (label === '' || text === '') {
            continue;
        }

        if (label === 'note') {
            notes.push(text);
        } else {
            changes.push({ label, path: text });
        }
    }

    return { changes, notes, count: Number(summary[1]) };
};

export interface ShieldUpdateDryRun {
    /** The changes shield counted, except edited files it keeps. */
    changes: ShieldChange[];
    /**
     * Edited files shield keeps, writing its new version beside each as
     * `<path>.shield-new`.
     */
    kept: string[];
    /** `note` lines, and notices shield doesn't count (such as other `kept` lines). */
    notes: string[];
    /** The count from shield's last line. */
    count: number;
}

/** The detail shield gives an edited file it keeps, before the copy's path. */
const KEPT_EDIT = 'you edited it; new version in ';

/** Labels shield prints without counting a change. */
const NOTICES = new Set(['note', 'skipped']);

/**
 * Reads shield's `--update --dry-run` stdout. Uses the same last-line rules
 * as `parseDryRun`: `'up-to-date'` for `Already up to date.`, the summary's
 * count, or undefined. Each indented line is a label, a path (its first
 * word) and an optional detail in brackets. `kept` lines for files you
 * edited become `kept`; other `kept`, `skipped` and `note` lines become
 * notes; every other label is a change, kept as it is so a new label still
 * shows. Control characters are removed.
 */
export const parseUpdateDryRun = (
    stdout: string,
): ShieldUpdateDryRun | 'up-to-date' | undefined => {
    const lines = stdout.split('\n').map((line) => line.replace(/\r$/, ''));
    const last = lines
        .filter((line) => line.trim() !== '')
        .at(-1)
        ?.trimEnd();

    if (last === UP_TO_DATE) {
        return 'up-to-date';
    }

    const summary = last === undefined ? null : SUMMARY.exec(last);

    if (!summary) {
        return undefined;
    }

    const changes: ShieldChange[] = [];
    const kept: string[] = [];
    const notes: string[] = [];

    for (const line of lines) {
        const match = CHANGE.exec(line);

        if (!match) {
            continue;
        }

        const label = stripControl(match[1] ?? '');
        const text = stripControl(match[2] ?? '').trim();
        const path = text.split(/\s+/)[0] ?? '';
        const detail = /^\((.*)\)$/.exec(text.slice(path.length).trim())?.[1];

        if (label === '' || text === '') {
            continue;
        }

        if (label === 'note') {
            notes.push(text);
        } else if (label === 'kept' && detail?.startsWith(KEPT_EDIT)) {
            kept.push(path);
        } else if (label === 'kept' || NOTICES.has(label)) {
            notes.push(`${label} ${text}`);
        } else {
            changes.push({ label, path });
        }
    }

    return { changes, kept, notes, count: Number(summary[1]) };
};

const WARNING = 'warning:';

/**
 * shield's warnings from its stderr: each line that starts `warning:`, made
 * safe to show as in `cleanStderr`, without that prefix, and at most 40.
 * shield prints them even when it succeeds, for things it left alone.
 */
export const shieldWarnings = (text: string): string[] =>
    stripControl(text)
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.startsWith(WARNING))
        .map((line) => line.slice(WARNING.length).trim())
        .filter((line) => line !== '')
        .slice(0, MAX_STDERR_LINES);

/**
 * shield's stderr made safe to show: escape sequences, control characters
 * (except `\n`) and bidi marks removed, trimmed, and capped at 40 lines
 * (the first 38, a count of the lines left out, then the last, which holds
 * shield's `error:` line).
 */
export const cleanStderr = (text: string): string => {
    const lines = stripControl(text).trim().split('\n');

    if (lines.length <= MAX_STDERR_LINES) {
        return lines.join('\n');
    }

    const kept = MAX_STDERR_LINES - 2;

    return [
        ...lines.slice(0, kept),
        `(${lines.length - kept - 1} more lines)`,
        lines.at(-1),
    ].join('\n');
};

/** A line in one of shield's refusal lists: two spaces, then a path. */
const LISTED_PATH = /^ {2}(\S.*)$/;

/**
 * The paths shield names when it refuses, from its stderr: each of its
 * lists (files in the way, dangling symlinks, folders where a file goes)
 * puts one path per line, indented by two spaces. Control characters are
 * removed, as in `cleanStderr`, and so is trailing space.
 */
export const refusedPaths = (text: string): string[] =>
    stripControl(text)
        .split('\n')
        .map((line) => LISTED_PATH.exec(line.trimEnd())?.[1])
        .filter((path) => path !== undefined);
