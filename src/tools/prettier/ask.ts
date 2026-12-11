import { multiselect } from '@jakezneal/cli-kit';
import {
    PACKAGEJSON,
    SORT_IMPORTS,
    TAILWIND,
    type PrettierPluginName,
    type PrettierPluginOffer,
} from './plugins';

// The same words as the confirmation's, so a missing terminal reads the same
// whichever prompt comes first.
const WITHOUT_TERMINAL =
    'Forge needs a terminal to confirm changes. Pass --yes to apply them without asking.';

const HINTS: Record<PrettierPluginName, string> = {
    [PACKAGEJSON]: 'sorts package.json keys',
    [SORT_IMPORTS]: 'sorts imports, keeps unused ones',
    [TAILWIND]: 'sorts Tailwind CSS classes',
};

/**
 * Asks which of the offered plugins to add, with every one ticked to start.
 * An empty answer is allowed. Throws `PROMPT_CANCELLED` or
 * `PROMPT_NEEDS_TERMINAL` before any change.
 */
export const askPlugins = (offer: PrettierPluginOffer[]): Promise<string[]> =>
    multiselect({
        message: 'Which Prettier plugins should Forge add?',
        options: offer.map(({ name, installed }) => ({
            value: name,
            label: name,
            hint: installed ? `${HINTS[name]}, already installed` : HINTS[name],
        })),
        initialValues: offer.map(({ name }) => name),
        required: false,
        withoutTerminal: WITHOUT_TERMINAL,
    });
