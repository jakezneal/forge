import { log } from '@clack/prompts';
import { PROMPT_CANCELLED, PROMPT_NEEDS_TERMINAL } from '@jakezneal/cli-kit';
import type { ToolMessage } from '../tools';

export const WITHOUT_TERMINAL =
    'Forge needs a terminal to confirm changes. Pass --yes to apply them without asking.';

export const report = (messages: ToolMessage[]): void => {
    for (const { level, text } of messages) {
        log[level](text);
    }
};

export const isPromptError = (error: unknown): boolean =>
    error instanceof Error &&
    (error.name === PROMPT_CANCELLED || error.name === PROMPT_NEEDS_TERMINAL);

export const fail = (error: unknown): void => {
    process.exitCode = 1;
    log.error(error instanceof Error ? error.message : String(error));
};
