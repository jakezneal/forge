import { PROMPT_CANCELLED } from '@jakezneal/cli-kit';
import { setUpStatus } from '../status';
import type { Tool } from '../types';
import { askGroups, askTools } from './ask';
import { addShield, isShieldInstalled, updateShield } from './index';
import {
    describeMemoryPlan,
    describePlan,
    describeUpdatePlan,
    reportResult,
    reportUpdateResult,
} from './report';

/**
 * `--force` has no effect: Forge never passes `--force` to shield, so shield
 * never replaces files it doesn't manage.
 */
export const shieldTool: Tool = {
    name: 'shield',
    label: 'shield',
    description:
        'Agent team for Claude Code, Codex and Cursor with @jakezneal/shield',
    status: (cwd) => setUpStatus(() => isShieldInstalled(cwd)),
    run: async ({ cwd, confirm }) =>
        reportResult(
            await addShield({
                cwd,
                // `confirm` is given only when Forge runs interactively (no
                // --yes), so it is also the signal to ask shield's questions.
                // With --yes, Forge installs engineering for the detected tools.
                ...(confirm && {
                    chooseGroups: askGroups,
                    chooseTools: askTools,
                    confirm: (plan) =>
                        confirm({
                            lines: describePlan(plan),
                            destructive: plan.destructive,
                        }),
                }),
            }),
        ),
    update: {
        isInstalled: isShieldInstalled,
        run: async ({ cwd, confirm }) =>
            reportUpdateResult(
                await updateShield({
                    cwd,
                    // With --yes there is no `confirm`: Forge updates without
                    // asking, and never moves the older memory logs.
                    ...(confirm && {
                        confirm: (plan) =>
                            confirm({
                                lines: describeUpdatePlan(plan),
                                destructive: plan.destructive,
                            }),
                        // The update is already applied when this is asked,
                        // so a cancel counts as No and the result still shows.
                        confirmMigration: (plan) =>
                            confirm({
                                title: 'shield memory',
                                question:
                                    "Move shield's older memory logs into records?",
                                lines: describeMemoryPlan(plan),
                                destructive: plan.destructive,
                            }).catch((error: unknown) => {
                                if (
                                    error instanceof Error &&
                                    error.name === PROMPT_CANCELLED
                                ) {
                                    return false;
                                }

                                throw error;
                            }),
                    }),
                }),
            ),
    },
};
