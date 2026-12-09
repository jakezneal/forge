import { join } from 'node:path';
import { ForgeError } from '../../errors';
import { writeNewFile } from '../../project/files';
import { runInstall, type Installer } from '../../project/install';
import { readManifest, writeManifest } from '../../project/package-json';
import type { PackageManagerType } from '../../project/package-manager';
import { scriptsOf } from '../../project/scripts';
import { findConfig } from './detect';
import { SCRIPTS, type ScriptName } from './packages';
import { planHola, type HolaAnswer, type HolaPlan } from './plan';
import { CONFIG_FILE, renderConfig } from './render';
import type { HolaSettings } from './settings';

export interface AddHolaOptions {
    /** The project root. Defaults to `process.cwd()`. */
    cwd?: string;
    /**
     * Called with the plan before anything changes, when there is something
     * to do. Return false to leave everything unchanged.
     */
    confirm?: (plan: HolaPlan) => boolean | Promise<boolean>;
    /** Runs the package manager. Defaults to spawning it. */
    install?: Installer;
    /**
     * Asks how to set up Hola, only when Forge will create its config.
     * Without it, Forge uses the settings it detects.
     */
    answer?: HolaAnswer;
}

export type HolaConfigResult =
    | { action: 'created'; settings: HolaSettings }
    | { action: 'already'; source: string }
    | { action: 'declined' };

export interface AddHolaResult {
    packageManager: PackageManagerType;
    /** Packages installed, as `name@range`. */
    installed: string[];
    files: { written: string[]; changed: string[] };
    config: HolaConfigResult;
    scripts: { added: ScriptName[]; kept: ScriptName[] };
}

const hasChanges = (plan: HolaPlan): boolean =>
    plan.packages.length > 0 ||
    plan.config.kind === 'create' ||
    plan.scripts.add.length > 0;

/**
 * True when Hola is set up in the project at `cwd`: a Hola config exists
 * and Forge would change nothing. Read-only; throws where `addHola` would
 * stop.
 */
export const isHolaSetUp = async (cwd: string): Promise<boolean> => {
    // Without a config there's one to create. Planning would also stop in a
    // project with no single framework, so don't plan.
    if (findConfig(cwd) === undefined) {
        return false;
    }

    const plan = await planHola(cwd);

    return plan.config.kind === 'already' && !hasChanges(plan);
};

const configResult = (plan: HolaPlan): HolaConfigResult =>
    plan.config.kind === 'create'
        ? { action: 'created', settings: plan.config.settings }
        : { action: 'already', source: plan.config.source };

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
 * Sets up Hola (`@jakezneal/hola`) in the project at `cwd`. Plans first
 * (asking through `answer`, if given, when there's no Hola config), then
 * confirms (if `confirm` is given), installs, and only then writes files.
 * Never reads or changes an existing Hola config, and never deletes
 * anything. Prints nothing; the result says what changed.
 */
export const addHola = async ({
    cwd = process.cwd(),
    confirm,
    install = runInstall,
    answer,
}: AddHolaOptions = {}): Promise<AddHolaResult> => {
    const plan = await planHola(cwd, answer);

    const result: AddHolaResult = {
        packageManager: plan.packageManager,
        installed: [],
        files: { written: [], changed: [] },
        config: configResult(plan),
        scripts: { added: [], kept: [] },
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
                renderConfig(plan.config.settings),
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

export type { HolaDefaults } from './detect';
export type { HolaAnswer, HolaPlan } from './plan';
export type { HolaSettings } from './settings';
