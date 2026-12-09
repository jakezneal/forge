import type { ToolStatus } from './types';

/** The picker note for a tool Forge would change nothing in. */
export const ALREADY_SET_UP = 'already set up';

/**
 * A tool's picker status from its set-up check: unticked with
 * `already set up` when the check is true, otherwise ticked. A check that
 * throws leaves the tool ticked, so its own error shows when it runs.
 */
export const setUpStatus = async (
    check: () => Promise<boolean> | boolean,
): Promise<ToolStatus> => {
    try {
        return (await check())
            ? { ticked: false, note: ALREADY_SET_UP }
            : { ticked: true };
    } catch {
        return { ticked: true };
    }
};
