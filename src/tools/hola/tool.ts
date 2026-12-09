import { declaredDependencies, readManifest } from '../../project/package-json';
import { ALREADY_SET_UP } from '../status';
import type { Tool, ToolStatus } from '../types';
import { askHola } from './ask';
import { detectDefaults } from './detect';
import { addHola, isHolaSetUp } from './index';
import { describePlan, reportResult } from './report';

/**
 * Hola starts unticked when it's set up, or when the project declares
 * neither React nor Vue (Hola supports only those). A set-up check that
 * throws counts as not set up; any other failure leaves Hola ticked, so its
 * own error shows when it runs.
 */
const holaStatus = async (cwd: string): Promise<ToolStatus> => {
    if (await isHolaSetUp(cwd).catch(() => false)) {
        return { ticked: false, note: ALREADY_SET_UP };
    }

    try {
        const { detected } = detectDefaults(
            declaredDependencies(readManifest(cwd).manifest),
        );

        return detected.react || detected.vue
            ? { ticked: true }
            : { ticked: false, note: 'no React or Vue found' };
    } catch {
        return { ticked: true };
    }
};

/** `--force` has no effect: setting up Hola never deletes anything. */
export const holaTool: Tool = {
    name: 'hola',
    label: 'Hola',
    description: 'Hola component scaffolding with @jakezneal/hola',
    status: holaStatus,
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
