import type { Tool } from '../types';
import { addEslint } from './index';
import { describePlan, reportResult } from './report';

/** `--force` has no effect: setting up ESLint never deletes anything. */
export const eslintTool: Tool = {
    name: 'eslint',
    label: 'ESLint',
    description: 'ESLint with @jakezneal/eslint-config-basic or -vue',
    run: async ({ cwd, confirm }) =>
        reportResult(
            await addEslint({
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
