import type { ToolMessage } from '../types';
import type { AddOxlintResult } from './index';
import { PACKAGES, SHARED_CONFIG } from './packages';
import { SCRIPTS, type OxlintPlan, type ScriptName } from './plan';

const plural = (word: string, items: readonly string[]): string =>
    `${word}${items.length === 1 ? '' : 's'}: ${items.join(', ')}`;

/** The plan as lines to show before asking. Lists only the lines that apply. */
export const describePlan = (plan: OxlintPlan): string[] => {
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
        lines.push(`Create ${plan.configFile} with ${SHARED_CONFIG}`);
    }

    if (plan.scripts.add.length > 0) {
        lines.push(`Add ${plural('script', plan.scripts.add)}`);
    }

    if (plan.scripts.keep.length > 0) {
        lines.push(`Keep existing ${plural('script', plan.scripts.keep)}`);
    }

    if (plan.eslint.length > 0) {
        lines.push(`Leave ESLint alone (${plan.eslint.join(', ')})`);
    }

    return lines;
};

const switchTo = (name: ScriptName): string => `${name} to "${SCRIPTS[name]}"`;

/** How to switch from ESLint, naming any kept scripts that don't run oxlint. */
const eslintNote = (result: AddOxlintResult): ToolMessage[] => {
    if (result.eslint.length === 0) {
        return [];
    }

    const sources = result.eslint.join(', ');
    const { custom } = result.scripts;

    if (custom.length === 0) {
        return [
            {
                level: 'info',
                text: `Forge left ESLint alone (${sources}). Remove it once oxlint covers what you need.`,
            },
        ];
    }

    return [
        {
            level: 'warn',
            text: `Forge left ESLint alone (${sources}) and kept your existing ${plural('script', custom)}. To switch to oxlint, change ${custom.map(switchTo).join(' and ')}, then remove ESLint.`,
        },
    ];
};

const manualIntro = (
    result: AddOxlintResult,
    config: Extract<AddOxlintResult['config'], { action: 'manual' }>,
): string => {
    const [source = ''] = config.sources;

    switch (config.reason) {
        case 'multiple':
            return `Found more than one oxlint config (${config.sources.join(', ')}), and oxlint won't run with more than one, so Forge left them alone. Keep one ${result.configFile} and add this to its defineConfig call:`;
        case 'notRegular':
            return `${source} isn't a regular file, so Forge left it alone. Add this to your oxlint config's defineConfig call:`;
        case 'json':
            return `${source} can't extend a package, so Forge left it alone. Create ${result.configFile} with the text below, move your settings into it after extends, then delete ${source} (oxlint won't load both):`;
        case 'handWritten':
            return `${source} is hand-written, so Forge left it alone. Add this to its defineConfig call:`;
    }
};

const configMessages = (result: AddOxlintResult): ToolMessage[] => {
    const { config } = result;

    switch (config.action) {
        case 'created':
            return [
                { level: 'success', text: `Created ${result.configFile}` },
                ...(result.oldNode === undefined
                    ? []
                    : [
                          {
                              level: 'warn' as const,
                              text: `oxlint needs Node 22.18 or later to load ${result.configFile}, and Forge is running on Node ${result.oldNode}.`,
                          },
                      ]),
            ];
        case 'already':
            return [
                {
                    level: 'info',
                    text: `${config.source} already uses ${SHARED_CONFIG}`,
                },
            ];
        case 'manual':
            return [
                {
                    level: 'warn',
                    text: `${manualIntro(result, config)}\n\n${config.snippet.trimEnd()}`,
                },
            ];
        case 'declined':
            return [];
    }
};

const isUpToDate = (result: AddOxlintResult): boolean =>
    result.config.action === 'already' &&
    result.installed.length === 0 &&
    result.files.written.length === 0 &&
    result.files.changed.length === 0 &&
    result.scripts.added.length === 0;

/** The result as lines to report, in the order the changes were made. */
export const reportResult = (result: AddOxlintResult): ToolMessage[] => {
    if (result.config.action === 'declined') {
        return [{ level: 'info', text: 'Left oxlint unchanged' }];
    }

    if (isUpToDate(result)) {
        return [
            { level: 'info', text: 'oxlint is already set up' },
            ...eslintNote(result),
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
        ...eslintNote(result),
    ];
};
