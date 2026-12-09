import { setUpStatus } from '../status';
import type { Tool } from '../types';
import { addOxlint, isOxlintSetUp } from './index';
import { describePlan, reportResult } from './report';

/** `--force` has no effect: setting up oxlint never deletes anything. */
export const oxlintTool: Tool = {
    name: 'oxlint',
    label: 'oxlint',
    description: 'oxlint with @jakezneal/oxlint-config',
    status: (cwd) => setUpStatus(() => isOxlintSetUp(cwd)),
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
