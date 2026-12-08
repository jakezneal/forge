import type { Tool } from '../types';
import { addOxlint } from './index';
import { describePlan, reportResult } from './report';

/** `--force` has no effect: setting up oxlint never deletes anything. */
export const oxlintTool: Tool = {
    name: 'oxlint',
    label: 'oxlint',
    description: 'oxlint with @jakezneal/oxlint-config',
    run: async ({ cwd, confirm }) =>
        reportResult(
            await addOxlint({
                cwd,
                confirm:
                    confirm &&
                    ((plan) =>
                        confirm({
                            lines: describePlan(plan),
                            destructive: plan.destructive,
                        })),
            }),
        ),
};
