import { describe, expect, test } from 'vitest';
import {
    parseMemoryDryRun,
    parseMemoryWrite,
} from '../src/tools/shield/memory';

// Output of shield 0.31.1's `.agents/scripts/shield-memory.mjs migrate`,
// captured from the real script on 12/12/2026.

const HEADER = 'Dry run: nothing written. Add --write to move these entries.';

const partial = `${HEADER}
.memory/decisions.md: 1 to move, 1 to keep
  keep line 3: text outside any entry
  keep line 5, "### 31/02/2026: Bad date": not a real date
  move .memory/records/good-one.md, 2026-12-01: Good one
    summary: use y
  afterwards: the log keeps what can't be moved
`;

const mixed = `${HEADER}
.memory/decisions.md: 2 to move, 1 to keep
  keep line 3: text outside any entry
  move .memory/records/good-one.md, 2026-12-01: Good one
    summary: use y
  keep line 10, "### 31/02/2026: Bad date": not a real date
  move .memory/records/undated-thing.md, no date so 2026-12-12: Undated thing
    summary: w
  afterwards: the log keeps what can't be moved
.memory/pitfalls.md: skipped, it's a symbolic link; move its entries by hand
`;

const rerun = `${HEADER}
.memory/decisions.md: 1 to keep
  keep line 3: text outside any entry
  keep line 5, "### 31/02/2026: Bad date": not a real date
  afterwards: the log keeps what can't be moved
`;

const already = `${HEADER}
.memory/decisions.md: 2 already in records, 1 to keep
  keep line 3: text outside any entry
  already in records .memory/records/good-one.md: Good one
  keep line 10, "### 31/02/2026: Bad date": not a real date
  already in records .memory/records/undated-thing.md: Undated thing
  afterwards: the log keeps what can't be moved
`;

const moveLines = (count: number): string[] =>
    Array.from({ length: count }, (_, index) => [
        `  move .memory/records/entry-${index}.md, 2026-12-07: Entry ${index}`,
        `    summary: summary ${index}`,
    ]).flat();

const deleted = [
    HEADER,
    '.memory/decisions.md: 14 to move',
    ...moveLines(14),
    '  afterwards: the log is deleted',
    '.memory/pitfalls.md: nothing to move',
    '  afterwards: the log is deleted',
    '',
].join('\n');

const cut = `${HEADER}
.memory/decisions.md: 2 to move, 1 to keep
  keep line 3: text outside any entry
… 7 more lines
`;

describe('parseMemoryDryRun (AC23)', () => {
    test('the partial case: one to move, the log kept', () => {
        expect(parseMemoryDryRun(partial)).toEqual({
            logs: [
                {
                    path: '.memory/decisions.md',
                    move: 1,
                    already: 0,
                    keep: 1,
                    deleted: false,
                },
            ],
            undated: 0,
            notes: [
                '.memory/decisions.md keep line 3: text outside any entry',
                '.memory/decisions.md keep line 5, "### 31/02/2026: Bad date": not a real date',
            ],
        });
    });

    test('counts entries with no date and reads a skipped log', () => {
        expect(parseMemoryDryRun(mixed)).toEqual({
            logs: [
                {
                    path: '.memory/decisions.md',
                    move: 2,
                    already: 0,
                    keep: 1,
                    deleted: false,
                },
                {
                    path: '.memory/pitfalls.md',
                    move: 0,
                    already: 0,
                    keep: 0,
                    deleted: false,
                    skipped: "it's a symbolic link",
                },
            ],
            undated: 1,
            today: '2026-12-12',
            notes: [
                '.memory/decisions.md keep line 3: text outside any entry',
                '.memory/decisions.md keep line 10, "### 31/02/2026: Bad date": not a real date',
                ".memory/pitfalls.md skipped, it's a symbolic link; move its entries by hand",
            ],
        });
    });

    test('a rerun with only entries it cannot move has nothing to move', () => {
        expect(parseMemoryDryRun(rerun)?.logs).toEqual([
            {
                path: '.memory/decisions.md',
                move: 0,
                already: 0,
                keep: 1,
                deleted: false,
            },
        ]);
    });

    test('entries already in records are counted', () => {
        expect(parseMemoryDryRun(already)?.logs).toEqual([
            {
                path: '.memory/decisions.md',
                move: 0,
                already: 2,
                keep: 1,
                deleted: false,
            },
        ]);
    });

    test('No older logs. has no logs', () => {
        expect(parseMemoryDryRun('No older logs.\n')).toEqual({
            logs: [],
            undated: 0,
            notes: [],
        });
    });

    test('a log deleted after 14 to move', () => {
        expect(parseMemoryDryRun(deleted)?.logs).toEqual([
            {
                path: '.memory/decisions.md',
                move: 14,
                already: 0,
                keep: 0,
                deleted: true,
            },
            {
                path: '.memory/pitfalls.md',
                move: 0,
                already: 0,
                keep: 0,
                deleted: true,
            },
        ]);
    });

    test('output cut short counts a log with no afterwards line as deleted', () => {
        expect(parseMemoryDryRun(cut)).toEqual({
            logs: [
                {
                    path: '.memory/decisions.md',
                    move: 2,
                    already: 0,
                    keep: 1,
                    deleted: true,
                },
            ],
            undated: 0,
            notes: ['.memory/decisions.md keep line 3: text outside any entry'],
            cut: true,
        });
    });

    test('output that is not cut short is not marked as cut', () => {
        expect(parseMemoryDryRun(deleted)).not.toHaveProperty('cut');
    });

    test('control characters in item lines are removed from notes', () => {
        const plan = parseMemoryDryRun(
            `${HEADER}\n.memory/decisions.md: 1 to keep\n  keep line 5, "### Bad\u001b[31m \u202edate": not a real date\n  afterwards: the log keeps what can't be moved\n`,
        );

        expect(plan?.notes).toEqual([
            '.memory/decisions.md keep line 5, "### Bad date": not a real date',
        ]);
    });

    test('CRLF line endings are read', () => {
        expect(parseMemoryDryRun(mixed.replace(/\n/g, '\r\n'))).toEqual(
            parseMemoryDryRun(mixed),
        );
    });

    test.each([
        ['empty output', ''],
        ['a different first line', partial.replace(HEADER, 'Dry run.')],
        ['the write header', partial.replace(HEADER, 'Wrote 1 records.')],
        [
            'an unknown log',
            partial.replace('.memory/decisions.md:', '.memory/other.md:'),
        ],
        ['unknown counts', partial.replace('1 to move', '1 to shuffle')],
        [
            'an unknown item line',
            partial.replace('  keep line 3', '  zap line 3'),
        ],
        [
            'an unknown afterwards line',
            partial.replace("the log keeps what can't be moved", 'who knows'),
        ],
        [
            'a log with no afterwards line, not cut short',
            partial.replace(
                "  afterwards: the log keeps what can't be moved\n",
                '',
            ),
        ],
        ['an item line before any log', `${HEADER}\n  keep line 3: text\n`],
        ['a line after the cut', `${cut}.memory/pitfalls.md: 1 to move\n`],
        ['an unindented stray line', `${partial}Something else\n`],
        [
            'an item line under a skipped log',
            `${mixed}  move x, 2026-12-01: y\n`,
        ],
        [
            'a move line with a bad date',
            partial.replace(', 2026-12-01:', ', 01/12/2026:'),
        ],
    ])('%s gives undefined', (_name, stdout) => {
        expect(parseMemoryDryRun(stdout)).toBeUndefined();
    });
});

describe('parseMemoryWrite (AC28, AC29)', () => {
    test('reads the records written and what happened to each log', () => {
        expect(
            parseMemoryWrite(`Wrote 2 records.
.memory/decisions.md: 2 moved, 1 kept
  kept line 3: text outside any entry
  moved .memory/records/good-one.md, 2026-12-01: Good one
    summary: use y
  kept line 10, "### 31/02/2026: Bad date": not a real date
  moved .memory/records/undated-thing.md, no date so 2026-12-12: Undated thing
    summary: w
  done: the log keeps what can't be moved
.memory/pitfalls.md: 1 moved
  moved .memory/records/p-one.md, 2026-12-01: P one
    summary: a
  done: the log is deleted
`),
        ).toEqual({
            records: 2,
            logs: [
                { path: '.memory/decisions.md', deleted: false },
                { path: '.memory/pitfalls.md', deleted: true },
            ],
            failed: [],
        });
    });

    test('reads failed lines', () => {
        expect(
            parseMemoryWrite(`Wrote 1 records.
.memory/pitfalls.md: 1 moved, 1 failed
  moved .memory/records/p-one.md, 2026-12-01: P one
    summary: a
  failed .memory/records/p-two.md: EACCES; the entry stays in its log
  done: the log keeps what can't be moved
.memory/decisions.md: 1 moved
  moved .memory/records/d-one.md, 2026-12-01: D one
    summary: a
  failed .memory/decisions.md: EPERM; the entries stay in the log
`),
        ).toEqual({
            records: 1,
            logs: [
                { path: '.memory/pitfalls.md', deleted: false },
                { path: '.memory/decisions.md', deleted: false },
            ],
            failed: [
                'failed .memory/records/p-two.md: EACCES; the entry stays in its log',
                'failed .memory/decisions.md: EPERM; the entries stay in the log',
            ],
        });
    });

    test('leaves the count out when the first line is missing', () => {
        expect(parseMemoryWrite('something else\n')).toEqual({
            logs: [],
            failed: [],
        });
    });

    test('removes control characters from failed lines', () => {
        expect(
            parseMemoryWrite(
                'Wrote 0 records.\n.memory/pitfalls.md: 1 failed\n  failed .memory/records/p\u001b[2J.md: EACCES\u0007; the entry stays in its log\n',
            ).failed,
        ).toEqual([
            'failed .memory/records/p.md: EACCES; the entry stays in its log',
        ]);
    });
});
