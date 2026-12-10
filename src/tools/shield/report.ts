import type { ToolMessage } from '../types';
import type { AddShieldResult } from './index';
import { AGENT_TOOL_LABELS, MANIFEST_FILE, UPDATE_COMMAND } from './package';
import type { ShieldPlan } from './plan';
import type { ShieldChange } from './run';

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
