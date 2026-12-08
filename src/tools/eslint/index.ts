import { join } from 'node:path';
import { ForgeError } from '../../errors';
import { writeNewFile } from '../../project/files';
import { runInstall, type Installer } from '../../project/install';
import { readManifest, writeManifest } from '../../project/package-json';
import type { PackageManagerType } from '../../project/package-manager';
import { scriptsOf } from '../../project/scripts';
import type { ManualReason } from './detect';
import type { SharedConfig } from './packages';
import { SCRIPTS, planEslint, type EslintPlan, type ScriptName } from './plan';
import { CONFIG_FILE, manualSnippet, renderConfig } from './render';

export interface AddEslintOptions {
    /** The project root. Defaults to `process.cwd()`. */
    cwd?: string;
    /**
     * Called with the plan before anything changes, when there is something
     * to do. Return false to leave everything unchanged.
     */
    confirm?: (plan: EslintPlan) => boolean | Promise<boolean>;
    /** Runs the package manager. Defaults to spawning it. */
    install?: Installer;
}

export type EslintConfigResult =
    | { action: 'created' }
    | {
          action: 'already';
          source: string;
          /**
           * The shared config's version, when it is older than Forge installs.
           * Forge kept it, because the existing config was written for it.
           */
          outdated?: string;
      }
    | {
          action: 'manual';
          sources: string[];
          reason: ManualReason;
          snippet: string;
      }
    | { action: 'declined' };

export interface AddEslintResult {
    packageManager: PackageManagerType;
    /** The shared config's package name. */
    sharedConfig: SharedConfig;
    /** Packages installed, as `name@range`. */
    installed: string[];
    /** Packages installed again because they were too old, by name. */
    upgraded: string[];
    files: { written: string[]; changed: string[] };
    config: EslintConfigResult;
    scripts: { added: ScriptName[]; kept: ScriptName[] };
    /** Old-format files and keys, which Forge left alone. */
    legacy: string[];
    /** True when Prettier is declared. */
    prettier: boolean;
    /** True when Forge installed TypeScript. */
    typescriptInstalled: boolean;
}

const hasChanges = (plan: EslintPlan): boolean =>
    plan.packages.length > 0 ||
    plan.config.kind === 'create' ||
    plan.scripts.add.length > 0;

const configResult = (plan: EslintPlan): EslintConfigResult => {
    switch (plan.config.kind) {
        case 'create':
            return { action: 'created' };
        case 'already':
            return plan.config.outdated === undefined
                ? { action: 'already', source: plan.config.source }
                : {
                      action: 'already',
                      source: plan.config.source,
                      outdated: plan.config.outdated,
                  };
        case 'manual':
            return {
                action: 'manual',
                sources: plan.config.sources,
                reason: plan.config.reason,
                snippet: manualSnippet({
                    sharedConfig: plan.sharedConfig,
                    prettier: plan.prettier,
                }),
            };
    }
};

/** Rethrows a failure after the install, saying what Forge had already done. */
const stoppedAfter = (error: unknown, done: string[]): Error => {
    if (done.length === 0) {
        return error instanceof Error ? error : new Error(String(error));
    }

    const message = error instanceof Error ? error.message : String(error);

    return new ForgeError(
        `${message} Forge stopped after it ${done.join(', ')}. Re-run Forge to finish.`,
    );
};

/**
 * Sets up ESLint with `@jakezneal/eslint-config-basic` or `-vue` in the
 * project at `cwd`. Plans first, then asks (if `confirm` is given), installs,
 * and only then writes files. Never changes an existing ESLint config, and
 * never deletes anything. Prints nothing; the result says what changed.
 */
export const addEslint = async ({
    cwd = process.cwd(),
    confirm,
    install = runInstall,
}: AddEslintOptions = {}): Promise<AddEslintResult> => {
    const plan = planEslint(cwd);

    const result: AddEslintResult = {
        packageManager: plan.packageManager,
        sharedConfig: plan.sharedConfig,
        installed: [],
        upgraded: [],
        files: { written: [], changed: [] },
        config: configResult(plan),
        scripts: { added: [], kept: [] },
        legacy: [...plan.legacy],
        prettier: plan.prettier,
        typescriptInstalled: false,
    };

    if (!hasChanges(plan)) {
        result.scripts.kept = [...plan.scripts.keep];

        return result;
    }

    if (confirm && !(await confirm(plan))) {
        return { ...result, config: { action: 'declined' } };
    }

    if (plan.install) {
        await install(plan.install, cwd);
        result.installed = [...plan.packages];
        result.upgraded = plan.upgrades.map(({ name }) => name);
        result.typescriptInstalled = plan.typescriptMissing;
    }

    const done: string[] =
        result.installed.length > 0
            ? [`installed ${result.installed.join(', ')}`]
            : [];

    try {
        // The package manager may have rewritten package.json, so read it again.
        const { manifest, format } = readManifest(cwd);

        if (plan.config.kind === 'create') {
            writeNewFile(
                join(cwd, CONFIG_FILE),
                renderConfig({
                    sharedConfig: plan.sharedConfig,
                    prettier: plan.prettier,
                }),
            );
            result.files.written.push(CONFIG_FILE);
            done.push(`created ${CONFIG_FILE}`);
        }

        const scripts = scriptsOf(manifest);
        const added = scripts
            ? plan.scripts.add.filter((name) => !Object.hasOwn(scripts, name))
            : [];

        result.scripts = {
            added,
            kept: plan.scripts.keep.concat(
                plan.scripts.add.filter((name) => !added.includes(name)),
            ),
        };

        if (added.length > 0) {
            manifest.scripts = {
                ...scripts,
                ...Object.fromEntries(
                    added.map((name) => [name, SCRIPTS[name]]),
                ),
            };
            writeManifest(cwd, manifest, format);
            result.files.changed.push('package.json');
            done.push('updated package.json');
        }
    } catch (error) {
        throw stoppedAfter(error, done);
    }

    return result;
};

export type { EslintPlan } from './plan';
