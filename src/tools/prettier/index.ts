import { isRecord } from '@jakezneal/cli-kit';
import { join } from 'node:path';
import { ForgeError } from '../../errors';
import { removeFile, replaceFile, writeNewFile } from '../../project/files';
import { runInstall, type Installer } from '../../project/install';
import { readManifest, writeManifest } from '../../project/package-json';
import type { PackageManagerType } from '../../project/package-manager';
import type { ManualReason } from './detect';
import { IGNORE_FILE, inspectIgnore } from './ignore';
import {
    planPrettier,
    SCRIPTS,
    type PrettierPlan,
    type ScriptName,
} from './plan';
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
}

const hasChanges = (plan: PrettierPlan): boolean =>
    plan.packages.length > 0 ||
    plan.config.kind === 'create' ||
    plan.config.kind === 'migrate' ||
    plan.scripts.add.length > 0 ||
    plan.ignore.kind === 'create' ||
    plan.ignore.kind === 'append';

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

/** The `scripts` object, an empty one if there is none, or undefined if it isn't an object. */
const scriptsOf = (
    manifest: Record<string, unknown>,
): Record<string, unknown> | undefined => {
    if (manifest.scripts === undefined) {
        return {};
    }

    return isRecord(manifest.scripts) && !Array.isArray(manifest.scripts)
        ? manifest.scripts
        : undefined;
};

const forceMessage = (plan: PrettierPlan): string =>
    plan.config.kind === 'migrate' && plan.config.from.kind === 'package'
        ? 'Removing the prettier key from package.json needs your OK. Re-run with --force to allow it.'
        : `Deleting ${plan.config.kind === 'migrate' ? plan.config.source : 'the old config'} needs your OK. Re-run with --force to allow it.`;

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
    install = runInstall,
}: AddPrettierOptions = {}): Promise<AddPrettierResult> => {
    const plan = planPrettier(cwd);

    const result: AddPrettierResult = {
        packageManager: plan.packageManager,
        installed: [],
        files: { written: [], changed: [], removed: [] },
        config: configResult(plan),
        ignore: { action: 'unchanged' },
        scripts: { added: [], kept: [] },
        overrides: [],
    };

    if (plan.ignore.kind === 'notRegular') {
        result.ignore = { action: 'notRegular' };
    }

    if (!hasChanges(plan)) {
        result.scripts.kept = [...plan.scripts.keep];

        return result;
    }

    if (plan.destructive && !confirm && !force) {
        throw new ForgeError(forceMessage(plan));
    }

    if (confirm && !(await confirm(plan))) {
        return {
            ...result,
            config: { action: 'declined' },
            ignore: { action: 'unchanged' },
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
