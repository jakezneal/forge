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
import { detectConfig, type ManualReason } from './detect';
import { inspectIgnore, type Lockfile } from './ignore';
import {
    lastTailwind,
    mentionedPlugins,
    offerPlugins,
    pickPlugins,
    type PrettierPluginChooser,
    type PrettierPluginName,
    type PrettierPluginOffer,
} from './plugins';
import { SHARED_CONFIG } from './render';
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
    /** The plugins Forge offered to add, in order. Empty for `already`. */
    offeredPlugins: PrettierPluginOffer[];
    /** The offered plugins chosen, in offer order. */
    addedPlugins: PrettierPluginName[];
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

const forceMessage = (
    config: Extract<PrettierConfigPlan, { kind: 'migrate' }>,
): string =>
    config.from.kind === 'package'
        ? 'Removing the prettier key from package.json needs your OK. Re-run with --force to allow it.'
        : `Deleting ${config.source} needs your OK. Re-run with --force to allow it.`;

/**
 * True when Forge would change something other than the plugins: install
 * Prettier or the shared config, add a script, or create or add to
 * `.prettierignore`. Matches `hasChanges` in `index.ts`, plugins aside.
 */
const changesBesidesPlugins = (
    basePackages: string[],
    scripts: { add: ScriptName[] },
    ignore: PrettierIgnorePlan,
): boolean =>
    basePackages.length > 0 ||
    scripts.add.length > 0 ||
    ignore.kind === 'create' ||
    ignore.kind === 'append';

/**
 * Reads the project and works out what `addPrettier` would do. Writes nothing.
 * Throws `ForgeError` when Forge must stop before changing anything.
 *
 * Calls `choosePlugins` only when the choice can change something, after
 * every check that can stop the run. Without it, every offered plugin is
 * chosen.
 *
 * `mayDelete` says whether a migration may delete or remove the old config
 * (the caller confirms first, or passed --force). When false, a migration
 * stops with the --force error before `choosePlugins` is called.
 */
export const planPrettier = async (
    cwd: string,
    choosePlugins?: PrettierPluginChooser,
    mayDelete = true,
): Promise<PrettierPlan> => {
    const { manifest } = readManifest(cwd);
    const dependencies = declaredDependencies(manifest);

    checkPrettierVersion(cwd, dependencies);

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

    const packageManager = detectPackageManager(cwd, manifest);
    const scripts = planScripts(manifest, SCRIPTS);
    const needsManifestWrite =
        scripts.add.length > 0 ||
        (config.kind === 'migrate' && config.from.kind === 'package');

    if (needsManifestWrite) {
        assertManifestWritable(cwd);
    }

    const ignore = planIgnore(cwd);

    if (config.kind === 'migrate' && !mayDelete) {
        throw new ForgeError(forceMessage(config));
    }

    const undeclared = (name: string): boolean =>
        !Object.hasOwn(dependencies, name);
    const basePackages = ['prettier', SHARED_CONFIG].filter(undeclared);
    const offeredPlugins =
        config.kind === 'already'
            ? []
            : offerPlugins({
                  dependencies,
                  present:
                      config.kind === 'manual'
                          ? mentionedPlugins(cwd, config.sources, manifest)
                          : existingPlugins,
              });
    // A hand-written config is only asked about when the answer can change
    // something, so a settled project still runs without a terminal.
    const ask =
        choosePlugins !== undefined &&
        offeredPlugins.length > 0 &&
        (config.kind !== 'manual' ||
            offeredPlugins.some(({ installed }) => !installed) ||
            changesBesidesPlugins(basePackages, scripts, ignore));
    // The chooser gets a copy, so only the names offered here can be installed.
    const addedPlugins = ask
        ? pickPlugins(
              offeredPlugins,
              await choosePlugins(
                  offeredPlugins.map((offer) => ({ ...offer })),
              ),
          )
        : offeredPlugins.map(({ name }) => name);
    const plugins =
        config.kind === 'already'
            ? []
            : lastTailwind(unique([...addedPlugins, ...existingPlugins]));
    const packages = [...basePackages, ...addedPlugins.filter(undeclared)];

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
        offeredPlugins,
        addedPlugins,
        config,
        scripts,
        ignore,
        destructive: config.kind === 'migrate',
        needsManifestWrite,
    };
};
