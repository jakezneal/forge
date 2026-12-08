import {
    AgentError,
    runClaude,
    type ClaudeRunner,
    type RunClaudeOptions,
} from '../../agent/claude';
import { FIELDS, type FieldKey } from './fields';
import {
    checkFields,
    FieldProblem,
    hasOtherKeys,
    isRecord,
    MAX_LENGTH,
    maxItemsOf,
    type PrimerDefaults,
    type PrimerSettings,
} from './settings';

/** The fields Claude Code fills in: every field except the name and the detected ones. */
const AGENT_FIELDS = FIELDS.filter((field) => field.agent !== undefined);
const AGENT_KEYS = AGENT_FIELDS.map((field) => field.key) as Exclude<
    FieldKey,
    'name' | 'ruleSets' | 'toolingConfig'
>[];

const MAX_TURNS = 40;

export interface GatherSchema {
    type: 'object';
    additionalProperties: false;
    required: string[];
    properties: Record<string, Record<string, unknown>>;
}

/**
 * The JSON schema for Claude Code's answer, built from `FIELDS`. Optional
 * texts are required too: an empty string means there's nothing to say.
 */
export const gatherSchema = (): GatherSchema => ({
    type: 'object',
    additionalProperties: false,
    required: [...AGENT_KEYS],
    properties: Object.fromEntries(
        AGENT_FIELDS.map((field) => [
            field.key,
            field.kind === 'text'
                ? {
                      type: 'string',
                      maxLength: MAX_LENGTH,
                      description: field.agent,
                  }
                : {
                      type: 'array',
                      maxItems: maxItemsOf(field),
                      items: { type: 'string', maxLength: MAX_LENGTH },
                      description: field.agent,
                  },
        ]),
    ),
});

const listOrNone = (items: readonly string[]): string =>
    items.length > 0 ? items.join(', ') : 'none';

/**
 * The prompt for gathering context. It holds only Forge's fixed text and the
 * detected name, tech stack, commands, rule sets and tooling config: never
 * file contents.
 */
export const gatherPrompt = (defaults: PrimerDefaults): string =>
    [
        'You are helping write AGENTS.md, the instructions AI coding agents follow in this repository. Use your read-only tools to look at the codebase (README, docs, manifests, config and source layout), then describe it.',
        '',
        'Forge detected:',
        `- Name: ${defaults.name}`,
        `- Tech stack: ${listOrNone(defaults.techStack)}`,
        `- Baseline commands: ${listOrNone(defaults.baselineCommands)}`,
        `- Definition of Done commands: ${listOrNone(defaults.dodCommands)}`,
        `- Rule sets: ${listOrNone(defaults.ruleSets)}`,
        `- Tooling config: ${listOrNone(defaults.toolingConfig)}`,
        '',
        'Rules:',
        "- Report only what the codebase shows. Don't invent rules or commands.",
        '- Never include secrets, credentials, tokens, personal data, or anything from .env files.',
        '- Every value is one line of plain text, 200 characters or fewer. Lists have at most 15 items.',
        "- Use an empty string or an empty list when the codebase doesn't show it.",
        '- Commands are exact shell commands run from the project root, without backticks.',
        '',
        'Fields:',
        ...AGENT_FIELDS.map((field) => `- ${field.key}: ${field.agent}`),
        '',
    ].join('\n');

const UNEXPECTED = "its output wasn't the JSON Forge expected";

const didntFit = (problem: string): AgentError =>
    new AgentError(`its answer didn't fit (${problem})`);

/**
 * Asks Claude Code, with read-only tools, to describe the project at `cwd`.
 * Resolves the checked settings, with the detected name, rule sets and
 * tooling config. An empty purpose or writing style is left out. Rejects
 * with `AgentError` when the run fails or the answer doesn't pass every check.
 */
export const gatherContext = async (
    cwd: string,
    defaults: PrimerDefaults,
    run: ClaudeRunner = runClaude,
    options: RunClaudeOptions = {},
): Promise<PrimerSettings> => {
    const answer = await run(
        {
            cwd,
            prompt: gatherPrompt(defaults),
            schema: { ...gatherSchema() },
            tools: 'read',
            maxTurns: MAX_TURNS,
        },
        options,
    );

    if (!isRecord(answer)) {
        throw new AgentError(UNEXPECTED);
    }

    if (hasOtherKeys(answer, AGENT_KEYS)) {
        throw didntFit("it had a field Forge didn't ask for");
    }

    try {
        return {
            name: defaults.name,
            ruleSets: defaults.ruleSets,
            toolingConfig: defaults.toolingConfig,
            ...checkFields(answer, AGENT_KEYS),
        };
    } catch (error) {
        if (error instanceof FieldProblem) {
            throw didntFit(`${error.label}: ${error.problem}`);
        }

        throw error;
    }
};
