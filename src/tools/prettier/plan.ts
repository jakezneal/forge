import { isRecord } from '@jakezneal/cli-kit';
import { join } from 'node:path';
import { ForgeError } from '../../errors';
import { existingAt } from '../../project/files';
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
import { detectConfig, type ManualReason } from './detect';
import { inspectIgnore, type Lockfile } from './ignore';
import { ORGANIZE_IMPORTS, SHARED_CONFIG } from './render';
import { prettierVersion } from './version';

export const SCRIPTS = {
    format: 'prettier --write .',
    'format:check': 'prettier --check .',
} as const;

export type ScriptName = keyof typeof SCRIPTS;

export type PrettierConfigPlan =
    | { kind: 'create' }
    | {
          kind: 'migrate';
          from: { kind: 'file'; file: string } | { kind: 'package' };
          source: string;
          /** Options written as overrides: all but `$schema` and `plugins`. */
          options: Record<string, unknown>;
          /** Every option kept from the source, in order, for reporting. */
          overrides: string[];
      }
    | { kind: 'already'; source: string }
    | { kind: 'manual'; sources: string[]; reason: ManualReason };

export type PrettierIgnorePlan =
    | { kind: 'create' }
    | { kind: 'append'; missing: Lockfile[] }
    | { kind: 'unchanged' }
    | { kind: 'notRegular' };

export interface PrettierPlan {
    cwd: string;
    packageManager: PackageManagerType;
    /** Packages to install, in order. Empty when everything is declared. */
    packages: string[];
    install: InstallCommand | undefined;
    /** The `plugins` for the new config, or for the manual snippet. */
    plugins: string[];
    config: PrettierConfigPlan;
    scripts: { add: ScriptName[]; keep: ScriptName[] };
    ignore: PrettierIgnorePlan;
    /** True only when an old config is deleted or removed. */
    destructive: boolean;
    needsManifestWrite: boolean;
}

const unique = (values: string[]): string[] => [...new Set(values)];

const checkPrettierVersion = (
    cwd: string,
    dependencies: Record<string, unknown>,
): void => {
    const declared = dependencies.prettier;

    if (typeof declared !== 'string') {
        return;
    }

    const found = prettierVersion(cwd, declared);

    if (found && found.major < 3) {
        throw new ForgeError(
            `Prettier ${found.version} is installed. Forge needs Prettier 3 or later, so upgrade Prettier first.`,
        );
    }
};

const planScripts = (manifest: Manifest): PrettierPlan['scripts'] => {
    const names = Object.keys(SCRIPTS) as ScriptName[];
    const scripts = manifest.scripts;

    // A `scripts` field that isn't an object is left exactly as it is.
    if (
        scripts !== undefined &&
        !(isRecord(scripts) && !Array.isArray(scripts))
    ) {
        return { add: [], keep: names };
    }

    const existing = scripts ?? {};

    return {
        add: names.filter((name) => !Object.hasOwn(existing, name)),
        keep: names.filter((name) => Object.hasOwn(existing, name)),
    };
};

const planIgnore = (cwd: string): PrettierIgnorePlan => {
    const state = inspectIgnore(cwd);

    switch (state.kind) {
        case 'absent':
            return { kind: 'create' };
        case 'notRegular':
            return { kind: 'notRegular' };
        case 'file':
            return state.missing.length > 0
                ? { kind: 'append', missing: state.missing }
                : { kind: 'unchanged' };
    }
};

/**
 * Reads the project and works out what `addPrettier` would do. Writes nothing.
 * Throws `ForgeError` when Forge must stop before changing anything.
 */
export const planPrettier = (cwd: string): PrettierPlan => {
    const { manifest } = readManifest(cwd);
    const dependencies = declaredDependencies(manifest);

    checkPrettierVersion(cwd, dependencies);

    const typescript = Object.hasOwn(dependencies, 'typescript');
    const detected = detectConfig(cwd, manifest);
    let config: PrettierConfigPlan;
    let existingPlugins: string[] = [];

    switch (detected.kind) {
        case 'none':
            config = { kind: 'create' };
            break;
        case 'data': {
            const { $schema: _schema, plugins, ...options } = detected.options;

            existingPlugins = Array.isArray(plugins)
                ? (plugins as string[])
                : [];
            config = {
                kind: 'migrate',
                from: detected.from,
                source: detected.source,
                options,
                overrides: Object.keys(detected.options).filter(
                    (key) => key !== '$schema',
                ),
            };
            break;
        }
        default:
            config = detected;
    }

    const plugins =
        config.kind === 'already'
            ? []
            : unique([
                  ...(typescript ? [ORGANIZE_IMPORTS] : []),
                  ...existingPlugins,
              ]);
    const wanted = [
        'prettier',
        SHARED_CONFIG,
        ...(typescript && config.kind !== 'already' ? [ORGANIZE_IMPORTS] : []),
    ];
    const packages = wanted.filter(
        (name) => !Object.hasOwn(dependencies, name),
    );
    const packageManager = detectPackageManager(cwd, manifest);
    const scripts = planScripts(manifest);
    const needsManifestWrite =
        scripts.add.length > 0 ||
        (config.kind === 'migrate' && config.from.kind === 'package');

    if (
        needsManifestWrite &&
        existingAt(join(cwd, 'package.json')) !== 'file'
    ) {
        throw new ForgeError(
            "package.json is a symlink or not a regular file, so Forge can't edit it safely. Nothing was changed.",
        );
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
        plugins,
        config,
        scripts,
        ignore: planIgnore(cwd),
        destructive: config.kind === 'migrate',
        needsManifestWrite,
    };
};
