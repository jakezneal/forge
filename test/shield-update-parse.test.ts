import { describe, expect, test } from 'vitest';
import { parseUpdateDryRun } from '../src/tools/shield/run';

// shield 0.31.1's `--update --dry-run` stdout for a 0.28.0 installation with
// an edited `.agents/handoffs.md`, captured during planning (12/12/2026),
// cut down: only the folder path changed and some lines are left out.
const captured = `Dry run: nothing will be changed.
Updating shield 0.28.0 to 0.31.1 in /tmp/demo for: claude (roles: architect developer reviewer tester)
  updated   .agents/README.md
  kept      .agents/handoffs.md (you edited it; new version in .agents/handoffs.md.shield-new)
  added     .agents/scripts/shield-memory.mjs
  updated   AGENTS.md
  written   .agents/shield.manifest

Dry run complete: 13 change(s) would be made.
`;

const withSummary = (lines: string[], count = lines.length): string =>
    [
        'Dry run: nothing will be changed.',
        'Updating shield 0.28.0 to 0.31.1 in /tmp/demo for: claude (roles: architect)',
        ...lines,
        '',
        `Dry run complete: ${count} change(s) would be made.`,
        '',
    ].join('\n');

describe('parseUpdateDryRun', () => {
    test('reads the captured 0.31.1 output', () => {
        expect(parseUpdateDryRun(captured)).toEqual({
            changes: [
                { label: 'updated', path: '.agents/README.md' },
                { label: 'added', path: '.agents/scripts/shield-memory.mjs' },
                { label: 'updated', path: 'AGENTS.md' },
                { label: 'written', path: '.agents/shield.manifest' },
            ],
            kept: ['.agents/handoffs.md'],
            notes: [],
            count: 13,
        });
    });

    test('a removed line with a bracketed detail gives a bare path', () => {
        const plan = parseUpdateDryRun(
            withSummary([
                '  removed   .agents/retired.md (no longer part of shield for these tools and roles)',
                '  restored  .agents/dispatcher.md',
            ]),
        );

        expect(plan).toMatchObject({
            changes: [
                { label: 'removed', path: '.agents/retired.md' },
                { label: 'restored', path: '.agents/dispatcher.md' },
            ],
            kept: [],
            count: 2,
        });
    });

    test('uncounted kept notices, skipped notices and notes become notes', () => {
        const plan = parseUpdateDryRun(
            withSummary(
                [
                    "  kept      .agents/old.md (shield no longer ships it, but your edited .agents/handoffs.md still reads it. Merge shield's new version of that file, and the next update removes this one)",
                    "  skipped   AGENTS.md (it's a symlink; check it reaches a file with shield's section)",
                    '  note      .skills/tools.md is never changed by shield: add rows for Designer',
                    '  written   .agents/shield.manifest',
                ],
                1,
            ),
        );

        expect(plan).toEqual({
            changes: [{ label: 'written', path: '.agents/shield.manifest' }],
            kept: [],
            notes: [
                "kept .agents/old.md (shield no longer ships it, but your edited .agents/handoffs.md still reads it. Merge shield's new version of that file, and the next update removes this one)",
                "skipped AGENTS.md (it's a symlink; check it reaches a file with shield's section)",
                '.skills/tools.md is never changed by shield: add rows for Designer',
            ],
            count: 1,
        });
    });

    test('Already up to date. gives up-to-date', () => {
        expect(
            parseUpdateDryRun(
                'Dry run: nothing will be changed.\nUpdating shield 0.31.1 to 0.31.1 in /tmp/demo for: claude (roles: architect)\n\nAlready up to date.\n',
            ),
        ).toBe('up-to-date');
    });

    test('output without the summary gives undefined', () => {
        expect(parseUpdateDryRun('')).toBeUndefined();
        expect(
            parseUpdateDryRun(
                'Dry run: nothing will be changed.\n  updated   .agents/README.md\n',
            ),
        ).toBeUndefined();
        expect(
            parseUpdateDryRun(`${captured}Something else.\n`),
        ).toBeUndefined();
    });

    test('control characters and escape sequences are removed', () => {
        const plan = parseUpdateDryRun(
            withSummary([
                '  updated   .agents/\u001b[31mREADME\u001b[0m.md',
                '  kept      .agents/hand\u202eoffs.md (you edited it; new version in .agents/handoffs.md.shield-new)',
                '  note      a\u0007 note',
            ]),
        );

        expect(plan).toMatchObject({
            changes: [{ label: 'updated', path: '.agents/README.md' }],
            kept: ['.agents/handoffs.md'],
            notes: ['a note'],
        });
    });

    test("a kept file's copy is always its path plus .shield-new, whatever shield names", () => {
        const plan = parseUpdateDryRun(
            withSummary([
                '  kept      .agents/handoffs.md (you edited it; new version in ../elsewhere.md)',
            ]),
        );

        expect(plan).toMatchObject({ kept: ['.agents/handoffs.md'] });
    });

    test('CRLF line endings are read', () => {
        expect(parseUpdateDryRun(captured.replace(/\n/g, '\r\n'))).toEqual(
            parseUpdateDryRun(captured),
        );
    });
});
