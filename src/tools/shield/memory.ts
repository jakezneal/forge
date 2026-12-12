import { lstatSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { ForgeError } from '../../errors';
import { realFolder } from './detect';
import {
    MEMORY_LOGS,
    MEMORY_RECORDS,
    MEMORY_SCRIPT,
    SHIELD_PACKAGE,
    UPDATE_COMMAND,
} from './package';
import {
    cleanStderr,
    spawnShield,
    stripControl,
    type ShieldRunner,
    type ShieldRunResult,
} from './run';

/** One older log in the memory plan. */
export interface ShieldMemoryLog {
    /** `.memory/decisions.md` or `.memory/pitfalls.md`. */
    path: string;
    /** Entries shield would move into records. */
    move: number;
    /** Entries already in records, which shield would remove from the log. */
    already: number;
    /** Entries shield can't move, which stay in the log. */
    keep: number;
    /** True when shield would delete the log afterwards. */
    deleted: boolean;
    /** Why shield skips the log, such as `it's a symbolic link`. */
    skipped?: string;
}

/** What shield's memory script would do with the older logs, from its dry run. */
export interface ShieldMemoryPlan {
    kind: 'memory';
    /** Every log shield found, in its order. */
    logs: ShieldMemoryLog[];
    /** Entries with no date, which get today's date as their record's date. */
    undated: number;
    /** The date entries with no date get, as `YYYY-MM-DD`. */
    today: string;
    /** shield's `keep` and `skipped` lines, each starting with its log. */
    notes: string[];
    /** Entries to move plus entries already in records, over every log. */
    entries: number;
    /** True when shield would delete any log, even one with nothing to move. */
    destructive: boolean;
}

/** What happened to the older memory logs after an update. */
export interface ShieldMemoryResult {
    /**
     * `moved` after a confirmed write, `pending` when nobody was asked (with
     * `--yes`), `declined` when the answer was no, and `skipped` when Forge
     * didn't look or couldn't read shield's plan (see `reason`).
     */
    action: 'moved' | 'pending' | 'declined' | 'skipped';
    /** Entries to move plus entries already in records. 0 when `skipped`. */
    entries: number;
    /** The records shield wrote, when `moved` and it said. */
    records?: number;
    /**
     * The logs with entries to move, and any other log shield deletes:
     * whether each was (or would be) deleted, and how many entries shield
     * can't move from it (from its plan). When `moved`, `deleted` is read
     * from the files after the write. Empty when `skipped`.
     */
    logs: { path: string; deleted: boolean; keep: number }[];
    /** Why Forge skipped the logs, as a warning to show. Only when `skipped`. */
    reason?: string;
}

/** The parts of the dry run Forge reads, before Forge adds its totals. */
export interface MemoryDryRun {
    logs: ShieldMemoryLog[];
    undated: number;
    /** The date shield gives entries with no date, when any has none. */
    today?: string;
    notes: string[];
    /** True when shield cut its output short with `… N more lines`. */
    cut?: true;
}

/** The parts of `migrate --write`'s output Forge reads. */
export interface MemoryWrite {
    /** From `Wrote N records.`, when that line is there. */
    records?: number;
    /** Each log shield wrote about, and whether it was deleted. */
    logs: { path: string; deleted: boolean }[];
    /** shield's `failed …` lines, made safe to show. */
    failed: string[];
}

const DRY_RUN_HEADER =
    'Dry run: nothing written. Add --write to move these entries.';

const NO_LOGS = 'No older logs.';

const LOG_HEADER = /^(\.memory\/(?:decisions|pitfalls)\.md): (.+)$/;

const SKIPPED = /^skipped, (.+); move its entries by hand$/;

const COUNT = /^(\d+) (to move|already in records|to keep)$/;

const MOVE =
    /^ {2}move \S.*?, (?:(\d{4}-\d{2}-\d{2})|no date so (\d{4}-\d{2}-\d{2})): /;

const CUT = /^… \d+ more lines$/;

const AFTERWARDS: Record<string, boolean> = {
    '  afterwards: the log is deleted': true,
    "  afterwards: the log keeps what can't be moved": false,
};

/** Indented lines Forge accepts but doesn't need. */
const IGNORED = [/^ {2}already in records \S/, /^ {4}summary: /];

const COUNT_KEYS: Record<string, 'move' | 'already' | 'keep'> = {
    'to move': 'move',
    'already in records': 'already',
    'to keep': 'keep',
};

/** The output's lines, without `\r` and without empty lines at the end. */
const outputLines = (stdout: string): string[] => {
    const lines = stdout.split('\n').map((line) => line.replace(/\r$/, ''));

    while (lines.length > 0 && lines.at(-1)?.trim() === '') {
        lines.pop();
    }

    return lines;
};

/** A log header's counts, or undefined when Forge can't read them. */
const readCounts = (
    path: string,
    text: string,
): ShieldMemoryLog | undefined => {
    const log: ShieldMemoryLog = {
        path,
        move: 0,
        already: 0,
        keep: 0,
        deleted: false,
    };
    const skipped = SKIPPED.exec(text);

    if (skipped) {
        return { ...log, skipped: stripControl(skipped[1] ?? '') };
    }

    if (text === 'nothing to move') {
        return log;
    }

    for (const part of text.split(', ')) {
        const match = COUNT.exec(part);
        const key = match ? COUNT_KEYS[match[2] ?? ''] : undefined;

        if (!match || !key) {
            return undefined;
        }

        log[key] = Number(match[1]);
    }

    return log;
};

/**
 * Reads the dry run of shield's `shield-memory.mjs migrate`. `No older
 * logs.` gives no logs. Otherwise the first line must be shield's dry-run
 * line, each log has a header with its counts (or `skipped`), and each item
 * line under it must be one Forge knows. Lines cut short by shield's
 * `… N more lines` are allowed; then a log with no `afterwards` line counts
 * as deleted. Returns undefined for anything else, so Forge never writes
 * from a plan it misread.
 */
export const parseMemoryDryRun = (stdout: string): MemoryDryRun | undefined => {
    const lines = outputLines(stdout);

    if (lines.length === 1 && lines[0] === NO_LOGS) {
        return { logs: [], undated: 0, notes: [] };
    }

    if (lines[0] !== DRY_RUN_HEADER) {
        return undefined;
    }

    const logs: ShieldMemoryLog[] = [];
    const finished = new Set<ShieldMemoryLog>();
    const notes: string[] = [];
    let undated = 0;
    let today: string | undefined;
    let cut = false;
    let current: ShieldMemoryLog | undefined;

    for (const line of lines.slice(1)) {
        if (cut) {
            return undefined;
        }

        if (CUT.test(line)) {
            cut = true;
            continue;
        }

        const header = LOG_HEADER.exec(line);

        if (header) {
            const path = header[1] ?? '';
            const log = readCounts(path, header[2] ?? '');

            if (!log || logs.some((known) => known.path === path)) {
                return undefined;
            }

            logs.push(log);
            current = log;

            if (log.skipped !== undefined) {
                finished.add(log);
                notes.push(stripControl(`${path} ${header[2] ?? ''}`));
            }

            continue;
        }

        if (
            !current ||
            current.skipped !== undefined ||
            finished.has(current)
        ) {
            return undefined;
        }

        if (line.startsWith('  keep ')) {
            notes.push(stripControl(`${current.path} ${line.trim()}`));
            continue;
        }

        const move = MOVE.exec(line);

        if (move) {
            if (move[2] !== undefined) {
                undated += 1;
                today = move[2];
            }

            continue;
        }

        if (Object.hasOwn(AFTERWARDS, line)) {
            current.deleted = AFTERWARDS[line] ?? false;
            finished.add(current);
            continue;
        }

        if (!IGNORED.some((pattern) => pattern.test(line))) {
            return undefined;
        }
    }

    for (const log of logs) {
        if (!finished.has(log)) {
            if (!cut) {
                return undefined;
            }

            // Cut short before its `afterwards` line: assume the worst.
            log.deleted = true;
        }
    }

    return {
        logs,
        undated,
        ...(today !== undefined && { today }),
        notes,
        ...(cut && { cut: true as const }),
    };
};

const WROTE = /^Wrote (\d+) records\.$/;

const DONE: Record<string, boolean> = {
    '  done: the log is deleted': true,
    "  done: the log keeps what can't be moved": false,
};

/**
 * Reads the output of `shield-memory.mjs migrate --write`: the records
 * written (from its first line, when that line is there), whether each log
 * was deleted (from its `done:` line; a log with none wasn't), and its
 * `failed …` lines. shield may cut the output short, so Forge reports each
 * log's fate from the files instead of from `logs`.
 */
export const parseMemoryWrite = (stdout: string): MemoryWrite => {
    const lines = outputLines(stdout);
    const wrote = WROTE.exec(lines[0] ?? '');
    const logs: MemoryWrite['logs'] = [];
    const failed: string[] = [];
    let current: MemoryWrite['logs'][number] | undefined;

    for (const line of lines) {
        const header = LOG_HEADER.exec(line);

        if (header) {
            current = { path: header[1] ?? '', deleted: false };
            logs.push(current);
            continue;
        }

        if (current && Object.hasOwn(DONE, line)) {
            current.deleted = DONE[line] ?? false;
            continue;
        }

        const trimmed = stripControl(line).trim();

        if (trimmed.startsWith('failed ')) {
            failed.push(trimmed);
        }
    }

    return {
        ...(wrote && { records: Number(wrote[1]) }),
        logs,
        failed,
    };
};

/**
 * The most `migrate` and `migrate --write` print, in bytes. shield's own
 * default (25,000) cuts the plan short with about 100 entries, yet the write
 * still moves every log. This raises it, staying below the 1 MiB Forge keeps
 * of each stream, so shield's own `… N more lines` always comes first.
 */
const MEMORY_OUTPUT_BYTES = '1000000';

/**
 * Runs shield's memory script `script` like `spawnShield`, with
 * `SHIELD_MEMORY_MAX_BYTES` set by Forge (whatever the user's environment
 * says) so the script prints its whole plan.
 */
export const spawnMemory = (
    script: string,
    args: string[],
    cwd: string,
): Promise<ShieldRunResult> =>
    spawnShield(script, args, cwd, {
        SHIELD_MEMORY_MAX_BYTES: MEMORY_OUTPUT_BYTES,
    });

const requireFromForge = createRequire(import.meta.url);

/**
 * The full path of the memory script in Forge's own `@jakezneal/shield`
 * (`<package>/.agents/scripts/shield-memory.mjs`), or undefined when the
 * package can't be found or the script there isn't a regular file.
 */
export const memoryScriptPath = (): string | undefined => {
    try {
        const path = join(
            dirname(requireFromForge.resolve(`${SHIELD_PACKAGE}/package.json`)),
            MEMORY_SCRIPT,
        );

        return lstatSync(path).isFile() ? path : undefined;
    } catch {
        return undefined;
    }
};

export const NO_MEMORY_SCRIPT =
    "Forge couldn't find shield's memory script, so it didn't check the older memory logs. Reinstall or update Forge.";

const UNREADABLE_MEMORY_PLAN = `Forge couldn't read shield's plan for the older memory logs, so it moved nothing. To see it yourself, run: node ${MEMORY_SCRIPT} migrate`;

const cutShort = (path: string): string =>
    `Forge didn't move shield's older memory logs: shield's plan was cut short before ${path}, so Forge can't show everything it would change. To see it yourself, run: node ${MEMORY_SCRIPT} migrate`;

const notRealFolder = (path: string): string =>
    `Forge didn't move shield's older memory logs: ${path} isn't a real folder. Make it one, then rerun ${UPDATE_COMMAND}.`;

const MAX_FAILURE_LINES = 40;

/** True when `path` in `cwd` is a regular file, not a symlink. */
const isRegularFile = (cwd: string, path: string): boolean => {
    try {
        return lstatSync(join(cwd, path)).isFile();
    } catch {
        return false;
    }
};

/** True when anything is at `path` in `cwd`, a dangling symlink included. */
const exists = (cwd: string, path: string): boolean => {
    try {
        lstatSync(join(cwd, path));

        return true;
    } catch {
        return false;
    }
};

/**
 * True when shield's memory step applies in `cwd`: shield installed its
 * memory script there (as a regular file; it does only for roles that read
 * records) and an older log exists. Read-only.
 */
export const hasOlderMemoryLogs = (cwd: string): boolean =>
    isRegularFile(cwd, MEMORY_SCRIPT) &&
    MEMORY_LOGS.some((log) => exists(cwd, log));

/**
 * The warning when `.memory` isn't a real folder, or `.memory/records`
 * exists but isn't one. Undefined when both are fine.
 */
const memoryFolderProblem = (cwd: string): string | undefined => {
    if (realFolder(cwd, '.memory') !== 'folder') {
        return notRealFolder('.memory');
    }

    return realFolder(cwd, MEMORY_RECORDS) === 'other'
        ? notRealFolder(MEMORY_RECORDS)
        : undefined;
};

const skipped = (reason: string): ShieldMemoryResult => ({
    action: 'skipped',
    entries: 0,
    logs: [],
    reason,
});

/** Today's local date as `YYYY-MM-DD`. */
const localToday = (): string => {
    const now = new Date();
    const pad = (value: number): string => String(value).padStart(2, '0');

    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

/** Whether a log has entries to move or to remove. */
const hasWork = (log: ShieldMemoryLog): boolean => log.move + log.already > 0;

/**
 * Whether a log is worth naming: it has entries to move or remove, or shield
 * would delete it anyway. shield deletes a log holding only its blank
 * template when it moves the other log's entries.
 */
const isAffected = (log: ShieldMemoryLog): boolean =>
    hasWork(log) || (log.deleted && log.skipped === undefined);

export interface PlanShieldMemoryOptions {
    /** Runs Forge's own copy of shield's memory script. */
    runMemory: ShieldRunner;
}

/**
 * Runs the dry run of shield's memory script in `cwd` and reads it, after
 * checking that `.memory` is a real folder and `.memory/records`, if there,
 * is one too. Changes nothing. Returns undefined when there is nothing to
 * move, and `{ kind: 'skipped', reason }` when Forge won't go on.
 */
export const planShieldMemory = async (
    cwd: string,
    { runMemory }: PlanShieldMemoryOptions,
): Promise<
    ShieldMemoryPlan | { kind: 'skipped'; reason: string } | undefined
> => {
    const problem = memoryFolderProblem(cwd);

    if (problem !== undefined) {
        return { kind: 'skipped', reason: problem };
    }

    let dryRun: MemoryDryRun | undefined;

    try {
        const result = await runMemory(['migrate'], cwd);

        dryRun =
            result.code === 0 ? parseMemoryDryRun(result.stdout) : undefined;
    } catch {
        dryRun = undefined;
    }

    if (dryRun === undefined) {
        return { kind: 'skipped', reason: UNREADABLE_MEMORY_PLAN };
    }

    // A log cut out of the plan would still be moved, and maybe deleted, by
    // the write: never offer a move the plan doesn't show.
    const hidden =
        dryRun.cut === true
            ? MEMORY_LOGS.find(
                  (log) =>
                      exists(cwd, log) &&
                      !dryRun.logs.some(({ path }) => path === log),
              )
            : undefined;

    if (hidden !== undefined) {
        return { kind: 'skipped', reason: cutShort(hidden) };
    }

    const working = dryRun.logs.filter(hasWork);
    const entries = working.reduce(
        (total, log) => total + log.move + log.already,
        0,
    );

    if (entries === 0) {
        return undefined;
    }

    return {
        kind: 'memory',
        logs: dryRun.logs,
        undated: dryRun.undated,
        today: dryRun.today ?? localToday(),
        notes: dryRun.notes,
        entries,
        destructive: dryRun.logs.some((log) => log.deleted),
    };
};

/** The cleaned lines to show when the write fails, at most 40. */
const failureLines = (stdout: string, stderr: string, code: number): string => {
    const failed = parseMemoryWrite(stdout).failed;

    if (failed.length > 0) {
        return failed.slice(0, MAX_FAILURE_LINES).join('\n');
    }

    return cleanStderr(stderr) || `it exited with code ${code}`;
};

export interface ShieldMemoryStepOptions {
    runMemory: ShieldRunner;
    /** Asks before the logs are moved. Without it, nothing is moved. */
    confirm?: (plan: ShieldMemoryPlan) => boolean | Promise<boolean>;
    /** What the update did, for the start of a failure message. */
    outcome: string;
    /**
     * What to add to the end of a failure message, such as the update's
     * kept-files warning, which a rerun wouldn't show again.
     */
    afterFailure?: string;
}

/**
 * Offers to move shield's older memory logs into records in `cwd`, with
 * shield's own script: a dry run, then (only after `confirm` says yes) the
 * write, checking the folders again just before it. After the write, whether
 * each log was deleted is read from the files, not from shield's output.
 * Returns undefined when there is nothing to move. Throws `ForgeError` when
 * the write fails.
 */
export const runShieldMemory = async (
    cwd: string,
    { runMemory, confirm, outcome, afterFailure }: ShieldMemoryStepOptions,
): Promise<ShieldMemoryResult | undefined> => {
    const plan = await planShieldMemory(cwd, { runMemory });

    if (plan === undefined) {
        return undefined;
    }

    if (plan.kind === 'skipped') {
        return skipped(plan.reason);
    }

    const affected = plan.logs.filter(isAffected);
    const summary = {
        entries: plan.entries,
        logs: affected.map(({ path, deleted, keep }) => ({
            path,
            deleted,
            keep,
        })),
    };

    if (!confirm) {
        return { action: 'pending', ...summary };
    }

    if (!(await confirm(plan))) {
        return { action: 'declined', ...summary };
    }

    // The folders may have changed while Forge was asking.
    const problem = memoryFolderProblem(cwd);

    if (problem !== undefined) {
        return skipped(problem);
    }

    let result;

    try {
        result = await runMemory(['migrate', '--write'], cwd);
    } catch (error) {
        result = {
            code: 1,
            stdout: '',
            stderr: error instanceof Error ? error.message : String(error),
        };
    }

    if (result.code !== 0) {
        throw new ForgeError(
            `${outcome}, but moving shield's older memory logs failed part-way:\n${failureLines(result.stdout, result.stderr, result.code)}\nEntries that weren't moved stay in their logs. Check git status, then rerun ${UPDATE_COMMAND}.${afterFailure === undefined ? '' : `\n${afterFailure}`}`,
        );
    }

    const written = parseMemoryWrite(result.stdout);

    // shield may cut its output short, so each log's fate comes from the
    // files: a log shield found that is gone now was deleted.
    return {
        action: 'moved',
        entries: plan.entries,
        ...(written.records !== undefined && { records: written.records }),
        logs: plan.logs
            .filter(
                (log) =>
                    isAffected(log) ||
                    (log.skipped === undefined && !exists(cwd, log.path)),
            )
            .map(({ path, keep }) => ({
                path,
                deleted: !exists(cwd, path),
                keep,
            })),
    };
};
