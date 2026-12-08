import type { ToolMessage } from '../types';
import type { AddPrimerResult } from './index';
import type { AgentsPlan, ClaudePlan, PrimerPlan } from './plan';
import { changeCounts } from './text';

/** Most lost lines listed in the review; the rest are counted. */
const MAX_LOST_SHOWN = 20;

/**
 * Controls and bidi characters, apart from tab. The existing `AGENTS.md` is
 * shown in the review, so its text is never sent to the terminal raw.
 */
const UNPRINTABLE =
    // oxlint-disable-next-line no-control-regex -- matching control characters is the point
    /[\u0000-\u0008\u000A-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

const printable = (line: string): string => line.replace(UNPRINTABLE, '\uFFFD');

const agentsLine = (agents: AgentsPlan): string => {
    switch (agents.action) {
        case 'create':
            return 'Create AGENTS.md';
        case 'merge':
            return `Merge Primer's rules into AGENTS.md (${changeCounts(agents.diff)} lines)`;
        case 'replace':
            return `Replace AGENTS.md with Primer's version (${changeCounts(agents.diff)} lines)`;
        case 'keep':
            return 'Keep AGENTS.md as it is';
        case 'unchanged':
            return "Keep AGENTS.md (it already has Primer's rules)";
        case 'left':
            return agents.reason === 'unusable'
                ? "Leave AGENTS.md alone (it's larger than 100 KB or isn't UTF-8 text)"
                : "Leave AGENTS.md alone (it isn't a regular file)";
    }
};

const claudeLine = (claude: ClaudePlan): string => {
    switch (claude.action) {
        case 'create':
            return 'Create CLAUDE.md (@AGENTS.md)';
        case 'prepend':
            return 'Add @AGENTS.md to the top of CLAUDE.md';
        case 'imports':
            return 'Keep CLAUDE.md (it already imports AGENTS.md)';
        case 'left':
            return claude.reason === 'agents-not-regular'
                ? "Leave CLAUDE.md alone (AGENTS.md isn't a regular file)"
                : "Leave CLAUDE.md alone (it isn't a regular file)";
    }
};

const lostBlock = (lost: readonly string[]): string[] => {
    if (lost.length === 0) {
        return ['Every line of your AGENTS.md is in the new version.'];
    }

    const more = lost.length - MAX_LOST_SHOWN;

    return [
        lost.length === 1
            ? "1 line of your AGENTS.md isn't in the new version:"
            : `${lost.length} lines of your AGENTS.md aren't in the new version:`,
        ...lost.slice(0, MAX_LOST_SHOWN).map((line) => `  ${printable(line)}`),
        ...(more > 0 ? [`  and ${more} more`] : []),
    ];
};

/** The diff, lost lines and notes to review before a merge or replace. */
const reviewBlock = (agents: AgentsPlan): string[] => {
    if (agents.action !== 'merge' && agents.action !== 'replace') {
        return [];
    }

    const notes = agents.action === 'merge' ? agents.notes : [];

    return [
        '',
        'Changes to AGENTS.md:',
        ...agents.diff.map(printable),
        '',
        ...lostBlock(agents.lost),
        ...(notes.length > 0
            ? [
                  '',
                  'Notes from Claude Code:',
                  ...notes.map((note) => `- ${printable(note)}`),
              ]
            : []),
    ];
};

/** The plan as lines to show before asking. */
export const describePlan = (plan: PrimerPlan): string[] => [
    agentsLine(plan.agents),
    claudeLine(plan.claude),
    ...plan.skills.install.map(
        ({ name }) => `Add skill ${name} to .claude/skills`,
    ),
    ...reviewBlock(plan.agents),
];

const KEPT_HINT =
    "AGENTS.md already exists, so Forge left it alone. Run forge add primer without --yes to merge Primer's rules into it.";

const agentsMessages = (agents: AddPrimerResult['agents']): ToolMessage[] => {
    switch (agents.action) {
        case 'created':
            return [{ level: 'success', text: 'Created AGENTS.md' }];
        case 'merged':
            return [
                {
                    level: 'success',
                    text: "Merged Primer's rules into AGENTS.md",
                },
            ];
        case 'replaced':
            return [
                {
                    level: 'success',
                    text: "Replaced AGENTS.md with Primer's version",
                },
            ];
        case 'kept':
            return [
                {
                    level: 'info',
                    text:
                        agents.reason === 'existing'
                            ? KEPT_HINT
                            : 'AGENTS.md already exists, so Forge left it alone',
                },
            ];
        case 'unchanged':
            return [
                { level: 'info', text: "AGENTS.md already has Primer's rules" },
            ];
        case 'left':
            return [
                {
                    level: 'info',
                    text:
                        agents.reason === 'unusable'
                            ? "AGENTS.md is larger than 100 KB or isn't UTF-8 text, so Forge left it alone"
                            : "AGENTS.md isn't a regular file, so Forge left it alone",
                },
            ];
    }
};

const claudeMessages = (claude: AddPrimerResult['claude']): ToolMessage[] => {
    switch (claude.action) {
        case 'created':
            return [{ level: 'success', text: 'Created CLAUDE.md' }];
        case 'prepended':
            return [
                { level: 'success', text: 'Added @AGENTS.md to CLAUDE.md' },
            ];
        case 'imports':
            return [
                { level: 'info', text: 'CLAUDE.md already imports AGENTS.md' },
            ];
        case 'left':
            return [
                {
                    level: 'info',
                    text:
                        claude.reason === 'agents-not-regular'
                            ? "Forge left CLAUDE.md alone because AGENTS.md isn't a regular file"
                            : "CLAUDE.md isn't a regular file, so Forge left it alone",
                },
            ];
    }
};

export interface ReportOptions {
    /**
     * True when a skills chooser was given (Forge ran without --yes), so the
     * user has already seen the suggested skills and the hint isn't shown.
     */
    skillsAsked?: boolean;
}

const skillsNotes = (
    { suggested, blocked }: AddPrimerResult['skills'],
    { skillsAsked = false }: ReportOptions,
): ToolMessage[] => [
    ...(blocked
        ? [
              {
                  level: 'info' as const,
                  text: ".claude/skills isn't a folder Forge can use, so Forge didn't offer Primer's skills",
              },
          ]
        : []),
    ...(suggested.length > 0 && !skillsAsked
        ? [
              {
                  level: 'info' as const,
                  text: `Suggested skills for this project: ${suggested.join(', ')}. Run forge add primer without --yes to add them to .claude/skills.`,
              },
          ]
        : []),
];

/**
 * The result as lines to report, in the order the changes were made, then
 * notes on skills. The suggested-skills hint is shown only when no skills
 * chooser was asked.
 */
export const reportResult = (
    result: AddPrimerResult,
    options: ReportOptions = {},
): ToolMessage[] => {
    if (result.declined) {
        return [{ level: 'info', text: 'Left Primer unchanged' }];
    }

    const { skills } = result;

    if (
        result.agents.action === 'kept' &&
        result.claude.action === 'imports' &&
        skills.installed.length === 0
    ) {
        return [
            { level: 'info', text: 'Primer is already set up' },
            ...skillsNotes(skills, options),
        ];
    }

    return [
        ...agentsMessages(result.agents),
        ...claudeMessages(result.claude),
        ...skills.installed.map((name) => ({
            level: 'success' as const,
            text: `Added skill ${name} to .claude/skills`,
        })),
        ...skillsNotes(skills, options),
    ];
};
