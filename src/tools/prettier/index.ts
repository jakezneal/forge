import { join } from 'node:path';
import { ForgeError } from '../../errors';
import { removeFile, replaceFile, writeNewFile } from '../../project/files';
import { runInstall, type Installer } from '../../project/install';
import { readManifest, writeManifest } from '../../project/package-json';
import type { PackageManagerType } from '../../project/package-manager';
import { scriptsOf } from '../../project/scripts';
import type { ManualReason } from './detect';
import { IGNORE_FILE, inspectIgnore } from './ignore';
import {
    planPrettier,
    SCRIPTS,
    type PrettierPlan,
    type ScriptName,
} from './plan';
import type { PrettierPluginChooser } from './plugins';
import {
    CONFIG_FILE,
    ignoreSuffix,
    manualSnippet,
    renderConfig,
    renderIgnore,
} from './render';

export interface AddPrettierOptions {
    /** The project root. Defaults to `process.cwd()`. */
    cwd?: string;
    /** Allow deleting a migrated config without a confirmation. */
    force?: boolean;
    /**
     * Called with the plan before anything changes, when there is something
     * to do. Return false to leave everything unchanged.
     */
    confirm?: (plan: PrettierPlan) => boolean | Promise<boolean>;
    /**
     * Picks the Prettier plugins to add from those offered, before `confirm`.
     * Asked only when the choice can change something. Names that weren't
     * offered are ignored. Without it, every offered plugin is added.
     */
    choosePlugins?: PrettierPluginChooser;
    /** Runs the package manager. Defaults to spawning it. */
    install?: Installer;
}

export type PrettierConfigResult =
    | { action: 'created' }
    | { action: 'migrated'; source: string }
    | { action: 'already'; source: string }
    | {
          action: 'manual';
          sources: string[];
          reason: ManualReason;
          snippet: string;
      }
    | { action: 'declined' };

export type PrettierIgnoreResult =
    | { action: 'created' }
    | { action: 'appended'; lines: string[] }
    | { action: 'unchanged' }
    | { action: 'notRegular' };

export interface AddPrettierResult {
    packageManager: PackageManagerType;
    installed: string[];
    files: { written: string[]; changed: string[]; removed: string[] };
    config: PrettierConfigResult;
    ignore: PrettierIgnoreResult;
    scripts: { added: ScriptName[]; kept: ScriptName[] };
    /** Options kept from the old config, by name. */
    overrides: string[];
    /**
     * The plugins in the config Forge wrote or the snippet it gave. Empty
     * when the config already uses the shared config, or the user declined.
     */
    plugins: string[];
}

const hasChanges = (plan: PrettierPlan): boolean =>
    plan.packages.length > 0 ||
    plan.config.kind === 'create' ||
    plan.config.kind === 'migrate' ||
    plan.scripts.add.length > 0 ||
    plan.ignore.kind === 'create' ||
    plan.ignore.kind === 'append';

/**
 * True when Prettier is set up in the project at `cwd`: it uses the shared
 * config and Forge would change nothing. A config to migrate counts as not
 * set up. Read-only; throws where `addPrettier` would stop.
 */
export const isPrettierSetUp = async (cwd: string): Promise<boolean> => {
    // mayDelete, so a config to migrate plans instead of stopping for --force.
    const plan = await planPrettier(cwd, undefined, true);

    return plan.config.kind === 'already' && !hasChanges(plan);
};

const configResult = (plan: PrettierPlan): PrettierConfigResult => {
    switch (plan.config.kind) {
        case 'create':
            return { action: 'created' };
        case 'migrate':
            return { action: 'migrated', source: plan.config.source };
        case 'already':
            return { action: 'already', source: plan.config.source };
        case 'manual':
            return {
                action: 'manual',
                sources: plan.config.sources,
                reason: plan.config.reason,
                snippet: manualSnippet(plan.plugins),
            };
    }
};

/** What the user must do by hand to finish a migration Forge stopped part-way through. */
const removeOldSource = (plan: PrettierPlan): string =>
    plan.config.kind === 'migrate' && plan.config.from.kind === 'file'
        ? `Delete ${plan.config.from.file}`
        : 'Remove the prettier key from package.json';

/**
 * Rethrows a failure after the install, saying what Forge had already done.
 * `leftover` is the old config still in place beside the new one, if any:
 * Prettier would keep using it, and a rerun would stop on two configs.
 */
const stoppedAfter = (
    error: unknown,
    done: string[],
    leftover?: string,
): Error => {
    if (done.length === 0) {
        return error instanceof Error ? error : new Error(String(error));
    }

    const message = error instanceof Error ? error.message : String(error);
    const next = leftover
        ? `${leftover} yourself so Prettier uses ${CONFIG_FILE}, then re-run Forge to finish.`
        : 'Re-run Forge to finish.';

    return new ForgeError(
        `${message} Forge stopped after it ${done.join(', ')}. ${next}`,
    );
};

/**
 * Sets up Prettier with `@jakezneal/prettier-config` in the project at `cwd`.
 * Plans first, then asks (if `confirm` is given), installs, and only then
 * writes files. Prints nothing; the result says what changed.
 */
export const addPrettier = async ({
    cwd = process.cwd(),
    force = false,
    confirm,
    choosePlugins,
    install = runInstall,
}: AddPrettierOptions = {}): Promise<AddPrettierResult> => {
    // Without a confirmation or --force, a migration stops in planning,
    // before the plugin question.
    const plan = await planPrettier(
        cwd,
        choosePlugins,
        Boolean(confirm) || force,
    );

    const result: AddPrettierResult = {
        packageManager: plan.packageManager,
        installed: [],
        files: { written: [], changed: [], removed: [] },
        config: configResult(plan),
        ignore: { action: 'unchanged' },
        scripts: { added: [], kept: [] },
        overrides: [],
        plugins: plan.config.kind === 'already' ? [] : [...plan.plugins],
    };

    if (plan.ignore.kind === 'notRegular') {
        result.ignore = { action: 'notRegular' };
    }

    if (!hasChanges(plan)) {
        result.scripts.kept = [...plan.scripts.keep];

        return result;
    }

    if (confirm && !(await confirm(plan))) {
        return {
            ...result,
            config: { action: 'declined' },
            ignore: { action: 'unchanged' },
            plugins: [],
        };
    }

    if (plan.install) {
        await install(plan.install, cwd);
        result.installed = [...plan.packages];
    }

    const done: string[] =
        result.installed.length > 0
            ? [`installed ${result.installed.join(', ')}`]
            : [];
    // Set while the migrated config is written but the old one is still there.
    let leftover: string | undefined;

    try {
        // The package manager may have rewritten package.json, so read it again.
        const { manifest, format } = readManifest(cwd);

        if (plan.config.kind === 'create' || plan.config.kind === 'migrate') {
            const migrate =
                plan.config.kind === 'migrate' ? plan.config : undefined;

            writeNewFile(
                join(cwd, CONFIG_FILE),
                renderConfig({
                    plugins: plan.plugins,
                    overrides: migrate?.options ?? {},
                    source: migrate?.source,
                }),
            );
            result.files.written.push(CONFIG_FILE);
            done.push(`created ${CONFIG_FILE}`);

            if (migrate) {
                result.overrides = [...migrate.overrides];
                leftover = removeOldSource(plan);
            }
        }

        if (plan.ignore.kind === 'create') {
            writeNewFile(join(cwd, IGNORE_FILE), renderIgnore());
            result.files.written.push(IGNORE_FILE);
            result.ignore = { action: 'created' };
            done.push(`created ${IGNORE_FILE}`);
        } else if (plan.ignore.kind === 'append') {
            // Read it again so an edit made since planning isn't lost.
            const state = inspectIgnore(cwd);

            if (state.kind === 'file' && state.missing.length > 0) {
                replaceFile(
                    join(cwd, IGNORE_FILE),
                    Buffer.concat([
                        state.bytes,
                        Buffer.from(
                            ignoreSuffix(state.contents, state.missing),
                        ),
                    ]),
                );
                result.files.changed.push(IGNORE_FILE);
                result.ignore = {
                    action: 'appended',
                    lines: [...state.missing],
                };
                done.push(`added to ${IGNORE_FILE}`);
            } else if (state.kind !== 'file') {
                result.ignore = { action: 'notRegular' };
            }
        }

        const scripts = scriptsOf(manifest);
        const added = scripts
            ? plan.scripts.add.filter((name) => !Object.hasOwn(scripts, name))
            : [];
        const removeKey =
            plan.config.kind === 'migrate' &&
            plan.config.from.kind === 'package' &&
            Object.hasOwn(manifest, 'prettier');

        result.scripts = {
            added,
            kept: plan.scripts.keep.concat(
                plan.scripts.add.filter((name) => !added.includes(name)),
            ),
        };

        if (added.length > 0 || removeKey) {
            if (added.length > 0) {
                manifest.scripts = {
                    ...scripts,
                    ...Object.fromEntries(
                        added.map((name) => [name, SCRIPTS[name]]),
                    ),
                };
            }

            if (removeKey) {
                delete manifest.prettier;
            }

            writeManifest(cwd, manifest, format);
            result.files.changed.push('package.json');
            done.push('updated package.json');

            if (removeKey) {
                leftover = undefined;
            }
        }

        if (
            plan.config.kind === 'migrate' &&
            plan.config.from.kind === 'file'
        ) {
            removeFile(join(cwd, plan.config.from.file));
            result.files.removed.push(plan.config.from.file);
        }
    } catch (error) {
        throw stoppedAfter(error, done, leftover);
    }

    return result;
};

export type { PrettierPlan } from './plan';
export type { PrettierPluginOffer } from './plugins';
