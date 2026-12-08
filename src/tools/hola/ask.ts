import { confirm, select, text } from '@jakezneal/cli-kit';
import type { HolaDefaults } from './detect';
import {
    normaliseDefaultPath,
    normalisePrefix,
    pathProblem,
    prefixProblem,
    type Framework,
    type HolaSettings,
} from './settings';

const WITHOUT_TERMINAL =
    'Forge needs a terminal to ask how to set up Hola. Pass --yes to use the detected settings.';

interface FrameworkOption {
    value: Framework;
    label: string;
    hint?: string;
}

const frameworkOption = (
    value: Framework,
    label: string,
    detected: boolean,
): FrameworkOption => ({
    value,
    label,
    ...(detected ? { hint: 'detected' } : {}),
});

/**
 * Asks Hola's setup questions, starting from what Forge detected, and
 * returns the cleaned answers. Blank text answers become undefined.
 * Throws `PROMPT_CANCELLED` or `PROMPT_NEEDS_TERMINAL` before any change.
 */
export const askHola = async (
    defaults: HolaDefaults,
): Promise<HolaSettings> => {
    const framework = await select<FrameworkOption[], Framework>({
        message: 'Which framework does this project use? (for Hola)',
        options: [
            frameworkOption('react', 'React', defaults.detected.react),
            frameworkOption('vue', 'Vue', defaults.detected.vue),
        ],
        ...(defaults.framework === undefined
            ? {}
            : { initialValue: defaults.framework }),
        withoutTerminal: WITHOUT_TERMINAL,
    });
    const storybook = await confirm({
        message: 'Does this project use Storybook?',
        initialValue: defaults.storybook,
        withoutTerminal: WITHOUT_TERMINAL,
    });
    const tests = await confirm({
        message: 'Does this project have unit tests (Vitest)?',
        initialValue: defaults.tests,
        withoutTerminal: WITHOUT_TERMINAL,
    });
    const defaultPath = normaliseDefaultPath(
        await text({
            message: 'Default component path (optional)',
            placeholder: 'e.g. src/components',
            validate: pathProblem,
            withoutTerminal: WITHOUT_TERMINAL,
        }),
    );
    const prefix = normalisePrefix(
        await text({
            message: 'Component name prefix (optional)',
            placeholder: 'e.g. App',
            validate: prefixProblem,
            withoutTerminal: WITHOUT_TERMINAL,
        }),
    );

    return {
        framework,
        storybook,
        tests,
        ...(defaultPath === undefined ? {} : { defaultPath }),
        ...(prefix === undefined ? {} : { prefix }),
    };
};
