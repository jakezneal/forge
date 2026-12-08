import { declaredDependencies, readManifest } from '../../project/package-json';
import {
    detectPackageManager,
    installCommand,
    isWorkspaceRoot,
    type InstallCommand,
    type PackageManagerType,
} from '../../project/package-manager';
import { assertManifestWritable, planScripts } from '../../project/scripts';
import { detectDefaults, findConfig, type HolaDefaults } from './detect';
import { HOLA, SCRIPTS, holaSpec, type ScriptName } from './packages';
import {
    checkSettings,
    settingsFromDefaults,
    type HolaSettings,
} from './settings';

/** Asks how to set up Hola, given what Forge detected. */
export type HolaAnswer = (
    defaults: HolaDefaults,
) => HolaSettings | Promise<HolaSettings>;

export type HolaConfigPlan =
    | { kind: 'create'; settings: HolaSettings }
    | {
          kind: 'already';
          /** The first config Hola would find, relative to the project root. */
          source: string;
      };

export interface HolaPlan {
    cwd: string;
    packageManager: PackageManagerType;
    /** Packages to install, as `name@range`. Empty when Hola is declared. */
    packages: string[];
    install: InstallCommand | undefined;
    config: HolaConfigPlan;
    scripts: { add: ScriptName[]; keep: ScriptName[] };
    /** Always false: setting up Hola never deletes anything. */
    destructive: false;
}

/**
 * Reads the project and works out what `addHola` would do. Writes nothing.
 * Calls `answer` only when Forge will create the config; without it, uses
 * the detected settings. Throws `ForgeError` when Forge must stop before
 * changing anything.
 */
export const planHola = async (
    cwd: string,
    answer?: HolaAnswer,
): Promise<HolaPlan> => {
    const { manifest } = readManifest(cwd);
    const source = findConfig(cwd);
    const scripts = planScripts(manifest, SCRIPTS);

    if (scripts.add.length > 0) {
        assertManifestWritable(cwd);
    }

    const dependencies = declaredDependencies(manifest);
    const packages = Object.hasOwn(dependencies, HOLA) ? [] : [holaSpec()];
    const packageManager = detectPackageManager(cwd, manifest);
    let config: HolaConfigPlan;

    if (source === undefined) {
        const defaults = detectDefaults(dependencies);

        config = {
            kind: 'create',
            settings: answer
                ? checkSettings(await answer(defaults))
                : settingsFromDefaults(defaults),
        };
    } else {
        config = { kind: 'already', source };
    }

    return {
        cwd,
        packageManager,
        packages,
        install:
            packages.length > 0
                ? installCommand(packageManager, packages, {
                      workspaceRoot: isWorkspaceRoot(cwd),
                  })
                : undefined,
        config,
        scripts,
        destructive: false,
    };
};
