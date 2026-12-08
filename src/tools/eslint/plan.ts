import { ForgeError } from '../../errors';
import { declaredDependencies, readManifest } from '../../project/package-json';
import {
    detectPackageManager,
    installCommand,
    isWorkspaceRoot,
    type InstallCommand,
    type PackageManagerType,
} from '../../project/package-manager';
import { assertManifestWritable, planScripts } from '../../project/scripts';
import {
    compareVersions,
    leadingVersion,
    projectVersion,
    type Version,
} from '../../project/version';
import { detectConfig, legacySources, type ManualReason } from './detect';
import {
    BASIC_CONFIG,
    ESLINT,
    PACKAGES,
    PRETTIER_CONFIG,
    TYPESCRIPT,
    TYPESCRIPT_ESLINT,
    VUE_CONFIG,
    spec,
    type SharedConfig,
    type UpgradableName,
} from './packages';

export const SCRIPTS = {
    lint: 'eslint . --max-warnings 0',
    'lint:fix': 'eslint . --fix',
} as const;

export type ScriptName = keyof typeof SCRIPTS;

export type EslintConfigPlan =
    | { kind: 'create' }
    | {
          kind: 'already';
          source: string;
          sharedConfig: SharedConfig;
          /**
           * The shared config's version, when it is older than Forge installs.
           * Forge keeps it, because the existing config was written for it.
           */
          outdated?: string;
      }
    | { kind: 'manual'; sources: string[]; reason: ManualReason };

export interface EslintPlan {
    cwd: string;
    packageManager: PackageManagerType;
    /** The shared config's package name. */
    sharedConfig: SharedConfig;
    /** Packages to install, as `name@range`, in order. Empty when everything is declared. */
    packages: string[];
    /**
     * Declared packages older than Forge needs, installed again with their
     * range: the shared config, unless an existing config already uses it,
     * and `eslint-config-prettier`, when Forge writes or suggests its import.
     */
    upgrades: { name: UpgradableName; from: string }[];
    install: InstallCommand | undefined;
    /**
     * True when `prettier` is declared. A created config, or the snippet for
     * a hand-written one, then turns off the rules that clash with it.
     */
    prettier: boolean;
    /** True when `typescript` isn't declared, so Forge installs it. */
    typescriptMissing: boolean;
    config: EslintConfigPlan;
    scripts: { add: ScriptName[]; keep: ScriptName[] };
    /** Old-format files and keys, which Forge leaves alone. */
    legacy: string[];
    /** Always false: setting up ESLint never deletes anything. */
    destructive: false;
}

const TYPESCRIPT_MINIMUM = { major: 4, minor: 8, patch: 4 };
const TYPESCRIPT_LIMIT = { major: 6, minor: 1, patch: 0 };

const chooseSharedConfig = (
    dependencies: Record<string, unknown>,
    config: EslintConfigPlan,
): SharedConfig => {
    const declared = (name: string): boolean =>
        Object.hasOwn(dependencies, name);

    if (config.kind === 'already') {
        return config.sharedConfig;
    }

    if (declared(VUE_CONFIG)) {
        return VUE_CONFIG;
    }

    if (declared(BASIC_CONFIG)) {
        return BASIC_CONFIG;
    }

    return declared('vue') || declared('nuxt') ? VUE_CONFIG : BASIC_CONFIG;
};

/** The version in use of a declared package, if Forge can read it. */
const declaredVersion = (
    cwd: string,
    dependencies: Record<string, unknown>,
    name: string,
): Version | undefined => {
    const declared = dependencies[name];

    return Object.hasOwn(dependencies, name) && typeof declared === 'string'
        ? projectVersion(cwd, name, declared)
        : undefined;
};

/** Stops when a declared package is outside what the shared config supports. */
const checkVersions = (
    cwd: string,
    dependencies: Record<string, unknown>,
    sharedConfig: SharedConfig,
): void => {
    const eslint = declaredVersion(cwd, dependencies, ESLINT);

    if (eslint && eslint.major < 9) {
        throw new ForgeError(
            `ESLint ${eslint.version} is installed. Forge needs ESLint 9, so upgrade ESLint and move to a flat config (eslint.config.*) first: https://eslint.org/docs/latest/use/configure/migration-guide`,
        );
    }

    if (eslint && eslint.major >= 10) {
        throw new ForgeError(
            `ESLint ${eslint.version} is installed. ${sharedConfig} supports ESLint 9 only, so Forge can't set it up here yet.`,
        );
    }

    const typescript = declaredVersion(cwd, dependencies, TYPESCRIPT);

    if (
        typescript &&
        (compareVersions(typescript, TYPESCRIPT_MINIMUM) < 0 ||
            compareVersions(typescript, TYPESCRIPT_LIMIT) >= 0)
    ) {
        throw new ForgeError(
            `TypeScript ${typescript.version} is installed. ${sharedConfig} supports TypeScript 4.8.4 to 6.0, so Forge can't set it up here yet.`,
        );
    }

    const typescriptEslint = declaredVersion(
        cwd,
        dependencies,
        TYPESCRIPT_ESLINT,
    );

    if (typescriptEslint && typescriptEslint.major !== 8) {
        throw new ForgeError(
            `typescript-eslint ${typescriptEslint.version} is installed. ${sharedConfig} needs typescript-eslint 8, so Forge can't set it up here yet.`,
        );
    }
};

/** The declared package's version, when it is older than Forge needs. */
const outdated = (
    cwd: string,
    dependencies: Record<string, unknown>,
    name: UpgradableName,
): string | undefined => {
    const found = declaredVersion(cwd, dependencies, name);
    const minimum = leadingVersion(PACKAGES[name].minimum);

    return found && minimum && compareVersions(found, minimum) < 0
        ? found.version
        : undefined;
};

/**
 * Reads the project and works out what `addEslint` would do. Writes nothing.
 * Throws `ForgeError` when Forge must stop before changing anything.
 */
export const planEslint = (cwd: string): EslintPlan => {
    const { manifest } = readManifest(cwd);
    const dependencies = declaredDependencies(manifest);
    const detected = detectConfig(cwd);
    const sharedConfig = chooseSharedConfig(
        dependencies,
        detected.kind === 'none' ? { kind: 'create' } : detected,
    );

    checkVersions(cwd, dependencies, sharedConfig);

    const declared = (name: string): boolean =>
        Object.hasOwn(dependencies, name);
    const prettier = declared('prettier');
    const typescriptMissing = !declared(TYPESCRIPT);
    const sharedFrom = outdated(cwd, dependencies, sharedConfig);
    // An existing config that already uses the shared one was written for the
    // version it has, so Forge keeps that version.
    const config: EslintConfigPlan =
        detected.kind === 'none'
            ? { kind: 'create' }
            : detected.kind === 'already' && sharedFrom !== undefined
              ? { ...detected, outdated: sharedFrom }
              : detected;
    const existing = config.kind === 'already';
    // eslint-config-prettier is needed only where Forge writes or suggests its import.
    const usesPrettierConfig = prettier && !existing;
    const prettierFrom = usesPrettierConfig
        ? outdated(cwd, dependencies, PRETTIER_CONFIG)
        : undefined;
    const upgrades: EslintPlan['upgrades'] = [];

    if (sharedFrom !== undefined && !existing) {
        upgrades.push({ name: sharedConfig, from: sharedFrom });
    }

    if (prettierFrom !== undefined) {
        upgrades.push({ name: PRETTIER_CONFIG, from: prettierFrom });
    }

    const upgrading = (name: UpgradableName): boolean =>
        upgrades.some((upgrade) => upgrade.name === name);
    const packages = [
        ...(declared(ESLINT) ? [] : [spec(ESLINT)]),
        ...(declared(TYPESCRIPT_ESLINT) ? [] : [spec(TYPESCRIPT_ESLINT)]),
        ...(typescriptMissing ? [spec(TYPESCRIPT)] : []),
        ...(declared(sharedConfig) && !upgrading(sharedConfig)
            ? []
            : [spec(sharedConfig)]),
        ...(usesPrettierConfig &&
        (!declared(PRETTIER_CONFIG) || upgrading(PRETTIER_CONFIG))
            ? [spec(PRETTIER_CONFIG)]
            : []),
    ];
    const packageManager = detectPackageManager(cwd, manifest);
    const scripts = planScripts(manifest, SCRIPTS);

    if (scripts.add.length > 0) {
        assertManifestWritable(cwd);
    }

    return {
        cwd,
        packageManager,
        sharedConfig,
        packages,
        upgrades,
        install:
            packages.length > 0
                ? installCommand(packageManager, packages, {
                      workspaceRoot: isWorkspaceRoot(cwd),
                  })
                : undefined,
        prettier,
        typescriptMissing,
        config,
        scripts,
        legacy: legacySources(cwd, manifest),
        destructive: false,
    };
};
