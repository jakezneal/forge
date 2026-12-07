import type { Tool } from '../types';
import { addPrettier } from './index';
import { describePlan, reportResult } from './report';

export const prettierTool: Tool = {
    name: 'prettier',
    label: 'Prettier',
    description: 'Prettier with @jakezneal/prettier-config',
    run: async ({ cwd, force, confirm }) =>
        reportResult(
            await addPrettier({
                cwd,
                force,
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
