import { describe, expect, test, vi } from 'vitest';
import { AgentError, type ClaudeRunner } from '../src/agent/claude';
import {
    checkMerged,
    mergeAgents,
    mergePrompt,
    mergeSchema,
    mergedProblem,
} from '../src/tools/primer/merge';

const primer = [
    '## demo-lib rules',
    '',
    'demo-lib is a tiny maths library: TypeScript.',
    '',
    '### Essentials',
    '',
    '- Comments only when necessary.',
    '',
    '### Never',
    '',
    '- Commit .env files.',
    '',
].join('\n');

const existing = '# Project notes\n\n- Use tabs.\n';

const merged = [
    '## demo-lib rules',
    '',
    'demo-lib is a tiny maths library: TypeScript.',
    '',
    '### Essentials',
    '',
    '- Comments only when necessary.',
    '- Use tabs.',
    '',
    '### Never',
    '',
    '- Commit .env files.',
    '',
].join('\n');

describe('mergeSchema', () => {
    test('asks for the merged file and notes', () => {
        expect(mergeSchema).toEqual({
            type: 'object',
            additionalProperties: false,
            required: ['agentsMd', 'notes'],
            properties: {
                agentsMd: { type: 'string' },
                notes: {
                    type: 'array',
                    maxItems: 10,
                    items: { type: 'string', maxLength: 200 },
                },
            },
        });
    });
});

describe('mergePrompt', () => {
    test('has the fixed text and both files', () => {
        expect(mergePrompt(primer, existing)).toBe(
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
                primer.trimEnd(),
                '</PRIMER>',
                '',
                '<EXISTING>',
                existing.trimEnd(),
                '</EXISTING>',
                '',
            ].join('\n'),
        );
    });

    test('never includes a BOM', () => {
        expect(mergePrompt(primer, `\uFEFF${existing}`)).not.toContain(
            '\uFEFF',
        );
    });
});

describe('checkMerged (AC15)', () => {
    test('accepts a merge that keeps every Primer heading', () => {
        expect(
            checkMerged(
                { agentsMd: merged, notes: ['Kept Use tabs.'] },
                primer,
            ),
        ).toEqual({ text: merged, notes: ['Kept Use tabs.'] });
    });

    test('normalises CRLF and the notes', () => {
        expect(
            checkMerged(
                {
                    agentsMd: merged.replace(/\n/g, '\r\n'),
                    notes: ['  Kept\n tabs. ', ''],
                },
                primer,
            ),
        ).toEqual({ text: merged, notes: ['Kept tabs.'] });
    });

    const fails = (value: unknown, problem: string) => {
        expect(mergedProblem(value, primer)).toBe(problem);

        const error = (() => {
            try {
                checkMerged(value, primer);
            } catch (caught) {
                return caught;
            }

            return undefined;
        })();

        expect(error).toBeInstanceOf(AgentError);
        expect(error).toMatchObject({
            reason: `its answer didn't fit (${problem})`,
        });
    };

    test('a missing Primer heading', () => {
        fails(
            { agentsMd: merged.replace('### Never\n', ''), notes: [] },
            'it\'s missing Primer\'s heading "### Never"',
        );
    });

    test('a reworded Primer heading', () => {
        fails(
            {
                agentsMd: merged.replace('### Never', '### Never do this'),
                notes: [],
            },
            'it\'s missing Primer\'s heading "### Never"',
        );
    });

    test('a control character', () => {
        fails(
            { agentsMd: `${merged}\u001b[31m`, notes: [] },
            'agentsMd has control characters',
        );
        fails(
            { agentsMd: merged.replace('tabs', 'ta\rbs'), notes: [] },
            'agentsMd has control characters',
        );
        fails(
            { agentsMd: `${merged}\u202E`, notes: [] },
            'agentsMd has control characters',
        );
    });

    test('tabs are allowed', () => {
        expect(
            checkMerged(
                { agentsMd: `${merged}\tindented\n`, notes: [] },
                primer,
            ).text,
        ).toContain('\tindented');
    });

    test('200 KiB is allowed, one byte more is not', () => {
        const padding = (size: number) =>
            `${merged}${'x'.repeat(size - Buffer.byteLength(merged))}`;

        expect(
            checkMerged({ agentsMd: padding(204_800), notes: [] }, primer).text,
        ).toHaveLength(204_800);
        fails(
            { agentsMd: padding(204_801), notes: [] },
            'agentsMd is larger than 200 KB',
        );
    });

    test('an empty file', () => {
        fails({ agentsMd: ' \n\n', notes: [] }, 'agentsMd is empty');
    });

    test('keeps the first 10 notes and drops the rest (T1)', () => {
        const notes = Array.from({ length: 12 }, (_, i) => `Note ${i}.`);

        expect(checkMerged({ agentsMd: merged, notes }, primer).notes).toEqual(
            notes.slice(0, 10),
        );
    });

    test('a note of 200 characters is kept as it is', () => {
        const note = 'x'.repeat(200);

        expect(
            checkMerged({ agentsMd: merged, notes: [note] }, primer).notes,
        ).toEqual([note]);
    });

    test('shortens a longer note to 200 characters, ending in an ellipsis (T1)', () => {
        const long = `Kept ${'word '.repeat(60)}end.`;
        const [note] = checkMerged(
            { agentsMd: merged, notes: [long, 'Short.'] },
            primer,
        ).notes;

        expect([...(note ?? '')]).toHaveLength(200);
        expect(note).toMatch(/^Kept word word .*\u2026$/);
        expect(mergedProblem({ agentsMd: merged, notes: [long] }, primer)).toBe(
            undefined,
        );
    });

    test('shortening counts characters, not UTF-16 units', () => {
        const [note] = checkMerged(
            { agentsMd: merged, notes: ['\u{1F600}'.repeat(201)] },
            primer,
        ).notes;

        expect(note).toBe(`${'\u{1F600}'.repeat(199)}\u2026`);
    });

    test('a note with a control or bidi character still fails', () => {
        fails(
            { agentsMd: merged, notes: ['\u001b[2J'] },
            'a note: Use plain text, without control characters',
        );
        fails(
            { agentsMd: merged, notes: [`${'x'.repeat(250)}\u202E`] },
            'a note: Use plain text, without control characters',
        );
        fails(
            {
                agentsMd: merged,
                notes: [
                    ...Array.from({ length: 10 }, (_, i) => `Note ${i}.`),
                    'Dropped \u0007 note.',
                ],
            },
            'a note: Use plain text, without control characters',
        );
    });

    test('wrong shapes', () => {
        fails(undefined, "it isn't an object");
        fails(
            { agentsMd: merged, notes: [], extra: 1 },
            "it has a field Forge didn't ask for",
        );
        fails({ agentsMd: 3, notes: [] }, "agentsMd isn't text");
        fails({ agentsMd: merged }, "notes isn't a list of text");
        fails({ agentsMd: merged, notes: [1] }, "notes isn't a list of text");
    });
});

describe('mergeAgents (AC13, AC15)', () => {
    test('runs with no tools, 10 turns and the prompt, then checks', async () => {
        const run = vi
            .fn<ClaudeRunner>()
            .mockResolvedValue({ agentsMd: merged, notes: [] });

        await expect(
            mergeAgents('/project', { existing, primer }, run, {
                command: '/bin/claude',
            }),
        ).resolves.toEqual({ text: merged, notes: [] });
        expect(run).toHaveBeenCalledWith(
            {
                cwd: '/project',
                prompt: mergePrompt(primer, existing),
                schema: mergeSchema,
                tools: 'none',
                maxTurns: 10,
            },
            { command: '/bin/claude' },
        );
    });

    test('rejects an answer that does not fit', async () => {
        const run = vi
            .fn<ClaudeRunner>()
            .mockResolvedValue({ agentsMd: existing, notes: [] });

        await expect(
            mergeAgents('/project', { existing, primer }, run),
        ).rejects.toThrow(AgentError);
    });
});
