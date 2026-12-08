import { describe, expect, test } from 'vitest';
import {
    changeCounts,
    lineDiff,
    lostLines,
    prependImport,
    sameContent,
    withFormat,
} from '../src/tools/primer/text';

describe('withFormat (AC15)', () => {
    test('ends in exactly one newline', () => {
        expect(withFormat('# A\n\n\n', { bom: false, eol: '\n' })).toBe(
            '# A\n',
        );
        expect(withFormat('# A', { bom: false, eol: '\n' })).toBe('# A\n');
    });

    test('uses the EOL style throughout', () => {
        expect(withFormat('# A\n\n- b\r\n', { bom: false, eol: '\r\n' })).toBe(
            '# A\r\n\r\n- b\r\n',
        );
    });

    test('puts the BOM first', () => {
        expect(withFormat('# A\n', { bom: true, eol: '\r\n' })).toBe(
            '\uFEFF# A\r\n',
        );
    });
});

describe('prependImport (AC8)', () => {
    const existing = (
        text: string,
        bom = false,
        eol: '\n' | '\r\n' = '\n',
    ) => ({
        bytes: Buffer.from(`${bom ? '\uFEFF' : ''}${text}`),
        bom,
        eol,
    });

    test('adds the import and a blank line at the top', () => {
        expect(prependImport(existing('# Claude\n')).toString()).toBe(
            '@AGENTS.md\n\n# Claude\n',
        );
    });

    test('keeps CRLF and the BOM first', () => {
        expect(
            prependImport(existing('# Claude\r\n', true, '\r\n')).toString(),
        ).toBe('\uFEFF@AGENTS.md\r\n\r\n# Claude\r\n');
    });

    test('keeps bytes that are not UTF-8', () => {
        const bytes = Buffer.from([0x23, 0xff, 0x0a]);

        expect(prependImport({ bytes, bom: false, eol: '\n' })).toEqual(
            Buffer.concat([Buffer.from('@AGENTS.md\n\n'), bytes]),
        );
    });

    test('an empty file gets the import and the blank line', () => {
        expect(prependImport(existing('')).toString()).toBe('@AGENTS.md\n\n');
    });
});

describe('lostLines (AC15)', () => {
    test('lists trimmed existing lines missing from the new text', () => {
        expect(
            lostLines(
                '# Notes\n\n- Keep it short.\n  - Use tabs.\n- Same\n',
                '# Rules\n\n- Keep it short.\n- Same  \n',
            ),
        ).toEqual(['# Notes', '- Use tabs.']);
    });

    test('ignores blank lines and lists each line once', () => {
        expect(lostLines('a\n\n   \na\r\n', 'b\n')).toEqual(['a']);
    });

    test('nothing is lost when every line survives', () => {
        expect(lostLines('a\r\nb\r\n', 'b\na\nc\n')).toEqual([]);
    });
});

describe('sameContent (AC15)', () => {
    test('ignores CRLF and trailing newlines only', () => {
        expect(sameContent('a\r\nb\r\n\r\n', 'a\nb')).toBe(true);
        expect(sameContent('a\nb\n', 'a\nb \n')).toBe(false);
    });
});

describe('lineDiff (AC15)', () => {
    const lines = (count: number): string[] =>
        Array.from({ length: count }, (_, i) => `line ${i + 1}`);
    const text = (items: string[]): string => `${items.join('\n')}\n`;

    test('identical input has no hunks', () => {
        expect(lineDiff('a\nb\n', 'a\r\nb\r\n')).toEqual([]);
    });

    test('additions only, from an empty file', () => {
        expect(lineDiff('', 'a\nb\n')).toEqual(['@@ -0,0 +1,2 @@', '+a', '+b']);
    });

    test('deletions only, to an empty file', () => {
        expect(lineDiff('a\nb\n', '')).toEqual(['@@ -1,2 +0,0 @@', '-a', '-b']);
    });

    test('a change in the middle, with 2 lines of context', () => {
        const before = lines(7);
        const after = [...before];

        after[3] = 'changed';

        expect(lineDiff(text(before), text(after))).toEqual([
            '@@ -2,5 +2,5 @@',
            ' line 2',
            ' line 3',
            '-line 4',
            '+changed',
            ' line 5',
            ' line 6',
        ]);
    });

    test('changes far apart get separate hunks', () => {
        const before = lines(12);
        const after = [...before];

        after[0] = 'first';
        after[11] = 'last';

        expect(lineDiff(text(before), text(after))).toEqual([
            '@@ -1,3 +1,3 @@',
            '-line 1',
            '+first',
            ' line 2',
            ' line 3',
            '@@ -10,3 +10,3 @@',
            ' line 10',
            ' line 11',
            '-line 12',
            '+last',
        ]);
    });

    test('changes 4 lines apart share a hunk', () => {
        const before = lines(8);
        const after = [...before];

        after[1] = 'two';
        after[6] = 'seven';

        expect(lineDiff(text(before), text(after))).toEqual([
            '@@ -1,8 +1,8 @@',
            ' line 1',
            '-line 2',
            '+two',
            ' line 3',
            ' line 4',
            ' line 5',
            ' line 6',
            '-line 7',
            '+seven',
            ' line 8',
        ]);
    });

    test('a mixed change: insertions and deletions', () => {
        expect(
            lineDiff(
                '# A\nkeep\ndrop\nkeep 2\n',
                '# A\nnew\nkeep\nkeep 2\nend\n',
            ),
        ).toEqual([
            '@@ -1,4 +1,5 @@',
            ' # A',
            '+new',
            ' keep',
            '-drop',
            ' keep 2',
            '+end',
        ]);
    });

    test('a pure insertion after a line gives that line as the start', () => {
        expect(lineDiff(text(lines(5)), text([...lines(5), 'six']))).toEqual([
            '@@ -4,2 +4,3 @@',
            ' line 4',
            ' line 5',
            '+six',
        ]);
    });

    test('very large inputs still give a correct diff', () => {
        const before = Array.from({ length: 3000 }, (_, i) => `old ${i}`);
        const after = Array.from({ length: 3000 }, (_, i) => `new ${i}`);
        const diff = lineDiff(text(before), text(after));

        expect(diff[0]).toBe('@@ -1,3000 +1,3000 @@');
        expect(changeCounts(diff)).toBe('+3000 \u22123000');
    });
});

describe('changeCounts', () => {
    test('counts added and removed lines, not headers', () => {
        expect(
            changeCounts(['@@ -1,2 +1,3 @@', ' a', '-b', '+c', '+d', '+---']),
        ).toBe('+3 \u22121');
        expect(changeCounts([])).toBe('+0 \u22120');
    });
});
