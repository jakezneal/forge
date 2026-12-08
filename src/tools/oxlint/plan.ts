import { ForgeError } from '../../errors';
import {
    declaredDependencies,
    readManifest,
    type Manifest,
} from '../../project/package-json';
import {
    detectPackageManager,
    installCommand,
    isWorkspaceRoot,
    type InstallCommand,
    type PackageManagerType,
} from '../../project/package-manager';
import {
    assertManifestWritable,
    planScripts,
    scriptsOf,
} from '../../project/scripts';
import {
    compareVersions,
    leadingVersion,
    projectVersion,
    type Version,
} from '../../project/version';
import { detectConfig, eslintSources, type ManualReason } from './detect';
import { OXLINT, PACKAGES, SHARED_CONFIG, spec } from './packages';
import { configFileFor, type ConfigFile } from './render';

export const SCRIPTS = {
    lint: 'oxlint --deny-warnings',
    'lint:fix': 'oxlint --fix',
} as const;

export type ScriptName = keyof typeof SCRIPTS;

export type OxlintConfigPlan =
    | { kind: 'create' }
    | { kind: 'already'; source: string }
    | { kind: 'manual'; sources: string[]; reason: ManualReason };

export interface OxlintPlan {
    cwd: string;
    packageManager: PackageManagerType;
    /** Packages to install, as `name@range`, in order. Empty when everything is declared. */
    packages: string[];
    /** A declared oxlint older than Forge needs, installed again with its range. */
    upgrades: { name: typeof OXLINT; from: string }[];
    install: InstallCommand | undefined;
    /** `oxlint.config.ts` in an ES module package, otherwise `oxlint.config.mts`. */
    configFile: ConfigFile;
    config: OxlintConfigPlan;
    /**
     * Scripts to add (free names) and keep (taken names). `custom` lists the
     * kept names whose command isn't Forge's oxlint command.
     */
    scripts: { add: ScriptName[]; keep: ScriptName[]; custom: ScriptName[] };
    /** What shows the project uses ESLint. Forge leaves all of it alone. */
    eslint: string[];
    /** Always false: setting up oxlint never deletes anything. */
    destructive: false;
}

/** The kept script names whose command isn't Forge's oxlint command. */
export const customScripts = (
    manifest: Manifest,
    kept: readonly ScriptName[],
): ScriptName[] => {
    const scripts = scriptsOf(manifest);

    return kept.filter((name) => scripts?.[name] !== SCRIPTS[name]);
};

/** The declared oxlint's version in use, if it is declared and Forge can read it. */
const declaredOxlint = (
    cwd: string,
    dependencies: Record<string, unknown>,
): Version | undefined => {
    const declared = dependencies[OXLINT];

    return Object.hasOwn(dependencies, OXLINT) && typeof declared === 'string'
        ? projectVersion(cwd, OXLINT, declared)
        : undefined;
};

const MINIMUM = leadingVersion(PACKAGES[OXLINT].minimum) as Version;
const LIMIT = leadingVersion(PACKAGES[OXLINT].limit) as Version;

/**
 * Reads the project and works out what `addOxlint` would do. Writes nothing.
 * Throws `ForgeError` when Forge must stop before changing anything.
 */
export const planOxlint = (cwd: string): OxlintPlan => {
    const { manifest } = readManifest(cwd);
    const dependencies = declaredDependencies(manifest);
    const oxlint = declaredOxlint(cwd, dependencies);

    if (oxlint && compareVersions(oxlint, LIMIT) >= 0) {
        throw new ForgeError(
            `oxlint ${oxlint.version} is installed. ${SHARED_CONFIG} supports oxlint 1.97 only, so Forge can't set it up here yet.`,
        );
    }

    const declared = (name: string): boolean =>
        Object.hasOwn(dependencies, name);
    const upgrades: OxlintPlan['upgrades'] =
        oxlint && compareVersions(oxlint, MINIMUM) < 0
            ? [{ name: OXLINT, from: oxlint.version }]
            : [];
    const packages = [
        ...(declared(OXLINT) && upgrades.length === 0 ? [] : [spec(OXLINT)]),
        ...(declared(SHARED_CONFIG) ? [] : [spec(SHARED_CONFIG)]),
    ];
    const detected = detectConfig(cwd);
    const planned = planScripts(manifest, SCRIPTS);
    const packageManager = detectPackageManager(cwd, manifest);

    if (planned.add.length > 0) {
        assertManifestWritable(cwd);
    }

    return {
        cwd,
        packageManager,
        packages,
        upgrades,
        install:
            packages.length > 0
                ? installCommand(packageManager, packages, {
                      workspaceRoot: isWorkspaceRoot(cwd),
                  })
                : undefined,
        configFile: configFileFor(manifest),
        config: detected.kind === 'none' ? { kind: 'create' } : detected,
        scripts: { ...planned, custom: customScripts(manifest, planned.keep) },
        eslint: eslintSources(cwd, manifest),
        destructive: false,
    };
};
