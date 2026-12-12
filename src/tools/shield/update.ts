import { resolve } from 'node:path';
import { ForgeError } from '../../errors';
import { compareVersions, leadingVersion } from '../../project/version';
import {
    nonFoldersOnPaths,
    symlinkedFiles,
    symlinkedFoldersOnPaths,
} from './detect';
import { readShieldManifest } from './manifest';
import {
    hasOlderMemoryLogs,
    memoryScriptPath,
    NO_MEMORY_SCRIPT,
    runShieldMemory,
    spawnMemory,
    type ShieldMemoryPlan,
    type ShieldMemoryResult,
} from './memory';
import {
    ADD_COMMAND,
    SHIELD_FOLDERS,
    UPDATE_COMMAND,
    type AgentTool,
} from './package';
import {
    listNames,
    refuseFolders,
    refuseNonFolders,
    refuseOldNode,
    refuseSymlinks,
    toolFolders,
    UPDATE_WORDING,
} from './plan';
import { keptWarning } from './report';
import {
    cleanStderr,
    parseUpdateDryRun,
    refusedPaths,
    runShield,
    shieldVersion,
    shieldWarnings,
    type ShieldChange,
    type ShieldRunner,
} from './run';

/** What shield's update would do, from its own dry run. */
export interface ShieldUpdatePlan {
    kind: 'update';
    cwd: string;
    /** The version the manifest records, when Forge can read it. */
    from?: string;
    /** Forge's own `@jakezneal/shield` version. */
    to: string;
    /** The recorded agent tools, in shield's order. */
    tools: AgentTool[];
    /** The recorded role ids, which the update keeps. */
    roles: string[];
    /** The changes shield counted, except edited files it keeps. */
    changes: ShieldChange[];
    /** Edited files shield keeps, writing its version beside each as `<path>.shield-new`. */
    kept: string[];
    /** shield's notes and the notices it doesn't count. */
    notes: string[];
    /** shield's warnings from the dry run, without the `warning:` prefix. */
    warnings: string[];
    /** The number of changes shield counted. */
    count: number;
    /** True when the update removes any file. */
    destructive: boolean;
}

export interface UpdateShieldOptions {
    /** The project root. Defaults to `process.cwd()`. */
    cwd?: string;
    /**
     * Called with shield's update plan before anything changes. Return false
     * to leave everything unchanged.
     */
    confirm?: (plan: ShieldUpdatePlan) => boolean | Promise<boolean>;
    /**
     * Called with shield's plan for the older memory logs, after the update.
     * Return true to move them. Without it, Forge never moves them, and the
     * result says how many entries are waiting.
     */
    confirmMigration?: (plan: ShieldMemoryPlan) => boolean | Promise<boolean>;
    /** Runs shield's installer. Defaults to the installed `@jakezneal/shield`. */
    run?: ShieldRunner;
    /** Runs shield's memory script. Defaults to Forge's own copy of it. */
    runMemory?: ShieldRunner;
    /** Finds Forge's own copy of shield's memory script. */
    memoryScript?: () => string | undefined;
    /** Defaults to `process.versions.node`. */
    nodeVersion?: string;
    /** Defaults to the installed `@jakezneal/shield` version. */
    version?: () => string;
}

export interface UpdateShieldResult {
    action: 'updated' | 'up-to-date' | 'declined';
    /** The version the manifest recorded, when Forge could read it. */
    from?: string;
    /** Forge's own `@jakezneal/shield` version. */
    to: string;
    tools: AgentTool[];
    roles: string[];
    /** The number of changes shield planned. 0 when `up-to-date`. */
    count: number;
    /** Edited files shield kept, each with a `<path>.shield-new` beside it. */
    kept: string[];
    /**
     * shield's warnings, without the `warning:` prefix: from the real run
     * when `updated`, from the dry run when `up-to-date`.
     */
    warnings: string[];
    /** What happened to shield's older memory logs, when there were any. */
    memory?: ShieldMemoryResult;
}

const NOT_INSTALLED = `shield isn't set up here, so there's nothing to update. To set it up, run: ${ADD_COMMAND}`;

const UNREADABLE_UPDATE_PLAN =
    "Forge couldn't read shield's update plan, so nothing was changed. Update Forge, or run shield yourself: npx @jakezneal/shield --here --update";

/** shield's update arguments. Never `--force`, `--roles`, `--tools`, `--add-roles` or `--uninstall`. */
const updateArgs = (cwd: string, dryRun: boolean): string[] => [
    '--project',
    cwd,
    '--update',
    ...(dryRun ? ['--dry-run'] : []),
];

/**
 * Stops when `links` (planned files found to be symlinks) isn't empty:
 * shield's update writes through a file it recorded as its own. Throws
 * `ForgeError` naming each one; changes nothing.
 */
const refuseSymlinkedFiles = (links: string[]): void => {
    if (links.length === 0) {
        return;
    }

    const one = links.length === 1;

    throw new ForgeError(
        `Forge won't update shield through a symlink, and nothing was changed: ${listNames(links)} ${one ? 'is a symlink' : 'are symlinks'}, and shield would write through ${one ? 'it' : 'them'}. Make ${one ? 'it a regular file' : 'them regular files'}, then rerun ${UPDATE_COMMAND}.`,
    );
};

/** What the update did, as the start of a sentence. */
export const updateOutcome = ({
    action,
    from,
    to,
}: Pick<UpdateShieldResult, 'action' | 'from' | 'to'>): string =>
    action === 'up-to-date'
        ? `shield ${to} is up to date`
        : `Updated shield ${from ?? 'from an unknown version'} to ${to}`;

export interface PlanShieldUpdateOptions {
    run: ShieldRunner;
    nodeVersion: string;
    version: () => string;
}

type UpToDate = Pick<
    ShieldUpdatePlan,
    'from' | 'to' | 'tools' | 'roles' | 'warnings'
> & { kind: 'up-to-date' };

/**
 * Works out what shield's update would do in `cwd`, with shield's own dry
 * run. Changes nothing. In order, it stops (with `ForgeError`) when shield
 * isn't set up, when the project records a newer shield than Forge's, when
 * Node is too old, and when `.agents`, `.memory`, `.skills` or a recorded
 * tool's folder is a symlink or isn't a folder. After the dry run it stops
 * when any existing folder on the way to a planned path is a symlink or
 * isn't a folder, or a planned path is itself a symlink. Planned paths are
 * each counted change's path, plus `<path>.shield-new` for each kept file.
 */
export const planShieldUpdate = async (
    cwd: string,
    { run, nodeVersion, version }: PlanShieldUpdateOptions,
): Promise<ShieldUpdatePlan | UpToDate> => {
    const header = readShieldManifest(cwd);

    if (!header) {
        throw new ForgeError(NOT_INSTALLED);
    }

    const to = version();
    const recorded =
        header.version === undefined
            ? undefined
            : leadingVersion(header.version);
    const bundled = leadingVersion(to);

    if (recorded && bundled && compareVersions(recorded, bundled) > 0) {
        throw new ForgeError(
            `This project has shield ${header.version}, newer than the shield ${to} this Forge includes, so nothing was changed. Update Forge, then rerun: npx @jakezneal/forge@latest update shield`,
        );
    }

    refuseOldNode(nodeVersion);
    refuseFolders(
        cwd,
        [...SHIELD_FOLDERS, ...toolFolders(header.tools)],
        UPDATE_WORDING,
    );

    const result = await run(updateArgs(cwd, true), cwd);

    if (result.code !== 0) {
        refuseSymlinks(
            symlinkedFoldersOnPaths(cwd, refusedPaths(result.stderr)),
            UPDATE_WORDING,
        );

        const reason =
            cleanStderr(result.stderr) || `it exited with code ${result.code}`;

        throw new ForgeError(
            `shield stopped, and nothing was changed:\n${reason}`,
        );
    }

    const dryRun = parseUpdateDryRun(result.stdout);

    if (dryRun === undefined) {
        throw new ForgeError(UNREADABLE_UPDATE_PLAN);
    }

    const recordedHeader = {
        ...(header.version !== undefined && { from: header.version }),
        to,
        tools: header.tools,
        roles: header.roles,
        warnings: shieldWarnings(result.stderr),
    };

    if (dryRun === 'up-to-date') {
        return { kind: 'up-to-date', ...recordedHeader };
    }

    const planned = [
        ...dryRun.changes.map(({ path }) => path),
        ...dryRun.kept.flatMap((path) => [path, `${path}.shield-new`]),
    ];

    refuseSymlinks(symlinkedFoldersOnPaths(cwd, planned), UPDATE_WORDING);
    refuseNonFolders(nonFoldersOnPaths(cwd, planned), UPDATE_WORDING);
    refuseSymlinkedFiles(symlinkedFiles(cwd, planned));

    return {
        kind: 'update',
        cwd,
        ...recordedHeader,
        changes: dryRun.changes,
        kept: dryRun.kept,
        notes: dryRun.notes,
        count: dryRun.count,
        destructive: dryRun.changes.some(({ label }) => label === 'removed'),
    };
};

/**
 * Updates the shield agent team in the project at `cwd` to the version
 * Forge includes, by running shield's own `--update`: a dry run first, then
 * (after `confirm`, if given) the real update. shield does every write and
 * keeps the roles and tools its manifest records; Forge never passes
 * `--force`, so files you edited are kept, with shield's new version beside
 * each as `<file>.shield-new`. See `planShieldUpdate` for when Forge stops
 * with nothing changed.
 *
 * Then, when shield is current and installed its memory script here, and
 * an older `.memory/decisions.md` or `.memory/pitfalls.md` exists, Forge
 * runs its own copy of that script's `migrate` dry run. Only when
 * `confirmMigration` says yes does it run `migrate --write`. A memory plan
 * Forge can't read or won't act on is a warning in the result, not an
 * error; a failed write throws `ForgeError`.
 *
 * Prints nothing; the result says what happened.
 */
export const updateShield = async ({
    cwd = process.cwd(),
    confirm,
    confirmMigration,
    run = runShield,
    runMemory,
    memoryScript = memoryScriptPath,
    nodeVersion = process.versions.node,
    version = shieldVersion,
}: UpdateShieldOptions = {}): Promise<UpdateShieldResult> => {
    const root = resolve(cwd);
    const plan = await planShieldUpdate(root, { run, nodeVersion, version });
    const summary = {
        ...(plan.from !== undefined && { from: plan.from }),
        to: plan.to,
        tools: [...plan.tools],
        roles: [...plan.roles],
    };
    let result: UpdateShieldResult;

    if (plan.kind === 'up-to-date') {
        result = {
            action: 'up-to-date',
            ...summary,
            count: 0,
            kept: [],
            warnings: plan.warnings,
        };
    } else {
        const counted = { count: plan.count, kept: [...plan.kept] };

        if (confirm && !(await confirm(plan))) {
            return { action: 'declined', ...summary, ...counted, warnings: [] };
        }

        const update = await run(updateArgs(root, false), root);

        if (update.code !== 0) {
            const reason =
                cleanStderr(update.stderr) ||
                `it exited with code ${update.code}`;

            // shield's own message usually ends with a full stop already.
            const sentence = reason.endsWith('.') ? reason : `${reason}.`;

            throw new ForgeError(
                `shield failed: ${sentence} It may have changed some files; check git status.`,
            );
        }

        result = {
            action: 'updated',
            ...summary,
            ...counted,
            warnings: shieldWarnings(update.stderr),
        };
    }

    if (!hasOlderMemoryLogs(root)) {
        return result;
    }

    const script = memoryScript();

    if (script === undefined) {
        return {
            ...result,
            memory: {
                action: 'skipped',
                entries: 0,
                logs: [],
                reason: NO_MEMORY_SCRIPT,
            },
        };
    }

    const memory = await runShieldMemory(root, {
        runMemory: runMemory ?? ((args, at) => spawnMemory(script, args, at)),
        ...(confirmMigration && { confirm: confirmMigration }),
        outcome: updateOutcome(result),
        // A rerun is up to date and wouldn't show the kept files again.
        ...(result.kept.length > 0 && {
            afterFailure: keptWarning(result.kept),
        }),
    });

    return memory === undefined ? result : { ...result, memory };
};
