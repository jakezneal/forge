import { describe, expect, test } from 'vitest';
import type {
    ShieldMemoryPlan,
    ShieldMemoryResult,
    ShieldUpdatePlan,
    UpdateShieldResult,
} from '../src/tools/shield';
import {
    describeMemoryPlan,
    describeUpdatePlan,
    reportUpdateResult,
} from '../src/tools/shield/report';

const NEXT =
    'Next: review and commit the changes, then start a new session in your agent tool.';

const COMMIT_FIRST =
    'Note: Commit any changes to .memory first: once a log is changed or deleted, only git can restore it.';

const SEE_ALL =
    'Note: To see every entry, run: node .agents/scripts/shield-memory.mjs migrate';

const plan = (extra: Partial<ShieldUpdatePlan> = {}): ShieldUpdatePlan => ({
    kind: 'update',
    cwd: '/tmp/demo',
    from: '0.28.0',
    to: '0.31.1',
    tools: ['claude', 'cursor'],
    roles: ['architect', 'developer'],
    changes: [],
    kept: [],
    notes: [],
    warnings: [],
    count: 0,
    destructive: false,
    ...extra,
});

describe('describeUpdatePlan (AC10)', () => {
    test('lists the headline, counts, root files, kept files and notes in order', () => {
        expect(
            describeUpdatePlan(
                plan({
                    changes: [
                        { label: 'updated', path: '.agents/README.md' },
                        { label: 'updated', path: '.claude/agents/a.md' },
                        { label: 'added', path: '.agents/scripts/x.mjs' },
                        { label: 'restored', path: '.agents/dispatcher.md' },
                        { label: 'removed', path: '.agents/retired.md' },
                        { label: 'removed', path: '.claude/old.md' },
                        { label: 'updated', path: 'AGENTS.md' },
                        { label: 'created', path: 'CLAUDE.md' },
                        { label: 'written', path: '.agents/shield.manifest' },
                        { label: 'created', path: '.memory/product.md' },
                        { label: 'renamed', path: '.agents/odd.md' },
                    ],
                    kept: ['.agents/handoffs.md', '.agents/models.md'],
                    notes: ['a note'],
                    warnings: ['a warning'],
                    count: 12,
                    destructive: true,
                }),
            ),
        ).toEqual([
            'Update shield 0.28.0 to 0.31.1 for Claude Code, Cursor, keeping its roles (architect, developer)',
            'Update 2 files under .agents, .claude',
            'Add 1 file under .agents',
            'Restore 1 file under .agents',
            'Remove 2 files: .agents/retired.md, .claude/old.md',
            "Update shield's section in AGENTS.md",
            'Create CLAUDE.md',
            'Create .memory/product.md',
            'renamed .agents/odd.md',
            "Keep 2 files you edited, and write shield's new version beside each as <file>.shield-new: .agents/handoffs.md, .agents/models.md",
            'Note: a note',
            'Note: a warning',
        ]);
    });

    test('one kept file', () => {
        expect(
            describeUpdatePlan(plan({ kept: ['.agents/handoffs.md'] })),
        ).toContain(
            "Keep 1 file you edited, and write shield's new version beside each as <file>.shield-new: .agents/handoffs.md",
        );
    });

    test('an unknown version reads from an unknown version (AC8)', () => {
        expect(describeUpdatePlan(plan({ from: undefined }))[0]).toBe(
            'Update shield from an unknown version to 0.31.1 for Claude Code, Cursor, keeping its roles (architect, developer)',
        );
    });

    test('the same version reads Refresh', () => {
        expect(describeUpdatePlan(plan({ from: '0.31.1' }))[0]).toBe(
            'Refresh shield 0.31.1 for Claude Code, Cursor, keeping its roles (architect, developer)',
        );
    });

    test('no recorded roles leaves the list out', () => {
        expect(describeUpdatePlan(plan({ roles: [] }))[0]).toBe(
            'Update shield 0.28.0 to 0.31.1 for Claude Code, Cursor, keeping its roles',
        );
    });
});

const memoryPlan = (
    extra: Partial<ShieldMemoryPlan> = {},
): ShieldMemoryPlan => ({
    kind: 'memory',
    logs: [],
    undated: 0,
    today: '2026-12-12',
    notes: [],
    entries: 0,
    destructive: false,
    ...extra,
});

describe('describeMemoryPlan (AC24)', () => {
    test('one line per log with work, then the notes', () => {
        expect(
            describeMemoryPlan(
                memoryPlan({
                    logs: [
                        {
                            path: '.memory/decisions.md',
                            move: 1,
                            already: 2,
                            keep: 3,
                            deleted: false,
                        },
                        {
                            path: '.memory/pitfalls.md',
                            move: 14,
                            already: 0,
                            keep: 0,
                            deleted: true,
                        },
                    ],
                    undated: 2,
                    notes: [
                        '.memory/decisions.md keep line 3: text outside any entry',
                    ],
                    entries: 17,
                    destructive: true,
                }),
            ),
        ).toEqual([
            ".memory/decisions.md: move 1 entry into .memory/records/, remove 2 already in records, keep 3 it can't move, and keep the log",
            '.memory/pitfalls.md: move 14 entries into .memory/records/, then delete the log',
            "Note: 2 entries have no date, so their records get today's date (2026-12-12)",
            'Note: .memory/decisions.md keep line 3: text outside any entry',
            COMMIT_FIRST,
            SEE_ALL,
        ]);
    });

    test('logs without work and skipped logs get no line of their own', () => {
        expect(
            describeMemoryPlan(
                memoryPlan({
                    logs: [
                        {
                            path: '.memory/decisions.md',
                            move: 0,
                            already: 0,
                            keep: 2,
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
                    notes: [
                        ".memory/pitfalls.md skipped, it's a symbolic link; move its entries by hand",
                    ],
                }),
            ),
        ).toEqual([
            "Note: 1 entry has no date, so its record gets today's date (2026-12-12)",
            "Note: .memory/pitfalls.md skipped, it's a symbolic link; move its entries by hand",
            COMMIT_FIRST,
            SEE_ALL,
        ]);
    });

    test('a log with nothing to move that shield deletes gets a line', () => {
        expect(
            describeMemoryPlan(
                memoryPlan({
                    logs: [
                        {
                            path: '.memory/decisions.md',
                            move: 2,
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
                    ],
                    entries: 2,
                    destructive: true,
                }),
            ),
        ).toEqual([
            '.memory/decisions.md: move 2 entries into .memory/records/, then delete the log',
            '.memory/pitfalls.md: nothing to move, then delete the log',
            COMMIT_FIRST,
            SEE_ALL,
        ]);
    });

    test('shows at most 20 notes', () => {
        const notes = Array.from({ length: 25 }, (_, index) => `note ${index}`);
        const lines = describeMemoryPlan(memoryPlan({ notes }));

        expect(lines).toEqual([
            ...notes.slice(0, 20).map((note) => `Note: ${note}`),
            'Note: … and 5 more',
            COMMIT_FIRST,
            SEE_ALL,
        ]);
    });
});

const result = (
    extra: Partial<UpdateShieldResult> = {},
): UpdateShieldResult => ({
    action: 'updated',
    from: '0.28.0',
    to: '0.31.1',
    tools: ['claude'],
    roles: ['architect'],
    count: 6,
    kept: [],
    warnings: [],
    ...extra,
});

const memory = (
    extra: Partial<ShieldMemoryResult> & Pick<ShieldMemoryResult, 'action'>,
): ShieldMemoryResult => ({ entries: 2, logs: [], ...extra });

describe('reportUpdateResult (AC12, AC26 to AC28)', () => {
    test('declined', () => {
        expect(reportUpdateResult(result({ action: 'declined' }))).toEqual([
            { level: 'info', text: 'Left shield unchanged' },
        ]);
    });

    test('up to date', () => {
        expect(
            reportUpdateResult(
                result({ action: 'up-to-date', from: '0.31.1', count: 0 }),
            ),
        ).toEqual([
            { level: 'info', text: 'shield 0.31.1 is already up to date' },
        ]);
    });

    test('updated, with kept files and warnings', () => {
        expect(
            reportUpdateResult(
                result({
                    kept: ['.agents/handoffs.md', '.agents/models.md'],
                    warnings: ['a warning'],
                }),
            ),
        ).toEqual([
            {
                level: 'success',
                text: 'Updated shield 0.28.0 to 0.31.1 (6 changes)',
            },
            {
                level: 'warn',
                text: 'Kept 2 files you edited. Merge each <file>.shield-new into its file, then delete the copy: .agents/handoffs.md, .agents/models.md',
            },
            { level: 'warn', text: 'a warning' },
            { level: 'info', text: NEXT },
        ]);
    });

    test('updated from an unknown version, with one change and one kept file', () => {
        expect(
            reportUpdateResult(
                result({
                    from: undefined,
                    count: 1,
                    kept: ['.agents/handoffs.md'],
                }),
            ),
        ).toEqual([
            {
                level: 'success',
                text: 'Updated shield from an unknown version to 0.31.1 (1 change)',
            },
            {
                level: 'warn',
                text: 'Kept 1 file you edited. Merge each <file>.shield-new into its file, then delete the copy: .agents/handoffs.md',
            },
            { level: 'info', text: NEXT },
        ]);
    });

    test('memory declined', () => {
        expect(
            reportUpdateResult(
                result({ memory: memory({ action: 'declined' }) }),
            ).slice(1),
        ).toEqual([
            {
                level: 'info',
                text: "Left shield's older memory logs as they are. To move them later, rerun forge update shield.",
            },
            { level: 'info', text: NEXT },
        ]);
    });

    test('memory pending', () => {
        expect(
            reportUpdateResult(
                result({ memory: memory({ action: 'pending', entries: 1 }) }),
            ).slice(1),
        ).toEqual([
            {
                level: 'info',
                text: "shield's older memory logs have 1 entry to move into .memory/records/. Forge moves them only after you confirm: rerun forge update shield without --yes.",
            },
            { level: 'info', text: NEXT },
        ]);
        expect(
            reportUpdateResult(
                result({
                    action: 'up-to-date',
                    memory: memory({ action: 'pending', entries: 6 }),
                }),
            ),
        ).toEqual([
            { level: 'info', text: 'shield 0.31.1 is already up to date' },
            {
                level: 'info',
                text: "shield's older memory logs have 6 entries to move into .memory/records/. Forge moves them only after you confirm: rerun forge update shield without --yes.",
            },
        ]);
    });

    test('memory skipped is a warning', () => {
        expect(
            reportUpdateResult(
                result({
                    action: 'up-to-date',
                    memory: memory({
                        action: 'skipped',
                        entries: 0,
                        reason: 'the reason',
                    }),
                }),
            ),
        ).toEqual([
            { level: 'info', text: 'shield 0.31.1 is already up to date' },
            { level: 'warn', text: 'the reason' },
        ]);
    });

    test('memory moved, after an update', () => {
        expect(
            reportUpdateResult(
                result({
                    memory: memory({
                        action: 'moved',
                        records: 3,
                        logs: [
                            {
                                path: '.memory/decisions.md',
                                deleted: true,
                                keep: 0,
                            },
                            {
                                path: '.memory/pitfalls.md',
                                deleted: false,
                                keep: 2,
                            },
                        ],
                    }),
                }),
            ).slice(1),
        ).toEqual([
            {
                level: 'success',
                text: "Moved shield's older memory logs into .memory/records/ (3 records written)",
            },
            { level: 'info', text: '.memory/decisions.md was deleted' },
            {
                level: 'info',
                text: ".memory/pitfalls.md keeps the entries shield couldn't move; fix them and rerun forge update shield, or move them by hand",
            },
            { level: 'info', text: NEXT },
        ]);
    });

    test('a log kept only for text outside entries says so', () => {
        expect(
            reportUpdateResult(
                result({
                    memory: memory({
                        action: 'moved',
                        records: 2,
                        logs: [
                            {
                                path: '.memory/decisions.md',
                                deleted: false,
                                keep: 0,
                            },
                        ],
                    }),
                }),
            ).slice(2, 3),
        ).toEqual([
            {
                level: 'info',
                text: ".memory/decisions.md keeps text shield couldn't move",
            },
        ]);
    });

    test('memory moved when up to date ends with the next step', () => {
        expect(
            reportUpdateResult(
                result({
                    action: 'up-to-date',
                    memory: memory({
                        action: 'moved',
                        records: 1,
                        logs: [
                            {
                                path: '.memory/decisions.md',
                                deleted: true,
                                keep: 0,
                            },
                        ],
                    }),
                }),
            ),
        ).toEqual([
            { level: 'info', text: 'shield 0.31.1 is already up to date' },
            {
                level: 'success',
                text: "Moved shield's older memory logs into .memory/records/ (1 record written)",
            },
            { level: 'info', text: '.memory/decisions.md was deleted' },
            { level: 'info', text: NEXT },
        ]);
    });

    test('memory moved without a record count leaves the count out', () => {
        expect(
            reportUpdateResult(
                result({
                    action: 'up-to-date',
                    memory: memory({ action: 'moved', logs: [] }),
                }),
            )[1],
        ).toEqual({
            level: 'success',
            text: "Moved shield's older memory logs into .memory/records/",
        });
    });
});
