import type { ToolMessage } from '../types';
import { LEGACY_KEY, LEGACY_KEY_SOURCE } from './detect';
import type { AddEslintResult } from './index';
import { PACKAGES, PRETTIER_CONFIG, VUE_CONFIG, spec } from './packages';
import type { EslintPlan } from './plan';
import { CONFIG_FILE, importName } from './render';

const IGNORE_FILE = '.eslintignore';

const plural = (word: string, items: readonly string[]): string =>
    `${word}${items.length === 1 ? '' : 's'}: ${items.join(', ')}`;

const legacyLine = (source: string): string =>
    source === LEGACY_KEY_SOURCE
        ? `Leave the ${LEGACY_KEY} key in package.json alone (ESLint 9 doesn't read it)`
        : `Leave ${source} alone (ESLint 9 doesn't read it)`;

/** The plan as lines to show before asking. Lists only the lines that apply. */
export const describePlan = (plan: EslintPlan): string[] => {
    const lines: string[] = [];

    if (plan.packages.length > 0) {
        lines.push(
            `Install with ${plan.packageManager}: ${plan.packages.join(', ')}`,
        );
    }

    for (const { name, from } of plan.upgrades) {
        lines.push(`Upgrade ${name} from ${from} to ${PACKAGES[name].range}`);
    }

    if (plan.config.kind === 'create') {
        lines.push(`Create ${CONFIG_FILE} with ${plan.sharedConfig}`);

        if (plan.prettier) {
            lines.push(
                `Turn off rules that clash with Prettier (${PRETTIER_CONFIG})`,
            );
        }
    }

    if (plan.scripts.add.length > 0) {
        lines.push(`Add ${plural('script', plan.scripts.add)}`);
    }

    if (plan.scripts.keep.length > 0) {
        lines.push(`Keep existing ${plural('script', plan.scripts.keep)}`);
    }

    return [...lines, ...plan.legacy.map(legacyLine)];
};

/** The config ESLint uses, for the old-format warnings to point at. */
const configInUse = (config: AddEslintResult['config']): string => {
    switch (config.action) {
        case 'already':
            return config.source;
        case 'manual':
            return config.sources.length === 1 && config.sources[0]
                ? config.sources[0]
                : 'your ESLint config';
        case 'created':
        case 'declined':
            return CONFIG_FILE;
    }
};

const legacyWarning = (source: string, config: string): ToolMessage => {
    if (source === LEGACY_KEY_SOURCE) {
        return {
            level: 'warn',
            text: `ESLint 9 doesn't read the ${LEGACY_KEY} key in package.json, so Forge left it alone. Move any rules you still need into ${config}, then remove the key.`,
        };
    }

    if (source === IGNORE_FILE) {
        return {
            level: 'warn',
            text: `ESLint 9 doesn't read ${IGNORE_FILE}, so Forge left it alone. Move its patterns into ${config} as ignores, then delete it.`,
        };
    }

    return {
        level: 'warn',
        text: `ESLint 9 doesn't read ${source}, so Forge left it alone. Move any rules you still need into ${config}, then delete it.`,
    };
};

/** How to upgrade a shared config Forge kept for an existing config. */
const keptVersion = (
    result: AddEslintResult,
    config: Extract<AddEslintResult['config'], { action: 'already' }>,
): ToolMessage[] => {
    if (config.outdated === undefined) {
        return [];
    }

    const name = importName(result.sharedConfig);

    return [
        {
            level: 'info',
            text: `Forge kept ${result.sharedConfig} ${config.outdated}. To upgrade to ${PACKAGES[result.sharedConfig].range}, change [${name}] to [...${name}] in ${config.source}, then install ${spec(result.sharedConfig)}.`,
        },
    ];
};

const isUpToDate = (result: AddEslintResult): boolean =>
    result.config.action === 'already' &&
    result.installed.length === 0 &&
    result.files.written.length === 0 &&
    result.files.changed.length === 0 &&
    result.scripts.added.length === 0;

/**
 * Whether to say which files the shared config lints: only when Forge installed
 * TypeScript, and not when it kept an older shared config, which lints other files.
 */
const describesLintedFiles = (result: AddEslintResult): boolean =>
    result.typescriptInstalled &&
    !(
        result.config.action === 'already' &&
        result.config.outdated !== undefined
    );

const lintedFiles = (result: AddEslintResult): string =>
    result.sharedConfig === VUE_CONFIG
        ? `${result.sharedConfig} lints TypeScript and .vue files only.`
        : `${result.sharedConfig} lints TypeScript files only (.ts, .tsx, .mts and .cts).`;

const manualIntro = (
    config: Extract<AddEslintResult['config'], { action: 'manual' }>,
): string => {
    const [source = ''] = config.sources;

    switch (config.reason) {
        case 'multiple':
            return `Found more than one ESLint config (${config.sources.join(', ')}), so Forge left them alone. Keep one and add this to its exported array:`;
        case 'notRegular':
            return `${source} isn't a regular file, so Forge left it alone. Add this to your ESLint config:`;
        case 'deprecatedShared':
            return `${source} uses @jakezneal/eslint-config, which is being replaced. Forge left it alone. Switch it to:`;
        case 'handWritten':
            return `${source} is hand-written, so Forge left it alone. Add this to its exported array:`;
    }
};

const configMessages = (result: AddEslintResult): ToolMessage[] => {
    const { config } = result;

    switch (config.action) {
        case 'created':
            return [{ level: 'success', text: `Created ${CONFIG_FILE}` }];
        case 'already':
            return [
                {
                    level: 'info',
                    text: `${config.source} already uses ${result.sharedConfig}`,
                },
                ...keptVersion(result, config),
            ];
        case 'manual':
            return [
                {
                    level: 'warn',
                    text: `${manualIntro(config)}\n\n${config.snippet}`,
                },
            ];
        case 'declined':
            return [];
    }
};

/** The result as lines to report, in the order the changes were made. */
export const reportResult = (result: AddEslintResult): ToolMessage[] => {
    if (result.config.action === 'declined') {
        return [{ level: 'info', text: 'Left ESLint unchanged' }];
    }

    const config = configInUse(result.config);
    const legacy = result.legacy.map((source) => legacyWarning(source, config));

    if (isUpToDate(result)) {
        return [
            { level: 'info', text: 'ESLint is already set up' },
            ...(result.config.action === 'already'
                ? keptVersion(result, result.config)
                : []),
            ...legacy,
        ];
    }

    return [
        ...(result.installed.length > 0
            ? [
                  {
                      level: 'success' as const,
                      text: `Installed with ${result.packageManager}: ${result.installed.join(', ')}`,
                  },
              ]
            : []),
        ...configMessages(result),
        ...(describesLintedFiles(result)
            ? [{ level: 'info' as const, text: lintedFiles(result) }]
            : []),
        ...(result.scripts.added.length > 0
            ? [
                  {
                      level: 'success' as const,
                      text: `Added ${plural('script', result.scripts.added)}`,
                  },
              ]
            : []),
        ...(result.scripts.kept.length > 0
            ? [
                  {
                      level: 'info' as const,
                      text: `Kept existing ${plural('script', result.scripts.kept)}`,
                  },
              ]
            : []),
        ...legacy,
    ];
};
