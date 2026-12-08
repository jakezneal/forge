import type { Tool } from '../types';
import { askHola } from './ask';
import { addHola } from './index';
import { describePlan, reportResult } from './report';

/** `--force` has no effect: setting up Hola never deletes anything. */
export const holaTool: Tool = {
    name: 'hola',
    label: 'Hola',
    description: 'Hola component scaffolding (@jakezneal/hola)',
    run: async ({ cwd, confirm }) =>
        reportResult(
            await addHola({
                cwd,
                // `confirm` is given only when Forge runs interactively (no
                // --yes), so it is also the signal to ask Hola's questions.
                // With --yes, Forge uses the settings it detects.
                ...(confirm && {
                    answer: askHola,
                    confirm: (plan) =>
                        confirm({
                            lines: describePlan(plan),
                            destructive: plan.destructive,
                        }),
                }),
            }),
        ),
};
