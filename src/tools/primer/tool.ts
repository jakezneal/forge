import { setUpStatus } from '../status';
import type { Tool } from '../types';
import { primerPrompts } from './ask';
import { addPrimer, isPrimerSetUp } from './index';
import { describePlan, reportResult } from './report';

/**
 * `--force` has no effect: with --yes an existing AGENTS.md is always kept,
 * because no one is there to review a merge or replace, and adding the
 * CLAUDE.md import removes nothing.
 */
export const primerTool: Tool = {
    name: 'primer',
    label: 'Primer',
    description: 'AGENTS.md, CLAUDE.md and skills with @jakezneal/primer',
    status: (cwd) => setUpStatus(() => isPrimerSetUp(cwd)),
    run: async ({ cwd, confirm }) =>
        reportResult(
            await addPrimer({
                cwd,
                // `confirm` is given only when Forge runs interactively (no
                // --yes), so it is also the signal to ask Primer's questions
                // and offer Claude Code. With --yes, Forge uses what it
                // detects and keeps an existing AGENTS.md.
                ...(confirm && {
                    ...primerPrompts({ cwd }),
                    confirm: (plan) =>
                        confirm({
                            lines: describePlan(plan),
                            destructive: plan.destructive,
                        }),
                }),
            }),
            // With `confirm`, the skills chooser is asked whenever there's a
            // skill to offer, so the suggested ones have already been shown.
            { skillsAsked: confirm !== undefined },
        ),
};
