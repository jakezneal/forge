import { ForgeError } from '../../errors';
import {
    detectDefaults,
    inspectAgents,
    inspectClaude,
    type AgentsState,
    type ClaudeState,
    type ExistingText,
} from './detect';
import { checkMerged, mergedProblem, type MergeInput } from './merge';
import { renderPrimer } from './render';
import {
    STAND_IN,
    checkSettings,
    settingsFromDefaults,
    type PrimerDefaults,
    type PrimerSettings,
} from './settings';
import {
    lineDiff,
    lostLines,
    prependImport,
    sameContent,
    withFormat,
} from './text';

/** What to do with an existing `AGENTS.md`. */
export type AgentsChoice = 'merge' | 'replace' | 'keep';

/** The result of a merge: the merged text, or what to do instead. */
export type MergeOutcome =
    | { action: 'merged'; text: string; notes: string[] }
    | { action: 'replace' }
    | { action: 'keep' };

/** Asks for Primer's context, given what Forge detected. */
export type PrimerAnswer = (
    defaults: PrimerDefaults,
) => PrimerSettings | Promise<PrimerSettings>;

/** Asks what to do with an existing, usable `AGENTS.md`. */
export type PrimerChooseAgents = () => AgentsChoice | Promise<AgentsChoice>;

/** Merges Primer's `AGENTS.md` into the existing one. */
export type PrimerMerge = (
    input: MergeInput,
) => MergeOutcome | Promise<MergeOutcome>;

export interface PlanPrimerOptions {
    answer?: PrimerAnswer;
    chooseAgents?: PrimerChooseAgents;
    merge?: PrimerMerge;
}

/** Why Forge leaves `AGENTS.md` alone without asking. */
export type AgentsLeftReason = 'not-regular' | 'unusable';

/** How `AGENTS.md` was kept: chosen, or by default (no `chooseAgents`, as with --yes). */
export type AgentsKeptReason = 'chosen' | 'existing';

export type AgentsPlan =
    | { action: 'create'; after: string }
    | {
          action: 'merge';
          before: Buffer;
          /** The text to write, with the existing file's BOM and EOL style. */
          after: string;
          diff: string[];
          /** Existing lines, trimmed, that aren't in the new text. */
          lost: string[];
          notes: string[];
      }
    | {
          action: 'replace';
          before: Buffer;
          after: string;
          diff: string[];
          lost: string[];
      }
    /** The merged or replacing text is the same as the existing one. */
    | { action: 'unchanged' }
    | { action: 'keep'; reason: AgentsKeptReason }
    | { action: 'left'; reason: AgentsLeftReason };

export type ClaudeLeftReason = 'not-regular' | 'agents-not-regular';

export type ClaudePlan =
    | { action: 'create'; after: string }
    | { action: 'prepend'; before: Buffer; after: Buffer }
    | { action: 'imports' }
    | { action: 'left'; reason: ClaudeLeftReason };

export interface PrimerPlan {
    cwd: string;
    /** The confirmed context, when `AGENTS.md` is created, merged or replaced. */
    settings?: PrimerSettings;
    agents: AgentsPlan;
    claude: ClaudePlan;
    /** True when lines of the existing `AGENTS.md` aren't in the new one. */
    destructive: boolean;
}

/** The name used with the stand-in context. Its `AGENTS.md` is never written. */
const STAND_IN_NAME = 'project';

const CHOICES: readonly AgentsChoice[] = ['merge', 'replace', 'keep'];

type Decision = 'create' | 'left' | AgentsChoice;

const decide = async (
    agents: AgentsState,
    chooseAgents: PrimerChooseAgents | undefined,
): Promise<Decision> => {
    if (agents.kind === 'absent') {
        return 'create';
    }

    if (agents.kind !== 'text') {
        return 'left';
    }

    if (!chooseAgents) {
        return 'keep';
    }

    const choice = await chooseAgents();

    if (!CHOICES.includes(choice)) {
        throw new ForgeError(
            'Forge can\'t use that AGENTS.md choice. Use "merge", "replace" or "keep".',
        );
    }

    return choice;
};

const rewrite = (
    existing: ExistingText,
    text: string,
    notes?: string[],
): AgentsPlan => {
    if (sameContent(existing.text, text)) {
        return { action: 'unchanged' };
    }

    const change = {
        before: existing.bytes,
        after: withFormat(text, existing),
        diff: lineDiff(existing.text, text),
        lost: lostLines(existing.text, text),
    };

    return notes === undefined
        ? { action: 'replace', ...change }
        : { action: 'merge', ...change, notes };
};

const mergePlan = async (
    existing: ExistingText,
    primer: string,
    merge: PrimerMerge,
): Promise<AgentsPlan> => {
    const outcome = await merge({ existing: existing.text, primer });

    switch (outcome?.action) {
        case 'merged': {
            const answer = { agentsMd: outcome.text, notes: outcome.notes };
            const problem = mergedProblem(answer, primer);

            if (problem !== undefined) {
                throw new ForgeError(
                    `Forge can't use that merged AGENTS.md: ${problem}`,
                );
            }

            const { text, notes } = checkMerged(answer, primer);

            return rewrite(existing, text, notes);
        }
        case 'replace':
            return rewrite(existing, primer);
        case 'keep':
            return { action: 'keep', reason: 'chosen' };
        default:
            throw new ForgeError(
                'Forge can\'t use that merge outcome. Use "merged", "replace" or "keep".',
            );
    }
};

const claudePlan = (
    claude: ClaudeState,
    agents: AgentsState,
    rendered: string,
): ClaudePlan => {
    switch (claude.kind) {
        case 'absent':
            return { action: 'create', after: rendered };
        case 'other':
            return { action: 'left', reason: 'not-regular' };
        case 'imports':
            return { action: 'imports' };
        case 'text':
            // When AGENTS.md is a symlink (often to CLAUDE.md itself), an
            // import could point CLAUDE.md at itself, so it's left alone.
            return agents.kind === 'other'
                ? { action: 'left', reason: 'agents-not-regular' }
                : {
                      action: 'prepend',
                      before: claude.bytes,
                      after: prependImport(claude),
                  };
    }
};

/**
 * Reads the project and works out what `addPrimer` would do. Writes nothing
 * in the project: Primer renders into a private temp folder. Asks through
 * the callbacks only when they're needed, in this order: what to do with an
 * existing `AGENTS.md`, then the context, then the merge. Throws `ForgeError`
 * when Forge must stop before changing anything.
 */
export const planPrimer = async (
    cwd: string,
    { answer, chooseAgents, merge }: PlanPrimerOptions = {},
): Promise<PrimerPlan> => {
    const agentsState = inspectAgents(cwd);
    const claudeState = inspectClaude(cwd);
    const decision = await decide(agentsState, chooseAgents);

    if (decision === 'merge' && !merge) {
        throw new ForgeError(
            'Forge needs a merge callback to merge AGENTS.md. Pass merge, or choose replace or keep.',
        );
    }

    let settings: PrimerSettings | undefined;

    if (
        decision === 'create' ||
        decision === 'merge' ||
        decision === 'replace'
    ) {
        const defaults = detectDefaults(cwd);

        settings = answer
            ? checkSettings(await answer(defaults))
            : settingsFromDefaults(defaults);
    }

    const rendered = await renderPrimer(
        settings ?? { name: STAND_IN_NAME, ...STAND_IN },
    );

    let agents: AgentsPlan;

    if (decision === 'create') {
        agents = { action: 'create', after: rendered.agentsMd };
    } else if (decision === 'left') {
        agents = {
            action: 'left',
            reason:
                agentsState.kind === 'unusable' ? 'unusable' : 'not-regular',
        };
    } else if (decision === 'keep' || agentsState.kind !== 'text') {
        agents = {
            action: 'keep',
            reason: chooseAgents ? 'chosen' : 'existing',
        };
    } else if (decision === 'replace') {
        agents = rewrite(agentsState, rendered.agentsMd);
    } else {
        agents = await mergePlan(
            agentsState,
            rendered.agentsMd,
            merge as PrimerMerge,
        );
    }

    return {
        cwd,
        ...(settings === undefined ? {} : { settings }),
        agents,
        claude: claudePlan(claudeState, agentsState, rendered.claudeMd),
        destructive:
            (agents.action === 'merge' || agents.action === 'replace') &&
            agents.lost.length > 0,
    };
};
