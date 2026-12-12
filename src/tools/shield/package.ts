export const SHIELD_PACKAGE = '@jakezneal/shield';

/** shield writes this file on install. Anything at this path means installed. */
export const MANIFEST_FILE = '.agents/shield.manifest';

/**
 * The oldest Node.js the pinned `@jakezneal/shield` runs on: its
 * `engines.node` minimum (`>=22.18` in 0.31.1), without the `>=` and with
 * the patch filled in. A contract test keeps the two equal.
 */
export const SHIELD_MIN_NODE = '22.18.0';

/** The agent tools shield sets up, in the order shield lists them. */
export const AGENT_TOOLS = ['claude', 'codex', 'cursor'] as const;

export type AgentTool = (typeof AGENT_TOOLS)[number];

export const AGENT_TOOL_LABELS: Record<AgentTool, string> = {
    claude: 'Claude Code',
    codex: 'Codex',
    cursor: 'Cursor',
};

/** The folder shield writes into for each agent tool. */
export const AGENT_TOOL_FOLDERS: Record<AgentTool, string> = {
    claude: '.claude',
    codex: '.codex',
    cursor: '.cursor',
};

/** The folders shield writes into whichever tools are chosen. */
export const SHIELD_FOLDERS = ['.agents', '.memory', '.skills'] as const;

/**
 * The role groups Forge installs without asking, with their names in shield's
 * catalogue (used for the plan when the catalogue isn't loaded).
 */
export const DEFAULT_GROUPS: readonly { id: string; name: string }[] = [
    { id: 'engineering', name: 'Engineering' },
];

/** How to update shield with Forge. */
export const UPDATE_COMMAND = 'forge update shield';

/** How to set shield up with Forge. */
export const ADD_COMMAND = 'forge add shield';

/**
 * shield's memory script, relative to the project root and to the
 * `@jakezneal/shield` package. shield installs it only for roles that read
 * memory records.
 */
export const MEMORY_SCRIPT = '.agents/scripts/shield-memory.mjs';

/** The older memory logs shield's `migrate` moves into records. */
export const MEMORY_LOGS = [
    '.memory/decisions.md',
    '.memory/pitfalls.md',
] as const;

/** The folder shield's memory records live in. */
export const MEMORY_RECORDS = '.memory/records';

/** How to run shield with `--force`, which Forge never passes. */
export const FORCE_COMMAND = 'npx @jakezneal/shield --here --force';
