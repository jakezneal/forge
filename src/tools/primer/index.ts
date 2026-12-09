import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ForgeError } from '../../errors';
import { existingAt, replaceFile, writeNewFile } from '../../project/files';
import {
    AGENTS_FILE,
    CLAUDE_FILE,
    inspectAgents,
    inspectClaude,
} from './detect';
import {
    planPrimer,
    type AgentsKeptReason,
    type AgentsLeftReason,
    type ClaudeLeftReason,
    type PrimerAnswer,
    type PrimerChooseAgents,
    type PrimerChooseSkills,
    type PrimerMerge,
    type PrimerPlan,
} from './plan';
import { installSkill } from './skills';

export interface AddPrimerOptions {
    /** The project root. Defaults to `process.cwd()`. */
    cwd?: string;
    /**
     * Called with the plan before anything changes, when there is something
     * to do. Return false to leave everything unchanged.
     */
    confirm?: (plan: PrimerPlan) => boolean | Promise<boolean>;
    /**
     * Asks for Primer's context, only when `AGENTS.md` will be created,
     * merged or replaced. Without it, Forge uses what it detects, and stops
     * when there's no usable description or tech stack.
     */
    answer?: PrimerAnswer;
    /**
     * Asks what to do with an existing, usable `AGENTS.md`. Without it, the
     * file is kept.
     */
    chooseAgents?: PrimerChooseAgents;
    /** Merges Primer's `AGENTS.md` into the existing one. Needed to choose `merge`. */
    merge?: PrimerMerge;
    /**
     * Asks which of Primer's skills to add to `.claude/skills`, only when at
     * least one can be added. Without it, no skill is added, and the result
     * names the suggested ones.
     */
    chooseSkills?: PrimerChooseSkills;
}

export type AgentsResult =
    | { action: 'created' }
    | { action: 'merged'; notes: string[]; lost: string[] }
    | { action: 'replaced'; lost: string[] }
    | { action: 'kept'; reason: AgentsKeptReason }
    /** A merge or replace gave the same content, so nothing was written. */
    | { action: 'unchanged' }
    | { action: 'left'; reason: AgentsLeftReason };

export type ClaudeResult =
    | { action: 'created' }
    | { action: 'prepended' }
    | { action: 'imports' }
    | { action: 'left'; reason: ClaudeLeftReason };

export interface SkillsResult {
    /** The skills Forge added to `.claude/skills`, in name order. */
    installed: string[];
    /** Suggested skills that were offered but not installed. */
    suggested: string[];
    /**
     * True when `.claude` or `.claude/skills` exists and isn't a real folder,
     * or Forge can't look inside it (an error other than ENOENT, such as
     * EACCES), so no skill was offered.
     */
    blocked: boolean;
}

export interface AddPrimerResult {
    /** True when `confirm` returned false. `agents` and `claude` then say what Forge planned. */
    declined: boolean;
    agents: AgentsResult;
    claude: ClaudeResult;
    skills: SkillsResult;
    files: { written: string[]; changed: string[] };
}

const agentsResult = ({ agents }: PrimerPlan): AgentsResult => {
    switch (agents.action) {
        case 'create':
            return { action: 'created' };
        case 'merge':
            return { action: 'merged', notes: agents.notes, lost: agents.lost };
        case 'replace':
            return { action: 'replaced', lost: agents.lost };
        case 'keep':
            return { action: 'kept', reason: agents.reason };
        case 'unchanged':
            return { action: 'unchanged' };
        case 'left':
            return { action: 'left', reason: agents.reason };
    }
};

const claudeResult = ({ claude }: PrimerPlan): ClaudeResult => {
    switch (claude.action) {
        case 'create':
            return { action: 'created' };
        case 'prepend':
            return { action: 'prepended' };
        case 'imports':
            return { action: 'imports' };
        case 'left':
            return { action: 'left', reason: claude.reason };
    }
};

const hasChanges = ({ agents, claude, skills }: PrimerPlan): boolean =>
    ['create', 'merge', 'replace'].includes(agents.action) ||
    ['create', 'prepend'].includes(claude.action) ||
    skills.install.length > 0;

/**
 * True when Primer is set up in the project at `cwd`: `AGENTS.md` exists
 * and `CLAUDE.md` imports it. Skills are optional, so they don't count.
 * Read-only, and doesn't plan (planning renders Primer in a temp folder).
 */
export const isPrimerSetUp = (cwd: string): boolean =>
    inspectAgents(cwd).kind !== 'absent' &&
    inspectClaude(cwd).kind === 'imports';

/** Rethrows a failure after a write, saying what Forge had already done. */
const stoppedAfter = (error: unknown, done: string[]): Error => {
    if (done.length === 0) {
        return error instanceof Error ? error : new Error(String(error));
    }

    const message = error instanceof Error ? error.message : String(error);

    return new ForgeError(
        `${message} Forge stopped after it ${done.join(', ')}. Re-run Forge to finish.`,
    );
};

/**
 * Stops unless the file at `path` is still a regular file with exactly the
 * bytes Forge read when planning, so a change made meanwhile is never lost.
 */
const assertUnchanged = (cwd: string, name: string, bytes: Buffer): void => {
    const path = join(cwd, name);

    if (existingAt(path) !== 'file' || !readFileSync(path).equals(bytes)) {
        throw new ForgeError(
            `${name} changed while Forge was working, so Forge left it alone. Re-run Forge to try again.`,
        );
    }
};

/**
 * Sets up Primer's agent instructions (`AGENTS.md` and `CLAUDE.md`) and any
 * chosen skills in the project at `cwd`. Plans first (asking through the
 * callbacks, if given), then confirms (if `confirm` is given), and only then
 * writes: `AGENTS.md` first, then `CLAUDE.md`, then each skill. New files
 * use exclusive create; existing ones are replaced atomically, keeping their
 * mode, and only when their bytes haven't changed since planning. A skill is
 * written only where nothing is at `.claude/skills/<name>`, and an existing
 * skill folder is never changed. Never installs anything, never touches
 * `package.json`, and never writes through a symlink. Prints nothing and
 * starts no process; the result says what changed.
 */
export const addPrimer = async ({
    cwd = process.cwd(),
    confirm,
    answer,
    chooseAgents,
    merge,
    chooseSkills,
}: AddPrimerOptions = {}): Promise<AddPrimerResult> => {
    const plan = await planPrimer(cwd, {
        answer,
        chooseAgents,
        merge,
        chooseSkills,
    });

    const result: AddPrimerResult = {
        declined: false,
        agents: agentsResult(plan),
        claude: claudeResult(plan),
        skills: {
            installed: [],
            suggested: plan.skills.suggested,
            blocked: plan.skills.blocked,
        },
        files: { written: [], changed: [] },
    };

    if (!hasChanges(plan)) {
        return result;
    }

    if (confirm && !(await confirm(plan))) {
        return { ...result, declined: true };
    }

    const done: string[] = [];

    try {
        const { agents, claude } = plan;
        const agentsPath = join(cwd, AGENTS_FILE);
        const claudePath = join(cwd, CLAUDE_FILE);

        if (agents.action === 'create') {
            writeNewFile(agentsPath, agents.after);
            result.files.written.push(AGENTS_FILE);
            done.push(`created ${AGENTS_FILE}`);
        } else if (agents.action === 'merge' || agents.action === 'replace') {
            assertUnchanged(cwd, AGENTS_FILE, agents.before);
            replaceFile(agentsPath, agents.after);
            result.files.changed.push(AGENTS_FILE);
            done.push(
                agents.action === 'merge'
                    ? `merged Primer's rules into ${AGENTS_FILE}`
                    : `replaced ${AGENTS_FILE}`,
            );
        }

        if (claude.action === 'create') {
            writeNewFile(claudePath, claude.after);
            result.files.written.push(CLAUDE_FILE);
            done.push(`created ${CLAUDE_FILE}`);
        } else if (claude.action === 'prepend') {
            assertUnchanged(cwd, CLAUDE_FILE, claude.before);
            replaceFile(claudePath, claude.after);
            result.files.changed.push(CLAUDE_FILE);
            done.push(`added @${AGENTS_FILE} to ${CLAUDE_FILE}`);
        }

        for (const tree of plan.skills.install) {
            installSkill(cwd, tree);
            result.skills.installed.push(tree.name);
            done.push(`installed skill ${tree.name}`);
        }
    } catch (error) {
        throw stoppedAfter(error, done);
    }

    return result;
};

export type {
    AgentsChoice,
    MergeOutcome,
    PrimerPlan,
    PrimerSkillOffer,
} from './plan';
export type { PrimerDefaults, PrimerSettings } from './settings';
