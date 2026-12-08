import type { PackageManagerType } from '../../project/package-manager';
import type { ToolMessage } from '../types';
import type { AddHolaResult } from './index';
import type { HolaPlan } from './plan';
import { CONFIG_FILE } from './render';
import type { HolaSettings } from './settings';

const FRAMEWORK_LABELS = { react: 'React', vue: 'Vue' } as const;

const RUN_SCRIPT: Record<PackageManagerType, string> = {
    npm: 'npm run make:component --',
    pnpm: 'pnpm make:component',
    yarn: 'yarn make:component',
    bun: 'bun run make:component',
};

/**
 * The command to make an example component. Hola puts the prefix before every
 * name and the default path before every folder, so when Forge set either the
 * example leaves it out.
 */
const nextStep = (result: AddHolaResult): string => {
    const { config } = result;
    const settings = config.action === 'created' ? config.settings : undefined;
    const folder = settings?.defaultPath === undefined ? 'ui/' : '';
    const name = settings?.prefix === undefined ? 'AppAlert' : 'Alert';

    return `${RUN_SCRIPT[result.packageManager]} ${folder}${name}`;
};

const TESTS_NEED_STORYBOOK = `Hola's test files import the component's stories, so they need Storybook too. Turn storybook on in ${CONFIG_FILE}, or turn tests off.`;

const plural = (word: string, items: readonly string[]): string =>
    `${word}${items.length === 1 ? '' : 's'}: ${items.join(', ')}`;

const yesNo = (value: boolean): string => (value ? 'yes' : 'no');

const describeSettings = (settings: HolaSettings): string =>
    [
        `Storybook: ${yesNo(settings.storybook)}`,
        `tests: ${yesNo(settings.tests)}`,
        ...(settings.defaultPath === undefined
            ? []
            : [`default path: ${settings.defaultPath}`]),
        ...(settings.prefix === undefined
            ? []
            : [`prefix: ${settings.prefix}`]),
    ].join(', ');

/** The plan as lines to show before asking. Lists only the lines that apply. */
export const describePlan = (plan: HolaPlan): string[] => {
    const lines: string[] = [];

    if (plan.packages.length > 0) {
        lines.push(
            `Install with ${plan.packageManager}: ${plan.packages.join(', ')}`,
        );
    }

    if (plan.config.kind === 'create') {
        const { settings } = plan.config;

        lines.push(
            `Create ${CONFIG_FILE} for ${FRAMEWORK_LABELS[settings.framework]} (${describeSettings(settings)})`,
        );
    } else {
        lines.push(
            `Leave ${plan.config.source} alone (Hola already has a config)`,
        );
    }

    if (plan.scripts.add.length > 0) {
        lines.push(`Add ${plural('script', plan.scripts.add)}`);
    }

    if (plan.scripts.keep.length > 0) {
        lines.push(`Keep existing ${plural('script', plan.scripts.keep)}`);
    }

    return lines;
};

const isUpToDate = (result: AddHolaResult): boolean =>
    result.config.action === 'already' &&
    result.installed.length === 0 &&
    result.files.written.length === 0 &&
    result.files.changed.length === 0 &&
    result.scripts.added.length === 0;

const configMessages = (config: AddHolaResult['config']): ToolMessage[] => {
    switch (config.action) {
        case 'created':
            return [{ level: 'success', text: `Created ${CONFIG_FILE}` }];
        case 'already':
            return [
                {
                    level: 'info',
                    text: `${config.source} already exists, so Forge left it alone`,
                },
            ];
        case 'declined':
            return [];
    }
};

/** The result as lines to report, in the order the changes were made. */
export const reportResult = (result: AddHolaResult): ToolMessage[] => {
    if (result.config.action === 'declined') {
        return [{ level: 'info', text: 'Left Hola unchanged' }];
    }

    if (isUpToDate(result)) {
        return [{ level: 'info', text: 'Hola is already set up' }];
    }

    const { config } = result;

    return [
        ...(result.installed.length > 0
            ? [
                  {
                      level: 'success' as const,
                      text: `Installed with ${result.packageManager}: ${result.installed.join(', ')}`,
                  },
              ]
            : []),
        ...configMessages(config),
        ...(result.scripts.added.length > 0
            ? [
                  {
                      level: 'success' as const,
                      text: `Added ${plural('script', result.scripts.added)}`,
                  },
                  {
                      level: 'info' as const,
                      text: `Make a component with: ${nextStep(result)}`,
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
        ...(config.action === 'created' &&
        config.settings.tests &&
        !config.settings.storybook
            ? [{ level: 'warn' as const, text: TESTS_NEED_STORYBOOK }]
            : []),
    ];
};
