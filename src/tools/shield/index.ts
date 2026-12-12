import { resolve } from 'node:path';
import { ForgeError } from '../../errors';
import type { AgentTool } from './package';
import {
    forceAdvice,
    planShield,
    shieldArgs,
    type ChooseShieldGroups,
    type ChooseShieldTools,
    type ShieldPlan,
} from './plan';
import {
    cleanStderr,
    loadShieldCatalogue,
    runShield,
    shieldVersion,
    shieldWarnings,
    type ShieldGroup,
    type ShieldRunner,
} from './run';

export interface AddShieldOptions {
    /** The project root. Defaults to `process.cwd()`. */
    cwd?: string;
    /**
     * Called with shield's plan before anything changes. Return false to
     * leave everything unchanged.
     */
    confirm?: (plan: ShieldPlan) => boolean | Promise<boolean>;
    /** Asks which role groups to install. Without it, engineering. */
    chooseGroups?: ChooseShieldGroups;
    /** Asks which agent tools to set up. Without it, the detected ones. */
    chooseTools?: ChooseShieldTools;
    /** Runs shield's installer. Defaults to the installed `@jakezneal/shield`. */
    run?: ShieldRunner;
    /** Loads shield's role catalogue. Defaults to the installed package's. */
    catalogue?: () => Promise<ShieldGroup[]>;
    /** Defaults to `process.versions.node`. */
    nodeVersion?: string;
    /** Defaults to the installed `@jakezneal/shield` version. */
    version?: () => string;
}

export interface AddShieldResult {
    action: 'installed' | 'already' | 'declined';
    /** The shield version installed, when `installed`. */
    version?: string;
    /** Role group ids, in catalogue order. Empty when `already`. */
    groups: string[];
    /** Agent tools, in shield's order. Empty when `already`. */
    tools: AgentTool[];
    /** The number of changes shield planned. 0 when `already`. */
    count: number;
    /**
     * shield's warnings from the real run (things it left alone), without
     * the `warning:` prefix. Empty unless `installed`.
     */
    warnings: string[];
}

/**
 * Sets up the shield agent team (`@jakezneal/shield`) in the project at
 * `cwd` by running shield's own installer: a dry run first, then (after
 * `confirm`, if given) the same run for real. shield does every write; Forge
 * never passes `--force`. Leaves an existing installation alone. Throws
 * `ForgeError`, with nothing changed, if a folder shield would write through
 * is a symlink or isn't a folder (see `planShield` for the folders checked).
 * Prints nothing; the result says what happened.
 */
export const addShield = async ({
    cwd = process.cwd(),
    confirm,
    chooseGroups,
    chooseTools,
    run = runShield,
    catalogue = loadShieldCatalogue,
    nodeVersion = process.versions.node,
    version = shieldVersion,
}: AddShieldOptions = {}): Promise<AddShieldResult> => {
    const root = resolve(cwd);
    const plan = await planShield(root, {
        ...(chooseGroups && { chooseGroups }),
        ...(chooseTools && { chooseTools }),
        run,
        catalogue,
        nodeVersion,
        version,
    });

    if (plan.kind === 'already') {
        return {
            action: 'already',
            groups: [],
            tools: [],
            count: 0,
            warnings: [],
        };
    }

    const groups = plan.groups.map(({ id }) => id);
    const summary = { groups, tools: [...plan.tools], count: plan.count };

    if (confirm && !(await confirm(plan))) {
        return { action: 'declined', ...summary, warnings: [] };
    }

    const result = await run(shieldArgs(root, groups, plan.tools, false), root);

    if (result.code !== 0) {
        const reason =
            cleanStderr(result.stderr) || `it exited with code ${result.code}`;

        // shield's own message usually ends with a full stop already.
        const sentence = reason.endsWith('.') ? reason : `${reason}.`;

        throw new ForgeError(
            `shield failed: ${sentence} It may have changed some files; check git status.${forceAdvice(reason)}`,
        );
    }

    return {
        action: 'installed',
        version: plan.version,
        ...summary,
        warnings: shieldWarnings(result.stderr),
    };
};

export { isShieldInstalled } from './detect';
export { planShieldUpdate, updateShield } from './update';
export type {
    ShieldUpdatePlan,
    UpdateShieldOptions,
    UpdateShieldResult,
} from './update';
export type {
    ShieldMemoryLog,
    ShieldMemoryPlan,
    ShieldMemoryResult,
} from './memory';
export type { AgentTool } from './package';
export type { ChooseShieldGroups, ChooseShieldTools, ShieldPlan } from './plan';
export type {
    ShieldChange,
    ShieldGroup,
    ShieldRunner,
    ShieldRunResult,
} from './run';
