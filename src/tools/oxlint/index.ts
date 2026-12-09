import { join } from 'node:path';
import { ForgeError } from '../../errors';
import { writeNewFile } from '../../project/files';
import { runInstall, type Installer } from '../../project/install';
import { readManifest, writeManifest } from '../../project/package-json';
import type { PackageManagerType } from '../../project/package-manager';
import { scriptsOf } from '../../project/scripts';
import { compareVersions, leadingVersion } from '../../project/version';
import type { ManualReason } from './detect';
import {
    customScripts,
    planOxlint,
    SCRIPTS,
    type OxlintPlan,
    type ScriptName,
} from './plan';
import { manualSnippet, renderConfig, type ConfigFile } from './render';

export interface AddOxlintOptions {
    /** The project root. Defaults to `process.cwd()`. */
    cwd?: string;
    /**
     * Called with the plan before anything changes, when there is something
     * to do. Return false to leave everything unchanged.
     */
    confirm?: (plan: OxlintPlan) => boolean | Promise<boolean>;
    /** Runs the package manager. Defaults to spawning it. */
    install?: Installer;
    /**
     * The Node version oxlint will run on, to warn when it can't load a
     * TypeScript config. Defaults to `process.versions.node`.
     */
    nodeVersion?: string;
}

export type OxlintConfigResult =
    | { action: 'created' }
    | { action: 'already'; source: string }
    | {
          action: 'manual';
          sources: string[];
          reason: ManualReason;
          /**
           * What to add to the existing config, or for a JSON config, the
           * full config to create instead.
           */
          snippet: string;
      }
    | { action: 'declined' };

export interface AddOxlintResult {
    packageManager: PackageManagerType;
    /** Packages installed, as `name@range`. */
    installed: string[];
    /** Packages installed again because they were too old, by name. */
    upgraded: string[];
    files: { written: string[]; changed: string[] };
    /** The config file Forge writes in this project. */
    configFile: ConfigFile;
    config: OxlintConfigResult;
    /** `custom` lists the kept names whose command isn't Forge's oxlint command. */
    scripts: { added: ScriptName[]; kept: ScriptName[]; custom: ScriptName[] };
    /** What shows the project uses ESLint. Forge left all of it alone. */
    eslint: string[];
    /**
     * The Node version, set only when Forge created the config and that
     * Node can't load a TypeScript config.
     */
    oldNode?: string;
}

/** The first Node 22 and 23 releases that can load a TypeScript config. */
const TYPESCRIPT_CONFIG_NODE = {
    22: { major: 22, minor: 18, patch: 0 },
    23: { major: 23, minor: 6, patch: 0 },
};

/** True when Node `version` can't load a TypeScript config. Unreadable versions pass. */
const isOldNode = (version: string): boolean => {
    const found = leadingVersion(version);

    if (!found || found.major >= 24) {
        return false;
    }

    const first =
        found.major === 23
            ? TYPESCRIPT_CONFIG_NODE[23]
            : TYPESCRIPT_CONFIG_NODE[22];

    return compareVersions(found, first) < 0;
};

const hasChanges = (plan: OxlintPlan): boolean =>
    plan.packages.length > 0 ||
    plan.config.kind === 'create' ||
    plan.scripts.add.length > 0;

/**
 * True when oxlint is set up in the project at `cwd`: its config uses the
 * shared config and Forge would change nothing. Read-only; throws where
 * `addOxlint` would stop.
 */
export const isOxlintSetUp = (cwd: string): boolean => {
    const plan = planOxlint(cwd);

    return plan.config.kind === 'already' && !hasChanges(plan);
};

const configResult = (plan: OxlintPlan): OxlintConfigResult => {
    switch (plan.config.kind) {
        case 'create':
            return { action: 'created' };
        case 'already':
            return { action: 'already', source: plan.config.source };
        case 'manual':
            return {
                action: 'manual',
                sources: plan.config.sources,
                reason: plan.config.reason,
                snippet:
                    plan.config.reason === 'json'
                        ? renderConfig()
                        : manualSnippet(),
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
 * Sets up oxlint with `@jakezneal/oxlint-config` in the project at `cwd`.
 * Plans first, then asks (if `confirm` is given), installs, and only then
 * writes files. Never changes an existing oxlint config or anything belonging
 * to ESLint, and never deletes anything. Prints nothing; the result says
 * what changed.
 */
export const addOxlint = async ({
    cwd = process.cwd(),
    confirm,
    install = runInstall,
    nodeVersion = process.versions.node,
}: AddOxlintOptions = {}): Promise<AddOxlintResult> => {
    const plan = planOxlint(cwd);

    const result: AddOxlintResult = {
        packageManager: plan.packageManager,
        installed: [],
        upgraded: [],
        files: { written: [], changed: [] },
        configFile: plan.configFile,
        config: configResult(plan),
        scripts: { added: [], kept: [], custom: [] },
        eslint: [...plan.eslint],
    };

    if (!hasChanges(plan)) {
        result.scripts.kept = [...plan.scripts.keep];
        result.scripts.custom = [...plan.scripts.custom];

        return result;
    }

    if (confirm && !(await confirm(plan))) {
        return { ...result, config: { action: 'declined' } };
    }

    if (plan.install) {
        await install(plan.install, cwd);
        result.installed = [...plan.packages];
        result.upgraded = plan.upgrades.map(({ name }) => name);
    }

    const done: string[] =
        result.installed.length > 0
            ? [`installed ${result.installed.join(', ')}`]
            : [];

    try {
        // The package manager may have rewritten package.json, so read it again.
        const { manifest, format } = readManifest(cwd);

        if (plan.config.kind === 'create') {
            writeNewFile(join(cwd, plan.configFile), renderConfig());
            result.files.written.push(plan.configFile);
            done.push(`created ${plan.configFile}`);

            if (isOldNode(nodeVersion)) {
                result.oldNode = nodeVersion;
            }
        }

        const scripts = scriptsOf(manifest);
        const added = scripts
            ? plan.scripts.add.filter((name) => !Object.hasOwn(scripts, name))
            : [];
        const kept = plan.scripts.keep.concat(
            plan.scripts.add.filter((name) => !added.includes(name)),
        );

        result.scripts = {
            added,
            kept,
            custom: customScripts(manifest, kept),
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

export type { OxlintPlan } from './plan';
