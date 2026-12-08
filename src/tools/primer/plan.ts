import { detectContext, listSkills, suggestSkills } from '@jakezneal/primer';
import { ForgeError } from '../../errors';
import {
    detectDefaults,
    inspectAgents,
    inspectClaude,
    inspectSkills,
    renderBasis,
    type AgentsState,
    type ClaudeState,
    type ExistingText,
} from './detect';
import { checkMerged, mergedProblem, type MergeInput } from './merge';
import { renderPrimer } from './render';
import {
    checkSettings,
    settingsFromDefaults,
    STAND_IN,
    type PrimerDefaults,
    type PrimerSettings,
} from './settings';
import type { SkillTree } from './skills';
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

/** Primer's skills Forge can add, and which of them suit the project. */
export interface PrimerSkillOffer {
    /** Every bundled skill with nothing at its `.claude/skills/<name>` path, in name order. */
    offered: string[];
    /** The offered skills Primer suggests for the project's rule sets. */
    suggested: string[];
}

/** Asks which of the offered skills to add. */
export type PrimerChooseSkills = (
    offer: PrimerSkillOffer,
) => string[] | Promise<string[]>;

export interface PlanPrimerOptions {
    answer?: PrimerAnswer;
    chooseAgents?: PrimerChooseAgents;
    merge?: PrimerMerge;
    chooseSkills?: PrimerChooseSkills;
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

export interface SkillsPlan {
    /** The chosen skills, as Primer installs them, in name order. */
    install: SkillTree[];
    /** Suggested skills that were offered but not chosen. */
    suggested: string[];
    /**
     * True when `.claude` or `.claude/skills` exists and isn't a real folder,
     * or Forge can't look inside it (an error other than ENOENT, such as
     * EACCES), so nothing was offered.
     */
    blocked: boolean;
}

export interface PrimerPlan {
    cwd: string;
    /** The confirmed context, when `AGENTS.md` is created, merged or replaced. */
    settings?: PrimerSettings;
    agents: AgentsPlan;
    claude: ClaudePlan;
    skills: SkillsPlan;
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

/** The chosen skills, checked against the offer, once each and in name order. */
const chooseFrom = async (
    offer: PrimerSkillOffer,
    chooseSkills: PrimerChooseSkills | undefined,
): Promise<string[]> => {
    if (!chooseSkills || offer.offered.length === 0) {
        return [];
    }

    const chosen: unknown = await chooseSkills({
        offered: [...offer.offered],
        suggested: [...offer.suggested],
    });

    if (!Array.isArray(chosen)) {
        throw new ForgeError(
            "Forge can't use that skills choice. Return a list of skill names.",
        );
    }

    for (const name of chosen) {
        if (!offer.offered.includes(name as string)) {
            throw new ForgeError(
                `Forge can't add the skill "${String(name)}": it wasn't one of the skills offered.`,
            );
        }
    }

    return offer.offered.filter((name) => chosen.includes(name));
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
 * existing `AGENTS.md`, then the context, then the skills, then the merge.
 * Throws `ForgeError` when Forge must stop before changing anything.
 */
export const planPrimer = async (
    cwd: string,
    { answer, chooseAgents, merge, chooseSkills }: PlanPrimerOptions = {},
): Promise<PrimerPlan> => {
    const detected = detectContext(cwd);
    // From the same snapshot as detection, so a change to package.json while
    // Forge asks can't make the render check fail.
    const basis = renderBasis(cwd, detected);
    const agentsState = inspectAgents(cwd);
    const claudeState = inspectClaude(cwd);
    const available = listSkills();
    const skillsState = inspectSkills(cwd, available);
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
        const defaults = detectDefaults(cwd, detected);

        settings = answer
            ? checkSettings(await answer(defaults))
            : settingsFromDefaults(defaults);
    }

    const blocked = skillsState.kind === 'blocked';
    const offered = blocked
        ? []
        : available.filter((name) => !skillsState.present.includes(name));
    const suggestions = suggestSkills(settings?.ruleSets ?? detected.ruleSets);
    const offer: PrimerSkillOffer = {
        offered,
        suggested: offered.filter((name) => suggestions.includes(name)),
    };
    const chosen = await chooseFrom(offer, chooseSkills);

    const rendered = await renderPrimer(
        settings ?? { name: STAND_IN_NAME, ...STAND_IN },
        { basis, skills: chosen },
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
        skills: {
            install: rendered.skills,
            suggested: offer.suggested.filter((name) => !chosen.includes(name)),
            blocked,
        },
        destructive:
            (agents.action === 'merge' || agents.action === 'replace') &&
            agents.lost.length > 0,
    };
};
