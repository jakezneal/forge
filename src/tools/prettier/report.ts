import type { ToolMessage } from '../types';
import { IGNORE_FILE } from './ignore';
import type { AddPrettierResult } from './index';
import type { PrettierPlan } from './plan';
import { TAILWIND } from './plugins';
import { CONFIG_FILE, SHARED_CONFIG } from './render';

const PACKAGE_SOURCE = 'package.json';

const plural = (word: string, items: readonly string[]): string =>
    `${word}${items.length === 1 ? '' : 's'}: ${items.join(', ')}`;

/** The plan as lines to show before asking. Lists only the lines that apply. */
export const describePlan = (plan: PrettierPlan): string[] => {
    const lines: string[] = [];
    const { config, scripts, ignore } = plan;

    if (plan.packages.length > 0) {
        lines.push(
            `Install with ${plan.packageManager}: ${plan.packages.join(', ')}`,
        );
    }

    if (config.kind === 'create' || config.kind === 'migrate') {
        lines.push(`Create ${CONFIG_FILE}`);

        if (plan.addedPlugins.length > 0) {
            lines.push(`Add plugins: ${plan.addedPlugins.join(', ')}`);
        }
    }

    if (config.kind === 'migrate') {
        const moved = config.overrides;

        if (moved.length > 0) {
            lines.push(
                `Move options from ${config.source} into ${CONFIG_FILE}: ${moved.join(', ')}`,
            );
        }

        lines.push(
            config.from.kind === 'file'
                ? `Delete ${config.from.file}`
                : 'Remove the prettier key from package.json',
        );
    }

    if (scripts.add.length > 0) {
        lines.push(`Add ${plural('script', scripts.add)}`);
    }

    if (scripts.keep.length > 0) {
        lines.push(`Keep existing ${plural('script', scripts.keep)}`);
    }

    if (ignore.kind === 'create') {
        lines.push(`Create ${IGNORE_FILE}`);
    } else if (ignore.kind === 'append') {
        lines.push(`Add to ${IGNORE_FILE}: ${ignore.missing.join(', ')}`);
    }

    return lines;
};

const isUpToDate = (result: AddPrettierResult): boolean =>
    result.config.action === 'already' &&
    result.installed.length === 0 &&
    result.files.written.length === 0 &&
    result.files.changed.length === 0 &&
    result.files.removed.length === 0 &&
    result.scripts.added.length === 0;

const notRegularIgnore: ToolMessage = {
    level: 'warn',
    text: `${IGNORE_FILE} isn't a regular file, so Forge left it alone`,
};

const createdConfig = (result: AddPrettierResult): ToolMessage => ({
    level: 'success',
    text:
        result.plugins.length > 0
            ? `Created ${CONFIG_FILE} with plugins: ${result.plugins.join(', ')}`
            : `Created ${CONFIG_FILE}`,
});

const configMessages = (result: AddPrettierResult): ToolMessage[] => {
    const { config } = result;

    switch (config.action) {
        case 'created':
            return [createdConfig(result)];
        case 'migrated':
            return [
                createdConfig(result),
                ...(result.overrides.length > 0
                    ? [
                          {
                              level: 'info' as const,
                              text: `Kept these options from ${config.source} as overrides: ${result.overrides.join(', ')}. Remove any you no longer need.`,
                          },
                      ]
                    : []),
                ...result.files.removed.map((file) => ({
                    level: 'success' as const,
                    text: `Deleted ${file}`,
                })),
                ...(config.source === PACKAGE_SOURCE
                    ? [
                          {
                              level: 'success' as const,
                              text: 'Removed the prettier key from package.json',
                          },
                      ]
                    : []),
            ];
        case 'already':
            return [
                {
                    level: 'info',
                    text: `${config.source} already uses ${SHARED_CONFIG}`,
                },
            ];
        case 'manual': {
            const [source = ''] = config.sources;
            const intro =
                config.reason === 'multiple'
                    ? `Found more than one Prettier config (${config.sources.join(', ')}), so Forge left them alone. Keep one and add this to it:`
                    : `${source === PACKAGE_SOURCE ? 'The prettier key in package.json' : source} is hand-written, so Forge left it alone. Add this to it:`;

            const keepLast = result.plugins.includes(TAILWIND)
                ? `\n\nKeep ${TAILWIND} last in plugins.`
                : '';

            return [
                {
                    level: 'warn',
                    text: `${intro}\n\n${config.snippet}${keepLast}`,
                },
            ];
        }
        case 'declined':
            return [];
    }
};

const ignoreMessages = (result: AddPrettierResult): ToolMessage[] => {
    switch (result.ignore.action) {
        case 'created':
            return [{ level: 'success', text: `Created ${IGNORE_FILE}` }];
        case 'appended':
            return [
                {
                    level: 'success',
                    text: `Added to ${IGNORE_FILE}: ${result.ignore.lines.join(', ')}`,
                },
            ];
        case 'unchanged':
            return [
                {
                    level: 'info',
                    text: `${IGNORE_FILE} already lists the lockfiles`,
                },
            ];
        case 'notRegular':
            return [notRegularIgnore];
    }
};

/** The result as lines to report, in the order the changes were made. */
export const reportResult = (result: AddPrettierResult): ToolMessage[] => {
    if (result.config.action === 'declined') {
        return [{ level: 'info', text: 'Left Prettier unchanged' }];
    }

    if (isUpToDate(result)) {
        return [
            { level: 'info', text: 'Prettier is already set up' },
            ...(result.ignore.action === 'notRegular'
                ? [notRegularIgnore]
                : []),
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
        ...ignoreMessages(result),
    ];
};
