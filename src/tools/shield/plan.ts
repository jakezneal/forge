import { ForgeError } from '../../errors';
import {
    detectAgentTools,
    isShieldInstalled,
    nodeAtLeast,
    nonFolders,
    nonFoldersOnPaths,
    symlinkedFolders,
    symlinkedFoldersOnPaths,
} from './detect';
import {
    ADD_COMMAND,
    AGENT_TOOL_FOLDERS,
    AGENT_TOOLS,
    DEFAULT_GROUPS,
    FORCE_COMMAND,
    SHIELD_FOLDERS,
    SHIELD_MIN_NODE,
    UPDATE_COMMAND,
    type AgentTool,
} from './package';
import {
    cleanStderr,
    parseDryRun,
    refusedPaths,
    shieldWarnings,
    type ShieldChange,
    type ShieldGroup,
    type ShieldRunner,
} from './run';

/** Asks which role groups to install, given shield's catalogue. Returns ids. */
export type ChooseShieldGroups = (
    groups: ShieldGroup[],
) => string[] | Promise<string[]>;

/** Asks which agent tools to set up, given the ones Forge detected. */
export type ChooseShieldTools = (
    detected: AgentTool[],
) => string[] | Promise<string[]>;

/** What shield would do, from its own dry run. */
export interface ShieldPlan {
    kind: 'install';
    cwd: string;
    /** The installed `@jakezneal/shield` version. */
    version: string;
    /** In catalogue order. */
    groups: { id: string; name: string }[];
    /** In shield's order: claude, codex, cursor. */
    tools: AgentTool[];
    changes: ShieldChange[];
    notes: string[];
    /** shield's warnings from the dry run, without the `warning:` prefix. */
    warnings: string[];
    /** The number of changes shield counted. */
    count: number;
    /** Always false: shield is never run with `--force`. */
    destructive: false;
}

export interface PlanShieldOptions {
    chooseGroups?: ChooseShieldGroups;
    chooseTools?: ChooseShieldTools;
    run: ShieldRunner;
    /** Loads shield's catalogue. Called only with `chooseGroups`. */
    catalogue: () => Promise<ShieldGroup[]>;
    /** The running Node.js version, such as `process.versions.node`. */
    nodeVersion: string;
    /** The installed `@jakezneal/shield` version. */
    version: () => string;
}

const UNREADABLE_PLAN =
    "Forge couldn't read shield's plan, so nothing was changed. Update Forge, or run shield yourself: npx @jakezneal/shield --here";

const FORCE_ADVICE = `Forge never passes --force to shield. To let shield back up and replace them, run: ${FORCE_COMMAND}`;

/**
 * A line to add after shield's message when it suggests `--force`, which
 * Forge never passes, so rerunning Forge with `--force` changes nothing.
 * Empty otherwise.
 */
export const forceAdvice = (reason: string): string =>
    reason.includes('--force') ? `\n${FORCE_ADVICE}` : '';

/** How a refusal names what Forge was doing, and the command to rerun. */
export interface RefusalWording {
    verb: 'set up' | 'update';
    command: typeof ADD_COMMAND | typeof UPDATE_COMMAND;
}

/** The wording for `forge add shield`. */
export const SET_UP_WORDING: RefusalWording = {
    verb: 'set up',
    command: ADD_COMMAND,
};

/** The wording for `forge update shield`. */
export const UPDATE_WORDING: RefusalWording = {
    verb: 'update',
    command: UPDATE_COMMAND,
};

/** `a`, `a and b`, or `a, b and c`. */
export const listNames = (names: string[]): string =>
    names.length === 1
        ? (names[0] ?? '')
        : `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`;

/**
 * Stops when `links` (folders found to be symlinks) isn't empty: shield
 * would follow them and write wherever they point, outside the project
 * perhaps. Throws `ForgeError` naming each one; changes nothing.
 */
export const refuseSymlinks = (
    links: string[],
    { verb, command }: RefusalWording = SET_UP_WORDING,
): void => {
    if (links.length === 0) {
        return;
    }

    const one = links.length === 1;

    throw new ForgeError(
        `Forge won't ${verb} shield through a symlink, and nothing was changed: ${listNames(links)} ${one ? 'is a symlink' : 'are symlinks'}, and shield would write into whatever ${one ? 'it points' : 'they point'} to. Make ${one ? 'it a real folder' : 'them real folders'}, then rerun ${command}.`,
    );
};

/**
 * Stops when `names` (paths found where shield needs a folder, such as a
 * plain file called `.codex`) isn't empty: shield's dry run doesn't notice
 * them, and its real run would fail part-way. Throws `ForgeError` naming
 * each one; changes nothing.
 */
export const refuseNonFolders = (
    names: string[],
    { verb, command }: RefusalWording = SET_UP_WORDING,
): void => {
    if (names.length === 0) {
        return;
    }

    const one = names.length === 1;

    throw new ForgeError(
        `Forge can't ${verb} shield, and nothing was changed: ${listNames(names)} ${one ? "should be a folder, but it isn't" : "should be folders, but they aren't"}, and shield writes files inside ${one ? 'it' : 'them'}. Move ${one ? 'it' : 'them'} aside, then rerun ${command}.`,
    );
};

/**
 * Stops if any of `names` in `cwd` is a symlink (first) or exists but isn't
 * a folder. Changes nothing.
 */
export const refuseFolders = (
    cwd: string,
    names: string[],
    wording: RefusalWording = SET_UP_WORDING,
): void => {
    refuseSymlinks(symlinkedFolders(cwd, names), wording);
    refuseNonFolders(nonFolders(cwd, names), wording);
};

/** Stops when Node `nodeVersion` is older than shield needs. */
export const refuseOldNode = (nodeVersion: string): void => {
    if (!nodeAtLeast(nodeVersion, SHIELD_MIN_NODE)) {
        throw new ForgeError(
            `shield needs Node.js ${SHIELD_MIN_NODE} or later; this is Node ${nodeVersion}.`,
        );
    }
};

/** The folders of the given agent tools, such as `.claude`. */
export const toolFolders = (tools: readonly AgentTool[]): string[] =>
    tools.map((tool) => AGENT_TOOL_FOLDERS[tool]);

/**
 * shield's arguments for an install. Forge never passes `--force`,
 * `--uninstall` or `--add-roles`, and `addShield` never passes `--update`
 * (`updateShield` builds its own arguments).
 */
export const shieldArgs = (
    cwd: string,
    groups: string[],
    tools: AgentTool[],
    dryRun: boolean,
): string[] => [
    '--project',
    cwd,
    '--roles',
    groups.join(','),
    '--tools',
    tools.join(','),
    ...(dryRun ? ['--dry-run'] : []),
];

/** The chosen groups, in catalogue order. Ids not in the catalogue are dropped. */
const chosenGroups = async (
    catalogue: () => Promise<ShieldGroup[]>,
    choose: ChooseShieldGroups,
): Promise<{ id: string; name: string }[]> => {
    const groups = await catalogue();
    const answer = await choose(groups);
    const chosen = groups
        .filter(({ id }) => answer.includes(id))
        .map(({ id, name }) => ({ id, name }));

    if (chosen.length === 0) {
        throw new ForgeError('Choose at least one shield role group.');
    }

    return chosen;
};

/** The chosen tools, in shield's order. Unknown ids are dropped. */
const chosenTools = async (
    detected: AgentTool[],
    choose: ChooseShieldTools,
): Promise<AgentTool[]> => {
    const answer = await choose(detected);
    const chosen = AGENT_TOOLS.filter((tool) => answer.includes(tool));

    if (chosen.length === 0) {
        throw new ForgeError('Choose at least one agent tool.');
    }

    return chosen;
};

/**
 * Works out what shield would do in `cwd`: checks it isn't installed and
 * Node is new enough, asks (if asked to) which groups and tools, then runs
 * shield's own dry run. Changes nothing.
 *
 * Throws `ForgeError` if a folder shield would write through is a symlink,
 * or if something where shield needs a folder isn't one (such as a plain
 * file called `.codex`). Before the dry run it checks `.agents`, `.memory`,
 * `.skills` and the chosen tools' folders (`.claude`, `.codex`, `.cursor`).
 * After it, it checks every existing part on the way to each file in
 * shield's plan, such as `.claude/skills`. When shield's dry run refuses, it
 * checks the paths shield lists for symlinked folders before passing on
 * shield's message. The planned files themselves aren't checked.
 *
 * Returns `{ kind: 'already' }` when shield is already set up, and throws
 * `ForgeError` for any other reason Forge must stop.
 */
export const planShield = async (
    cwd: string,
    {
        chooseGroups,
        chooseTools,
        run,
        catalogue,
        nodeVersion,
        version,
    }: PlanShieldOptions,
): Promise<ShieldPlan | { kind: 'already' }> => {
    if (isShieldInstalled(cwd)) {
        return { kind: 'already' };
    }

    refuseOldNode(nodeVersion);

    const detected = detectAgentTools(cwd);

    // Before any question: the folders every install writes into, and the
    // tools' folders too when the tools are known now. Otherwise the chosen
    // tools' folders are checked once they are chosen.
    refuseFolders(cwd, [
        ...SHIELD_FOLDERS,
        ...(chooseTools ? [] : toolFolders(detected)),
    ]);

    const groups = chooseGroups
        ? await chosenGroups(catalogue, chooseGroups)
        : DEFAULT_GROUPS.map(({ id, name }) => ({ id, name }));
    const tools = chooseTools
        ? await chosenTools(detected, chooseTools)
        : detected;

    if (chooseTools) {
        refuseFolders(cwd, toolFolders(tools));
    }

    const installed = version();
    const result = await run(
        shieldArgs(
            cwd,
            groups.map(({ id }) => id),
            tools,
            true,
        ),
        cwd,
    );

    if (result.code !== 0) {
        // A path shield refuses may lie behind a symlinked folder, such as a
        // shared `.claude/skills`. Its --force advice would then write there,
        // so name the link instead.
        refuseSymlinks(
            symlinkedFoldersOnPaths(cwd, refusedPaths(result.stderr)),
        );

        const reason =
            cleanStderr(result.stderr) || `it exited with code ${result.code}`;

        throw new ForgeError(
            `shield stopped, and nothing was changed:\n${reason}${forceAdvice(reason)}`,
        );
    }

    const dryRun = parseDryRun(result.stdout);

    if (dryRun === undefined) {
        throw new ForgeError(UNREADABLE_PLAN);
    }

    if (dryRun === 'up-to-date') {
        return { kind: 'already' };
    }

    // shield's plan names every file it would write, so a symlink deeper
    // down (such as `.claude/skills`), or a file where a folder goes, is
    // caught before the confirm and the real run.
    const planned = dryRun.changes.map(({ path }) => path);

    refuseSymlinks(symlinkedFoldersOnPaths(cwd, planned));
    refuseNonFolders(nonFoldersOnPaths(cwd, planned));

    return {
        kind: 'install',
        cwd,
        version: installed,
        groups,
        tools,
        ...dryRun,
        warnings: shieldWarnings(result.stderr),
        destructive: false,
    };
};
