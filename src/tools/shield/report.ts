import type { ToolMessage } from '../types';
import type { AddShieldResult } from './index';
import type { ShieldMemoryPlan, ShieldMemoryResult } from './memory';
import {
    AGENT_TOOL_LABELS,
    MANIFEST_FILE,
    MEMORY_RECORDS,
    MEMORY_SCRIPT,
    UPDATE_COMMAND,
    type AgentTool,
} from './package';
import type { ShieldPlan } from './plan';
import type { ShieldChange } from './run';
import type { ShieldUpdatePlan, UpdateShieldResult } from './update';

const NEXT_STEP =
    'Next: commit the new files, start a new session in your agent tool, then run /shield-init ($shield-init in Codex).';

const ALREADY = `shield is already set up (${MANIFEST_FILE} exists). To update it, run: ${UPDATE_COMMAND}`;

/** A change to a file at the project root, as a plan line. */
const rootLine = ({ label, path }: ShieldChange): string => {
    switch (label) {
        case 'created':
            return `Create ${path}`;
        case 'updated':
            return `Add shield's section to ${path}`;
        default:
            return `${label} ${path}`;
    }
};

/**
 * shield's plan as lines to show before asking: what it installs, the files
 * it adds in folders (as a count), each change at the project root, then
 * shield's notes and warnings.
 */
export const describePlan = (plan: ShieldPlan): string[] => {
    const inFolders = plan.changes.filter(({ path }) => path.includes('/'));
    const atRoot = plan.changes.filter(({ path }) => !path.includes('/'));
    const folders = [
        ...new Set(inFolders.map(({ path }) => path.split('/')[0])),
    ];
    const tools = plan.tools.map((tool) => AGENT_TOOL_LABELS[tool]).join(', ');
    const groups = plan.groups.map(({ name }) => name).join(', ');

    return [
        `Install shield ${plan.version} for ${tools} with the ${groups} roles`,
        ...(inFolders.length > 0
            ? [
                  `Add ${inFolders.length} ${inFolders.length === 1 ? 'file' : 'files'} under ${folders.join(', ')}`,
              ]
            : []),
        ...atRoot.map(rootLine),
        ...plan.notes.map((note) => `Note: ${note}`),
        ...plan.warnings.map((warning) => `Note: ${warning}`),
    ];
};

/** The result as lines to report. */
export const reportResult = (result: AddShieldResult): ToolMessage[] => {
    switch (result.action) {
        case 'declined':
            return [{ level: 'info', text: 'Left shield unchanged' }];
        case 'already':
            return [{ level: 'info', text: ALREADY }];
        case 'installed':
            return [
                {
                    level: 'success',
                    text: `Set up shield ${result.version ?? ''} (${result.count} ${result.count === 1 ? 'change' : 'changes'})`,
                },
                ...result.warnings.map((text): ToolMessage => ({
                    level: 'warn',
                    text,
                })),
                { level: 'info', text: NEXT_STEP },
            ];
    }
};

const UPDATE_NEXT_STEP =
    'Next: review and commit the changes, then start a new session in your agent tool.';

/** The most `keep` and `skipped` notes the memory plan shows. */
const MAX_MEMORY_NOTES = 20;

/** `1 file` or `2 files`. */
const count = (n: number, one: string, many: string): string =>
    `${n} ${n === 1 ? one : many}`;

const toolLabels = (tools: readonly AgentTool[]): string =>
    tools.map((tool) => AGENT_TOOL_LABELS[tool]).join(', ');

/** The verb for each kind of change Forge counts in an update plan. */
const COUNTED: Record<string, string> = {
    updated: 'Update',
    added: 'Add',
    restored: 'Restore',
    removed: 'Remove',
};

/** A change to a file at the project root, as an update plan line. */
const updateRootLine = ({ label, path }: ShieldChange): string => {
    switch (label) {
        case 'created':
            return `Create ${path}`;
        case 'updated':
            return `Update shield's section in ${path}`;
        default:
            return `${label} ${path}`;
    }
};

/**
 * shield's update plan as lines to show before asking: the headline, a
 * count of the files updated, added, restored and removed in folders (the
 * removed ones by name), each change at the project root, the files you
 * edited that shield keeps, then shield's notes and warnings. Other labels
 * show as `<label> <path>`. The manifest shield rewrites isn't listed.
 */
export const describeUpdatePlan = (plan: ShieldUpdatePlan): string[] => {
    const tools = toolLabels(plan.tools);
    const roles = plan.roles.length > 0 ? ` (${plan.roles.join(', ')})` : '';
    const action =
        plan.from === undefined
            ? `Update shield from an unknown version to ${plan.to}`
            : plan.from === plan.to
              ? `Refresh shield ${plan.to}`
              : `Update shield ${plan.from} to ${plan.to}`;
    const inFolders = plan.changes.filter(
        ({ path }) => path.includes('/') && path !== MANIFEST_FILE,
    );
    const atRoot = plan.changes.filter(({ path }) => !path.includes('/'));
    const counted = Object.entries(COUNTED).flatMap(([label, verb]) => {
        const paths = inFolders
            .filter((change) => change.label === label)
            .map(({ path }) => path);

        if (paths.length === 0) {
            return [];
        }

        const files = count(paths.length, 'file', 'files');

        return label === 'removed'
            ? [`${verb} ${files}: ${paths.join(', ')}`]
            : [
                  `${verb} ${files} under ${[...new Set(paths.map((path) => path.split('/')[0]))].join(', ')}`,
              ];
    });
    const others = inFolders
        .filter(({ label }) => !Object.hasOwn(COUNTED, label))
        .map(({ label, path }) =>
            label === 'created' ? `Create ${path}` : `${label} ${path}`,
        );

    return [
        `${action} for ${tools}, keeping its roles${roles}`,
        ...counted,
        ...atRoot.map(updateRootLine),
        ...others,
        ...(plan.kept.length > 0
            ? [
                  `Keep ${count(plan.kept.length, 'file', 'files')} you edited, and write shield's new version beside each as <file>.shield-new: ${plan.kept.join(', ')}`,
              ]
            : []),
        ...plan.notes.map((note) => `Note: ${note}`),
        ...plan.warnings.map((warning) => `Note: ${warning}`),
    ];
};

/**
 * shield's plan for the older memory logs as lines to show before asking:
 * a line for each log with entries to move (or that shield deletes with
 * nothing to move), entries with no date, shield's
 * `keep` and `skipped` lines (at most 20), then a reminder to commit first
 * and how to see every entry.
 */
export const describeMemoryPlan = (plan: ShieldMemoryPlan): string[] => {
    const logs = plan.logs.flatMap(
        ({ path, move, already, keep, deleted, skipped }) => {
            if (move + already > 0) {
                return [
                    `${path}: move ${count(move, 'entry', 'entries')} into ${MEMORY_RECORDS}/${already > 0 ? `, remove ${already} already in records` : ''}${keep > 0 ? `, keep ${keep} it can't move` : ''}${deleted ? ', then delete the log' : ', and keep the log'}`,
                ];
            }

            // shield deletes a log holding only its blank template too.
            return deleted && skipped === undefined
                ? [`${path}: nothing to move, then delete the log`]
                : [];
        },
    );
    const undated =
        plan.undated === 0
            ? []
            : [
                  plan.undated === 1
                      ? `Note: 1 entry has no date, so its record gets today's date (${plan.today})`
                      : `Note: ${plan.undated} entries have no date, so their records get today's date (${plan.today})`,
              ];
    const notes = plan.notes
        .slice(0, MAX_MEMORY_NOTES)
        .map((note) => `Note: ${note}`);
    const more = plan.notes.length - MAX_MEMORY_NOTES;

    return [
        ...logs,
        ...undated,
        ...notes,
        ...(more > 0 ? [`Note: … and ${more} more`] : []),
        'Note: Commit any changes to .memory first: once a log is changed or deleted, only git can restore it.',
        `Note: To see every entry, run: node ${MEMORY_SCRIPT} migrate`,
    ];
};

/** What happened to the older memory logs, as lines to report. */
const memoryMessages = (memory: ShieldMemoryResult): ToolMessage[] => {
    switch (memory.action) {
        case 'skipped':
            return [{ level: 'warn', text: memory.reason ?? '' }];
        case 'declined':
            return [
                {
                    level: 'info',
                    text: `Left shield's older memory logs as they are. To move them later, rerun ${UPDATE_COMMAND}.`,
                },
            ];
        case 'pending':
            return [
                {
                    level: 'info',
                    text: `shield's older memory logs have ${count(memory.entries, 'entry', 'entries')} to move into ${MEMORY_RECORDS}/. Forge moves them only after you confirm: rerun ${UPDATE_COMMAND} without --yes.`,
                },
            ];
        case 'moved':
            return [
                {
                    level: 'success',
                    text: `Moved shield's older memory logs into ${MEMORY_RECORDS}/${memory.records === undefined ? '' : ` (${count(memory.records, 'record', 'records')} written)`}`,
                },
                ...memory.logs.map(({ path, deleted, keep }): ToolMessage => ({
                    level: 'info',
                    text: deleted
                        ? `${path} was deleted`
                        : keep > 0
                          ? `${path} keeps the entries shield couldn't move; fix them and rerun ${UPDATE_COMMAND}, or move them by hand`
                          : // Only text outside any entry is left.
                            `${path} keeps text shield couldn't move`,
                })),
            ];
    }
};

/** The warning for edited files the update kept, each with a `.shield-new` copy. */
export const keptWarning = (kept: string[]): string =>
    `Kept ${count(kept.length, 'file', 'files')} you edited. Merge each <file>.shield-new into its file, then delete the copy: ${kept.join(', ')}`;

/** The update's result as lines to report. */
export const reportUpdateResult = (
    result: UpdateShieldResult,
): ToolMessage[] => {
    if (result.action === 'declined') {
        return [{ level: 'info', text: 'Left shield unchanged' }];
    }

    const memory = result.memory ? memoryMessages(result.memory) : [];
    const warnings = result.warnings.map((text): ToolMessage => ({
        level: 'warn',
        text,
    }));

    if (result.action === 'up-to-date') {
        return [
            {
                level: 'info',
                text: `shield ${result.to} is already up to date`,
            },
            ...warnings,
            ...memory,
            ...(result.memory?.action === 'moved'
                ? [{ level: 'info' as const, text: UPDATE_NEXT_STEP }]
                : []),
        ];
    }

    return [
        {
            level: 'success',
            text: `Updated shield ${result.from ?? 'from an unknown version'} to ${result.to} (${count(result.count, 'change', 'changes')})`,
        },
        ...(result.kept.length > 0
            ? [{ level: 'warn' as const, text: keptWarning(result.kept) }]
            : []),
        ...warnings,
        ...memory,
        { level: 'info', text: UPDATE_NEXT_STEP },
    ];
};
