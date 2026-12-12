import {
    mkdirSync,
    renameSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ForgeError } from '../src/errors';
import {
    updateShield,
    type ShieldMemoryPlan,
    type UpdateShieldOptions,
} from '../src/tools/shield';
import { cleanupProjects, tempDir } from './helpers/project';
import { deepSnapshot } from './helpers/shield';
import {
    addMemory,
    BUNDLED,
    fakeMemory,
    fakeUpdater,
    installed,
    MEMORY_HEADER,
    memoryPlan,
    upToDateUpdate,
    type FakeRunner,
} from './helpers/shield-update';

afterEach(() => {
    cleanupProjects();
    vi.restoreAllMocks();
});

const posixOnly = test.skipIf(process.platform === 'win32');

const NO_SCRIPT =
    "Forge couldn't find shield's memory script, so it didn't check the older memory logs. Reinstall or update Forge.";

const UNREADABLE =
    "Forge couldn't read shield's plan for the older memory logs, so it moved nothing. To see it yourself, run: node .agents/scripts/shield-memory.mjs migrate";

const notFolder = (path: string): string =>
    `Forge didn't move shield's older memory logs: ${path} isn't a real folder. Make it one, then rerun forge update shield.`;

const options = (
    cwd: string,
    memory: FakeRunner,
    extra: Partial<UpdateShieldOptions> = {},
): UpdateShieldOptions => ({
    cwd,
    run: fakeUpdater().run,
    runMemory: memory.run,
    memoryScript: () => '/forge/shield/.agents/scripts/shield-memory.mjs',
    version: () => BUNDLED,
    nodeVersion: '26.13.1',
    ...extra,
});

const KEPT =
    '\nKept 1 file you edited. Merge each <file>.shield-new into its file, then delete the copy: .agents/handoffs.md';

const upToDate = (): FakeRunner =>
    fakeUpdater({ dryRun: { code: 0, stdout: upToDateUpdate, stderr: '' } });

describe('when the memory step runs (AC20)', () => {
    test('runs after an update, with logs and the project script present', async () => {
        const memory = fakeMemory();

        const result = await updateShield(
            options(installed({ memory: true }), memory),
        );

        expect(memory.calls.map(({ args }) => args)).toEqual([['migrate']]);
        expect(result.memory?.action).toBe('pending');
    });

    test('runs when shield is already up to date', async () => {
        const memory = fakeMemory();

        const result = await updateShield(
            options(installed({ memory: true }), memory, {
                run: upToDate().run,
            }),
        );

        expect(result.action).toBe('up-to-date');
        expect(memory.calls.map(({ args }) => args)).toEqual([['migrate']]);
    });

    test('runs with only a pitfalls log', async () => {
        const cwd = installed({ memory: true });

        renameSync(
            join(cwd, '.memory/decisions.md'),
            join(cwd, '.memory/pitfalls.md'),
        );

        const memory = fakeMemory();

        await updateShield(options(cwd, memory));

        expect(memory.calls).toHaveLength(1);
    });

    test('does not run without the project memory script', async () => {
        const cwd = installed({ memory: true });

        rmSync(join(cwd, '.agents/scripts/shield-memory.mjs'));

        const memory = fakeMemory();
        const result = await updateShield(options(cwd, memory));

        expect(memory.calls).toEqual([]);
        expect(result).not.toHaveProperty('memory');
    });

    posixOnly(
        'does not run when the project memory script is a symlink',
        async () => {
            const cwd = installed({ memory: true });
            const script = join(cwd, '.agents/scripts/shield-memory.mjs');
            const outside = join(tempDir(), 'shield-memory.mjs');

            writeFileSync(outside, '// elsewhere\n');
            rmSync(script);
            symlinkSync(outside, script);

            const memory = fakeMemory();
            // Up to date, so the update itself doesn't refuse the link.
            const result = await updateShield(
                options(cwd, memory, { run: upToDate().run }),
            );

            expect(memory.calls).toEqual([]);
            expect(result).not.toHaveProperty('memory');
        },
    );

    test('does not run when the project memory script is a folder', async () => {
        const cwd = installed({ memory: true });
        const script = join(cwd, '.agents/scripts/shield-memory.mjs');

        rmSync(script);
        mkdirSync(script);

        const memory = fakeMemory();

        await updateShield(options(cwd, memory));

        expect(memory.calls).toEqual([]);
    });

    test('does not run without an older log', async () => {
        const cwd = installed({ memory: true });

        rmSync(join(cwd, '.memory/decisions.md'));

        const memory = fakeMemory();
        const result = await updateShield(options(cwd, memory));

        expect(memory.calls).toEqual([]);
        expect(result).not.toHaveProperty('memory');
    });

    posixOnly('runs when an older log is a symlink', async () => {
        const cwd = installed({ memory: true });

        rmSync(join(cwd, '.memory/decisions.md'));
        symlinkSync('/nonexistent/log', join(cwd, '.memory/decisions.md'));

        const memory = fakeMemory();

        await updateShield(options(cwd, memory));

        expect(memory.calls).toHaveLength(1);
    });
});

describe("Forge's bundled script (AC21)", () => {
    test('passes exactly migrate, then migrate --write, in the project', async () => {
        const cwd = installed({ memory: true });
        const memory = fakeMemory();

        await updateShield(
            options(cwd, memory, { confirmMigration: () => true }),
        );

        expect(memory.calls).toEqual([
            { args: ['migrate'], cwd },
            { args: ['migrate', '--write'], cwd },
        ]);
    });

    test('a missing bundled script is a warning, and the update still succeeds', async () => {
        const memory = fakeMemory();

        const result = await updateShield(
            options(installed({ memory: true }), memory, {
                memoryScript: () => undefined,
                confirmMigration: () => true,
            }),
        );

        expect(memory.calls).toEqual([]);
        expect(result.action).toBe('updated');
        expect(result.memory).toEqual({
            action: 'skipped',
            entries: 0,
            logs: [],
            reason: NO_SCRIPT,
        });
    });
});

describe('the memory folders (AC22)', () => {
    posixOnly.each([
        ['a symlink', 'symlink'],
        ['a file', 'file'],
    ])(
        '.memory/records as %s starts no memory process',
        async (_name, kind) => {
            const cwd = installed({ memory: true });
            const outside = tempDir();
            const records = join(cwd, '.memory/records');

            if (kind === 'symlink') {
                symlinkSync(outside, records);
            } else {
                writeFileSync(records, 'not a folder\n');
            }

            const memory = fakeMemory();
            const before = deepSnapshot(cwd);
            const result = await updateShield(
                options(cwd, memory, { confirmMigration: () => true }),
            );

            expect(memory.calls).toEqual([]);
            expect(result.action).toBe('updated');
            expect(result.memory).toEqual({
                action: 'skipped',
                entries: 0,
                logs: [],
                reason: notFolder('.memory/records'),
            });
            expect(deepSnapshot(cwd)).toEqual(before);
            expect(deepSnapshot(outside)).toEqual({});
        },
    );

    posixOnly(
        '.memory/records swapped for a symlink before the write starts no write',
        async () => {
            const cwd = installed({ memory: true });
            const outside = tempDir();
            const memory = fakeMemory();

            const result = await updateShield(
                options(cwd, memory, {
                    confirmMigration: () => {
                        symlinkSync(outside, join(cwd, '.memory/records'));

                        return true;
                    },
                }),
            );

            expect(memory.calls.map(({ args }) => args)).toEqual([['migrate']]);
            expect(result.memory).toEqual({
                action: 'skipped',
                entries: 0,
                logs: [],
                reason: notFolder('.memory/records'),
            });
        },
    );

    test('.memory swapped for a file before the write starts no write', async () => {
        const cwd = installed({ memory: true });
        const memory = fakeMemory();

        const result = await updateShield(
            options(cwd, memory, {
                confirmMigration: () => {
                    rmSync(join(cwd, '.memory'), { recursive: true });
                    writeFileSync(join(cwd, '.memory'), 'not a folder\n');

                    return true;
                },
            }),
        );

        expect(memory.calls).toHaveLength(1);
        expect(result.memory?.reason).toBe(notFolder('.memory'));
    });
});

describe('reading the memory plan (AC23)', () => {
    test.each([
        [
            'unreadable output',
            { code: 0, stdout: 'Something new.\n', stderr: '' },
        ],
        [
            'a failed dry run',
            { code: 1, stdout: `${MEMORY_HEADER}\n`, stderr: 'boom\n' },
        ],
    ])(
        '%s is a warning, and the update still succeeds',
        async (_name, dryRun) => {
            const memory = fakeMemory({ dryRun });
            const confirmMigration = vi.fn(() => true);

            const result = await updateShield(
                options(installed({ memory: true }), memory, {
                    confirmMigration,
                }),
            );

            expect(result.action).toBe('updated');
            expect(result.memory).toEqual({
                action: 'skipped',
                entries: 0,
                logs: [],
                reason: UNREADABLE,
            });
            expect(confirmMigration).not.toHaveBeenCalled();
            expect(memory.calls).toHaveLength(1);
        },
    );

    test('a memory script that cannot start is a warning', async () => {
        const result = await updateShield(
            options(installed({ memory: true }), fakeMemory(), {
                runMemory: async () => {
                    throw new ForgeError("Forge couldn't start shield: nope");
                },
            }),
        );

        expect(result.memory?.reason).toBe(UNREADABLE);
    });

    test.each([
        ['No older logs.', 'No older logs.\n'],
        [
            'only entries it cannot move',
            `${MEMORY_HEADER}\n.memory/decisions.md: 1 to keep\n  keep line 5, "### 31/02/2026: Bad": not a real date\n  afterwards: the log keeps what can't be moved\n`,
        ],
        [
            'only a skipped log',
            `${MEMORY_HEADER}\n.memory/decisions.md: skipped, it's a symbolic link; move its entries by hand\n`,
        ],
    ])('%s offers nothing and says nothing', async (_name, stdout) => {
        const memory = fakeMemory({ dryRun: { code: 0, stdout, stderr: '' } });
        const confirmMigration = vi.fn(() => true);

        const result = await updateShield(
            options(installed({ memory: true }), memory, { confirmMigration }),
        );

        expect(confirmMigration).not.toHaveBeenCalled();
        expect(memory.calls).toHaveLength(1);
        expect(result).not.toHaveProperty('memory');
    });
});

describe('asking (AC25, AC26, AC27)', () => {
    test('asks about memory after the update, with the plan', async () => {
        const order: string[] = [];
        const memory = fakeMemory();
        const confirmMigration = vi.fn((plan: ShieldMemoryPlan) => {
            order.push('memory');
            expect(plan).toEqual({
                kind: 'memory',
                logs: [
                    {
                        path: '.memory/decisions.md',
                        move: 2,
                        already: 0,
                        keep: 0,
                        deleted: true,
                    },
                ],
                undated: 0,
                today: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) as string,
                notes: [],
                entries: 2,
                destructive: true,
            } satisfies ShieldMemoryPlan);

            return false;
        });

        await updateShield(
            options(installed({ memory: true }), memory, {
                confirm: () => {
                    order.push('update');

                    return true;
                },
                confirmMigration,
            }),
        );

        expect(order).toEqual(['update', 'memory']);
    });

    test('declining starts no write and leaves .memory unchanged', async () => {
        const cwd = installed({ memory: true });
        const memory = fakeMemory();
        const before = deepSnapshot(join(cwd, '.memory'));

        const result = await updateShield(
            options(cwd, memory, { confirmMigration: () => false }),
        );

        expect(memory.calls.map(({ args }) => args)).toEqual([['migrate']]);
        expect(result.memory).toEqual({
            action: 'declined',
            entries: 2,
            logs: [{ path: '.memory/decisions.md', deleted: true, keep: 0 }],
        });
        expect(deepSnapshot(join(cwd, '.memory'))).toEqual(before);
    });

    test('without confirmMigration, never writes', async () => {
        const cwd = installed({ memory: true });
        const memory = fakeMemory({
            dryRun: {
                code: 0,
                stdout: `${MEMORY_HEADER}
.memory/decisions.md: 1 to move, 2 already in records, 1 to keep
  keep line 3: text outside any entry
  afterwards: the log keeps what can't be moved
.memory/pitfalls.md: 3 to move
  afterwards: the log is deleted
`,
                stderr: '',
            },
        });
        const before = deepSnapshot(join(cwd, '.memory'));

        const result = await updateShield(options(cwd, memory));

        expect(memory.calls.map(({ args }) => args)).toEqual([['migrate']]);
        expect(result.memory).toEqual({
            action: 'pending',
            entries: 6,
            logs: [
                { path: '.memory/decisions.md', deleted: false, keep: 1 },
                { path: '.memory/pitfalls.md', deleted: true, keep: 0 },
            ],
        });
        expect(deepSnapshot(join(cwd, '.memory'))).toEqual(before);
    });
});

describe('a log shield deletes with nothing to move', () => {
    // shield 0.31.1 deletes a log holding only its blank template when it
    // moves entries from the other log (seen on a real 0.28.0 install).
    const both = `${MEMORY_HEADER}
.memory/decisions.md: 2 to move
  move .memory/records/one.md, 2026-12-01: One
    summary: first
  afterwards: the log keeps what can't be moved
.memory/pitfalls.md: nothing to move
  afterwards: the log is deleted
`;

    test('counts as destructive, and is named in the plan and the result', async () => {
        const cwd = installed({ memory: true });

        writeFileSync(join(cwd, '.memory/pitfalls.md'), '# Pitfalls\n');

        const memory = fakeMemory({
            onWrite: (at) => {
                rmSync(join(at, '.memory/pitfalls.md'));
            },
            dryRun: { code: 0, stdout: both, stderr: '' },
            write: {
                code: 0,
                stdout: `Wrote 2 records.
.memory/decisions.md: 2 moved
  done: the log keeps what can't be moved
.memory/pitfalls.md: nothing moved
  done: the log is deleted
`,
                stderr: '',
            },
        });
        const confirmMigration = vi.fn((plan: ShieldMemoryPlan) => {
            expect(plan.destructive).toBe(true);
            expect(plan.entries).toBe(2);

            return true;
        });

        const result = await updateShield(
            options(cwd, memory, { confirmMigration }),
        );

        expect(confirmMigration).toHaveBeenCalledOnce();
        expect(result.memory).toEqual({
            action: 'moved',
            entries: 2,
            records: 2,
            logs: [
                { path: '.memory/decisions.md', deleted: false, keep: 0 },
                { path: '.memory/pitfalls.md', deleted: true, keep: 0 },
            ],
        });
    });

    test('is listed when the move is only pending', async () => {
        const memory = fakeMemory({
            dryRun: { code: 0, stdout: both, stderr: '' },
        });

        const result = await updateShield(
            options(installed({ memory: true }), memory),
        );

        expect(result.memory).toEqual({
            action: 'pending',
            entries: 2,
            logs: [
                { path: '.memory/decisions.md', deleted: false, keep: 0 },
                { path: '.memory/pitfalls.md', deleted: true, keep: 0 },
            ],
        });
    });
});

describe('moving the logs (AC28, AC29)', () => {
    test('reports the records written and each log with work', async () => {
        const memory = fakeMemory({
            write: {
                code: 0,
                stdout: `Wrote 2 records.
.memory/decisions.md: 2 moved
  done: the log is deleted
.memory/pitfalls.md: 1 kept
  kept lines 1-9: text outside any entry
  done: the log keeps what can't be moved
`,
                stderr: '',
            },
        });

        const result = await updateShield(
            options(installed({ memory: true }), memory, {
                confirmMigration: () => true,
            }),
        );

        expect(result.memory).toEqual({
            action: 'moved',
            entries: 2,
            records: 2,
            logs: [{ path: '.memory/decisions.md', deleted: true, keep: 0 }],
        });
    });

    test('a write that exits 1 throws with the update outcome', async () => {
        const memory = fakeMemory({
            write: {
                code: 1,
                stdout: `Wrote 1 records.
.memory/decisions.md: 1 moved, 1 failed
  moved .memory/records/one.md, 2026-12-01: One
    summary: first
  failed .memory/records/two.md: EACCES; the entry stays in its log
  done: the log keeps what can't be moved
`,
                stderr: '',
            },
        });

        const error = await updateShield(
            options(installed({ memory: true }), memory, {
                confirmMigration: () => true,
            }),
        ).catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(ForgeError);
        expect((error as Error).message).toBe(
            `Updated shield 0.28.0 to 0.31.1, but moving shield's older memory logs failed part-way:\nfailed .memory/records/two.md: EACCES; the entry stays in its log\nEntries that weren't moved stay in their logs. Check git status, then rerun forge update shield.${KEPT}`,
        );
    });

    test.each([
        [
            'up to date',
            { run: upToDate().run },
            'shield 0.31.1 is up to date',
            '',
        ],
        [
            'from an unknown version',
            {},
            'Updated shield from an unknown version to 0.31.1',
            KEPT,
        ],
    ])(
        'a failed write with only stderr, %s',
        async (name, extra, outcome, kept) => {
            const memory = fakeMemory({
                write: {
                    code: 1,
                    stdout: '',
                    stderr: ".memory/records isn't a folder shield can write to\n",
                },
            });
            const cwd =
                name === 'up to date'
                    ? installed({ first: '# shield 0.31.1' })
                    : installed({ first: false });

            addMemory(cwd);

            const error = await updateShield(
                options(cwd, memory, {
                    confirmMigration: () => true,
                    ...extra,
                }),
            ).catch((caught: unknown) => caught);

            expect((error as Error).message).toBe(
                `${outcome}, but moving shield's older memory logs failed part-way:\n.memory/records isn't a folder shield can write to\nEntries that weren't moved stay in their logs. Check git status, then rerun forge update shield.${kept}`,
            );
        },
    );

    test('a failed write with no output gives its exit code', async () => {
        const memory = fakeMemory({
            write: { code: 4, stdout: '', stderr: '' },
        });

        const error = await updateShield(
            options(installed({ memory: true }), memory, {
                confirmMigration: () => true,
            }),
        ).catch((caught: unknown) => caught);

        expect((error as Error).message).toContain(
            'failed part-way:\nit exited with code 4\n',
        );
    });

    test('a write that cannot start throws with the update outcome', async () => {
        let calls = 0;
        const runMemory = async () => {
            calls += 1;

            if (calls === 1) {
                return {
                    code: 0,
                    stdout: memoryPlan,
                    stderr: '',
                };
            }

            throw new ForgeError("Forge couldn't start shield: nope");
        };

        const error = await updateShield(
            options(installed({ memory: true }), fakeMemory(), {
                runMemory,
                confirmMigration: () => true,
            }),
        ).catch((caught: unknown) => caught);

        expect((error as Error).message).toBe(
            `Updated shield 0.28.0 to 0.31.1, but moving shield's older memory logs failed part-way:\nForge couldn't start shield: nope\nEntries that weren't moved stay in their logs. Check git status, then rerun forge update shield.${KEPT}`,
        );
    });

    test('at most 40 failure lines are shown', async () => {
        const failed = Array.from(
            { length: 60 },
            (_, index) =>
                `  failed .memory/records/e-${index}.md: EACCES; the entry stays in its log`,
        );
        const memory = fakeMemory({
            write: {
                code: 1,
                stdout: `Wrote 0 records.\n.memory/decisions.md: 60 failed\n${failed.join('\n')}\n`,
                stderr: '',
            },
        });

        const error = await updateShield(
            options(installed({ memory: true }), memory, {
                confirmMigration: () => true,
            }),
        ).catch((caught: unknown) => caught);
        const lines = (error as Error).message.split('\n');

        // The outcome, 40 failure lines, the advice and the kept files.
        expect(lines).toHaveLength(43);
        expect(lines[40]).toBe(
            'failed .memory/records/e-39.md: EACCES; the entry stays in its log',
        );
    });
});

describe('output cut short by shield (R1)', () => {
    const moveLine = (index: number): string =>
        `  move .memory/records/d-${index}.md, 2026-11-01: Decision ${index}\n    summary: s`;

    // A dry run cut inside the decisions log, before the pitfalls log.
    const cutDryRun = `${MEMORY_HEADER}
.memory/decisions.md: 150 to move
${[1, 2, 3].map(moveLine).join('\n')}
… 300 more lines
`;

    const CUT_SHORT =
        "Forge didn't move shield's older memory logs: shield's plan was cut short before .memory/pitfalls.md, so Forge can't show everything it would change. To see it yourself, run: node .agents/scripts/shield-memory.mjs migrate";

    test('a dry run cut before an existing log offers nothing and warns', async () => {
        const cwd = installed({ memory: true });

        writeFileSync(
            join(cwd, '.memory/pitfalls.md'),
            '# Pitfalls\n\n### 01/12/2026: P\n\n- **Symptom**: s\n',
        );

        const before = deepSnapshot(join(cwd, '.memory'));
        const memory = fakeMemory({
            dryRun: { code: 0, stdout: cutDryRun, stderr: '' },
        });
        const confirmMigration = vi.fn(() => true);

        const result = await updateShield(
            options(cwd, memory, { confirmMigration }),
        );

        expect(result.action).toBe('updated');
        expect(result.memory).toEqual({
            action: 'skipped',
            entries: 0,
            logs: [],
            reason: CUT_SHORT,
        });
        expect(confirmMigration).not.toHaveBeenCalled();
        expect(memory.calls.map(({ args }) => args)).toEqual([['migrate']]);
        expect(deepSnapshot(join(cwd, '.memory'))).toEqual(before);
    });

    posixOnly(
        'a symlinked log left out by a cut also stops the move',
        async () => {
            const cwd = installed({ memory: true });

            symlinkSync(
                join(tempDir(), 'missing.md'),
                join(cwd, '.memory/pitfalls.md'),
            );

            const memory = fakeMemory({
                dryRun: { code: 0, stdout: cutDryRun, stderr: '' },
            });
            const confirmMigration = vi.fn(() => true);

            const result = await updateShield(
                options(cwd, memory, { confirmMigration }),
            );

            expect(result.memory?.reason).toBe(CUT_SHORT);
            expect(confirmMigration).not.toHaveBeenCalled();
        },
    );

    test('a dry run cut short that shows every existing log still asks', async () => {
        const memory = fakeMemory({
            dryRun: { code: 0, stdout: cutDryRun, stderr: '' },
        });
        const confirmMigration = vi.fn((plan: ShieldMemoryPlan) => {
            expect(plan.logs).toEqual([
                {
                    path: '.memory/decisions.md',
                    move: 150,
                    already: 0,
                    keep: 0,
                    deleted: true,
                },
            ]);

            return false;
        });

        const result = await updateShield(
            options(installed({ memory: true }), memory, { confirmMigration }),
        );

        expect(confirmMigration).toHaveBeenCalledOnce();
        expect(result.memory?.action).toBe('declined');
    });

    test("after the write, each log's fate comes from the files, not the cut output", async () => {
        const cwd = installed({ memory: true });

        writeFileSync(join(cwd, '.memory/pitfalls.md'), '# Pitfalls\n');

        const memory = fakeMemory({
            dryRun: {
                code: 0,
                stdout: `${MEMORY_HEADER}
.memory/decisions.md: 2 to move
${[1, 2].map(moveLine).join('\n')}
  afterwards: the log is deleted
.memory/pitfalls.md: 1 to move
${moveLine(3)}
  afterwards: the log is deleted
`,
                stderr: '',
            },
            // Cut before any done: line.
            write: {
                code: 0,
                stdout: `Wrote 3 records.\n.memory/decisions.md: 2 moved\n… 9 more lines\n`,
                stderr: '',
            },
            onWrite: (at) => {
                rmSync(join(at, '.memory/decisions.md'));
                rmSync(join(at, '.memory/pitfalls.md'));
            },
        });

        const result = await updateShield(
            options(cwd, memory, { confirmMigration: () => true }),
        );

        expect(result.memory).toEqual({
            action: 'moved',
            entries: 3,
            records: 3,
            logs: [
                { path: '.memory/decisions.md', deleted: true, keep: 0 },
                { path: '.memory/pitfalls.md', deleted: true, keep: 0 },
            ],
        });
    });

    test('a log the write says it deleted but is still there is reported as kept', async () => {
        const memory = fakeMemory({
            onWrite: () => {
                // The log stays, whatever shield's output says.
            },
        });

        const result = await updateShield(
            options(installed({ memory: true }), memory, {
                confirmMigration: () => true,
            }),
        );

        expect(result.memory?.logs).toEqual([
            { path: '.memory/decisions.md', deleted: false, keep: 0 },
        ]);
    });
});
