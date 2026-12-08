import {
    AgentError,
    runClaude,
    type ClaudeRunner,
    type RunClaudeOptions,
} from '../../agent/claude';
import {
    CONTROL,
    hasOtherKeys,
    isRecord,
    MAX_LENGTH,
    normaliseList,
    textProblem,
} from './settings';

/** The largest merged `AGENTS.md` Forge accepts, in UTF-8 bytes (200 KiB). */
const MAX_MERGED_BYTES = 204_800;
const MAX_NOTES = 10;
const MAX_TURNS = 10;

/** Controls and bidi characters, apart from tab and newline. */
const CONTROL_IN_FILE =
    // oxlint-disable-next-line no-control-regex -- matching control characters is the point
    /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/;

export const mergeSchema = {
    type: 'object',
    additionalProperties: false,
    required: ['agentsMd', 'notes'],
    properties: {
        agentsMd: { type: 'string' },
        notes: {
            type: 'array',
            maxItems: MAX_NOTES,
            items: { type: 'string', maxLength: MAX_LENGTH },
        },
    },
};

export interface MergeInput {
    /** The project's `AGENTS.md`, without its BOM. */
    existing: string;
    /** Primer's rendered `AGENTS.md`. */
    primer: string;
}

export interface Merged {
    /** The merged file, with `\n` line endings. */
    text: string;
    notes: string[];
}

const withoutBom = (text: string): string => text.replace(/^\uFEFF/, '');

/** The prompt for merging Primer's `AGENTS.md` into the project's. */
export const mergePrompt = (primer: string, existing: string): string =>
    [
        'Merge two versions of AGENTS.md, the instructions AI coding agents follow in this repository, into one file.',
        '',
        "PRIMER is a new version generated from the project's confirmed details. EXISTING is the project's current file.",
        '',
        'Rules:',
        '- Keep every rule, command and piece of information from EXISTING, unless PRIMER already says the same thing.',
        "- When they conflict, keep EXISTING's version, drop PRIMER's, and say so in notes.",
        "- Use PRIMER's headings and order, and keep every PRIMER heading line exactly. Put EXISTING content under the PRIMER heading it fits, or under its own heading after PRIMER's sections.",
        "- Add nothing that is in neither file. Don't write notes about the merge into the file.",
        '- Return the whole merged file as agentsMd, and at most 10 notes on what you combined, dropped or kept. Each note is one line of plain text, 200 characters or fewer.',
        '',
        '<PRIMER>',
        withoutBom(primer).trimEnd(),
        '</PRIMER>',
        '',
        '<EXISTING>',
        withoutBom(existing).trimEnd(),
        '</EXISTING>',
        '',
    ].join('\n');

/** The note cut to `MAX_LENGTH` characters, ending in an ellipsis. */
const shortened = (note: string): string => {
    const characters = [...note];

    return characters.length > MAX_LENGTH
        ? `${characters
              .slice(0, MAX_LENGTH - 1)
              .join('')
              .trimEnd()}\u2026`
        : note;
};

/** Primer's heading lines: every line that starts with `#`. */
const headingsOf = (primer: string): string[] =>
    primer
        .replace(/\r\n/g, '\n')
        .split('\n')
        .filter((line) => line.startsWith('#'));

/**
 * Checks a merge answer against AC15. Returns the merged text and notes,
 * normalised, or the problem as a short phrase.
 */
const readMerged = (
    value: unknown,
    primer: string,
): Merged | { problem: string } => {
    if (!isRecord(value)) {
        return { problem: "it isn't an object" };
    }

    if (hasOtherKeys(value, ['agentsMd', 'notes'])) {
        return { problem: "it has a field Forge didn't ask for" };
    }

    const { agentsMd, notes } = value;

    if (typeof agentsMd !== 'string') {
        return { problem: "agentsMd isn't text" };
    }

    const text = withoutBom(agentsMd.replace(/\r\n/g, '\n'));

    if (text.trim() === '') {
        return { problem: 'agentsMd is empty' };
    }

    if (Buffer.byteLength(text, 'utf-8') > MAX_MERGED_BYTES) {
        return { problem: 'agentsMd is larger than 200 KB' };
    }

    if (CONTROL_IN_FILE.test(text)) {
        return { problem: 'agentsMd has control characters' };
    }

    const lines = new Set(text.split('\n'));
    const missing = headingsOf(primer).find((heading) => !lines.has(heading));

    if (missing !== undefined) {
        return { problem: `it's missing Primer's heading "${missing}"` };
    }

    if (
        !Array.isArray(notes) ||
        notes.some((note: unknown) => typeof note !== 'string')
    ) {
        return { problem: "notes isn't a list of text" };
    }

    const all = normaliseList(notes as string[]);
    // Every note is checked for controls, even one that's dropped below.
    const unsafe = all.find((note) => CONTROL.test(note));

    if (unsafe !== undefined) {
        return { problem: `a note: ${textProblem(unsafe)}` };
    }

    // Length and count limits are in the prompt and the schema, but a note
    // that's too long is shortened, and extra notes dropped, rather than
    // throwing away an otherwise good merge.
    return { text, notes: all.slice(0, MAX_NOTES).map(shortened) };
};

/** Why a merge answer can't be used, or undefined when it can. */
export const mergedProblem = (
    value: unknown,
    primer: string,
): string | undefined => {
    const result = readMerged(value, primer);

    return 'problem' in result ? result.problem : undefined;
};

/** The checked merge, or `AgentError` saying why the answer didn't fit. */
export const checkMerged = (value: unknown, primer: string): Merged => {
    const result = readMerged(value, primer);

    if ('problem' in result) {
        throw new AgentError(`its answer didn't fit (${result.problem})`);
    }

    return result;
};

/**
 * Asks Claude Code, with no tools, to merge Primer's `AGENTS.md` into the
 * project's. Both files go in the prompt, so Forge knows exactly what was
 * merged. Rejects with `AgentError` when the run or the checks fail.
 */
export const mergeAgents = async (
    cwd: string,
    { existing, primer }: MergeInput,
    run: ClaudeRunner = runClaude,
    options: RunClaudeOptions = {},
): Promise<Merged> =>
    checkMerged(
        await run(
            {
                cwd,
                prompt: mergePrompt(primer, existing),
                schema: mergeSchema,
                tools: 'none',
                maxTurns: MAX_TURNS,
            },
            options,
        ),
        primer,
    );
