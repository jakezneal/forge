import { setUpStatus } from '../status';
import type { Tool } from '../types';
import { askPlugins } from './ask';
import { addPrettier, isPrettierSetUp } from './index';
import { describePlan, reportResult } from './report';

export const prettierTool: Tool = {
    name: 'prettier',
    label: 'Prettier',
    description: 'Prettier with @jakezneal/prettier-config',
    status: (cwd) => setUpStatus(() => isPrettierSetUp(cwd)),
    run: async ({ cwd, force, confirm }) =>
        reportResult(
            await addPrettier({
                cwd,
                force,
                // `confirm` is given only when Forge runs interactively (no
                // --yes), so it is also the signal to ask which plugins to
                // add. With --yes, every offered plugin is added.
                ...(confirm && {
                    choosePlugins: askPlugins,
                    confirm: (plan) =>
                        confirm({
                            lines: describePlan(plan),
                            destructive: plan.destructive,
                        }),
                }),
            }),
        ),
};
