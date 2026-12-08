import type { Eol, ExistingText } from './detect';

const BOM_TEXT = '\uFEFF';
const BOM_BYTES = Buffer.from([0xef, 0xbb, 0xbf]);

/** Lines of context around each change in a diff. */
const CONTEXT = 2;

/**
 * Above this many table cells the diff skips the LCS search and shows the
 * changed middle as removed then added: still correct, just not minimal.
 */
const MAX_CELLS = 4_000_000;

const toLf = (text: string): string => text.replace(/\r\n/g, '\n');

/** The text's lines, without a final empty line for a trailing newline. */
const linesOf = (text: string): string[] => {
    const lf = toLf(text);

    if (lf === '') {
        return [];
    }

    const lines = lf.split('\n');

    if (lines.at(-1) === '') {
        lines.pop();
    }

    return lines;
};

/** The text with the given BOM and EOL style, ending in exactly one newline. */
export const withFormat = (
    text: string,
    { bom, eol }: { bom: boolean; eol: Eol },
): string => {
    const body = `${toLf(text).replace(/\n+$/, '')}\n`;

    return `${bom ? BOM_TEXT : ''}${eol === '\n' ? body : body.replace(/\n/g, eol)}`;
};

/**
 * `CLAUDE.md` with `@AGENTS.md` and a blank line added at the top. Works on
 * the bytes, so the BOM stays first and the rest is kept exactly.
 */
export const prependImport = ({
    bytes,
    bom,
    eol,
}: Pick<ExistingText, 'bytes' | 'bom' | 'eol'>): Buffer =>
    Buffer.concat([
        bom ? BOM_BYTES : Buffer.alloc(0),
        Buffer.from(`@AGENTS.md${eol}${eol}`),
        bom ? bytes.subarray(BOM_BYTES.length) : bytes,
    ]);

/** True when the texts differ only in line endings and trailing newlines. */
export const sameContent = (a: string, b: string): boolean =>
    toLf(a).replace(/\n+$/, '') === toLf(b).replace(/\n+$/, '');

/**
 * Every non-blank line of `before`, trimmed, that isn't a trimmed line of
 * `after`, each listed once. A reworded line counts as lost.
 */
export const lostLines = (before: string, after: string): string[] => {
    const kept = new Set(linesOf(after).map((line) => line.trim()));
    const lost = new Set<string>();

    for (const line of linesOf(before)) {
        const trimmed = line.trim();

        if (trimmed !== '' && !kept.has(trimmed)) {
            lost.add(trimmed);
        }
    }

    return [...lost];
};

type Op = { type: ' ' | '-' | '+'; line: string };

const same = (lines: readonly string[]): Op[] =>
    lines.map((line) => ({ type: ' ', line }));

/** The edit script for lines with no common first or last line. */
const middleOps = (a: readonly string[], b: readonly string[]): Op[] => {
    const removed = a.map((line): Op => ({ type: '-', line }));
    const added = b.map((line): Op => ({ type: '+', line }));

    if (a.length === 0 || b.length === 0 || a.length * b.length > MAX_CELLS) {
        return [...removed, ...added];
    }

    const width = b.length + 1;
    // table[i * width + j] is the LCS length of a[i..] and b[j..].
    const table = new Uint32Array((a.length + 1) * width);

    for (let i = a.length - 1; i >= 0; i--) {
        for (let j = b.length - 1; j >= 0; j--) {
            table[i * width + j] =
                a[i] === b[j]
                    ? (table[(i + 1) * width + j + 1] ?? 0) + 1
                    : Math.max(
                          table[(i + 1) * width + j] ?? 0,
                          table[i * width + j + 1] ?? 0,
                      );
        }
    }

    const ops: Op[] = [];
    let i = 0;
    let j = 0;

    while (i < a.length && j < b.length) {
        if (a[i] === b[j]) {
            ops.push({ type: ' ', line: a[i] as string });
            i++;
            j++;
        } else if (
            (table[(i + 1) * width + j] ?? 0) >= (table[i * width + j + 1] ?? 0)
        ) {
            ops.push({ type: '-', line: a[i] as string });
            i++;
        } else {
            ops.push({ type: '+', line: b[j] as string });
            j++;
        }
    }

    return [...ops, ...removed.slice(i), ...added.slice(j)];
};

const editScript = (a: readonly string[], b: readonly string[]): Op[] => {
    let start = 0;

    while (start < a.length && start < b.length && a[start] === b[start]) {
        start++;
    }

    let endA = a.length;
    let endB = b.length;

    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
        endA--;
        endB--;
    }

    return [
        ...same(a.slice(0, start)),
        ...middleOps(a.slice(start, endA), b.slice(start, endB)),
        ...same(a.slice(endA)),
    ];
};

const range = (start: number, count: number): string =>
    `${count === 0 ? start : start + 1},${count}`;

/**
 * A unified diff of the texts' lines, with 2 lines of context, `@@ -a,b +c,d @@`
 * hunk headers and ` `, `-` and `+` prefixes. Empty when the lines are equal.
 * Line endings are ignored.
 */
export const lineDiff = (before: string, after: string): string[] => {
    const ops = editScript(linesOf(before), linesOf(after));
    const changes = ops.flatMap((op, index) =>
        op.type === ' ' ? [] : [index],
    );

    if (changes.length === 0) {
        return [];
    }

    // Where each op starts in the old and new lines.
    const oldAt: number[] = [];
    const newAt: number[] = [];
    let oldLine = 0;
    let newLine = 0;

    for (const op of ops) {
        oldAt.push(oldLine);
        newAt.push(newLine);
        oldLine += op.type === '+' ? 0 : 1;
        newLine += op.type === '-' ? 0 : 1;
    }

    const hunks: [number, number][] = [];

    for (const index of changes) {
        const first = Math.max(0, index - CONTEXT);
        const last = Math.min(ops.length - 1, index + CONTEXT);
        const previous = hunks.at(-1);

        if (previous && first <= previous[1] + 1) {
            previous[1] = last;
        } else {
            hunks.push([first, last]);
        }
    }

    return hunks.flatMap(([first, last]) => {
        const slice = ops.slice(first, last + 1);
        const oldCount = slice.filter((op) => op.type !== '+').length;
        const newCount = slice.filter((op) => op.type !== '-').length;

        return [
            `@@ -${range(oldAt[first] ?? 0, oldCount)} +${range(newAt[first] ?? 0, newCount)} @@`,
            ...slice.map((op) => `${op.type}${op.line}`),
        ];
    });
};

/** The diff's added and removed line counts, as `+<added> −<removed>`. */
export const changeCounts = (diff: readonly string[]): string => {
    const body = diff.filter((line) => !line.startsWith('@@'));
    const added = body.filter((line) => line.startsWith('+')).length;
    const removed = body.filter((line) => line.startsWith('-')).length;

    return `+${added} \u2212${removed}`;
};
