import { setUpStatus } from '../status';
import type { Tool } from '../types';
import { askGroups, askTools } from './ask';
import { addShield, isShieldInstalled } from './index';
import { describePlan, reportResult } from './report';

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
};
