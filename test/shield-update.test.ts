import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ForgeError } from '../src/errors';
import {
    updateShield,
    type ShieldUpdatePlan,
    type UpdateShieldOptions,
} from '../src/tools/shield';
import { SHIELD_MIN_NODE } from '../src/tools/shield/package';
import { cleanupProjects, tempDir } from './helpers/project';
import { deepSnapshot } from './helpers/shield';
import {
    BUNDLED,
    fakeMemory,
    fakeUpdater,
    installed,
    removingDryRun,
    upToDateUpdate,
    type FakeRunner,
} from './helpers/shield-update';

afterEach(() => {
    cleanupProjects();
    vi.restoreAllMocks();
});

const posixOnly = test.skipIf(process.platform === 'win32');

const FORBIDDEN = [
    '--force',
    '--roles',
    '--tools',
    '--add-roles',
    '--uninstall',
];

const options = (
    cwd: string,
    shield: FakeRunner,
    extra: Partial<UpdateShieldOptions> = {},
): UpdateShieldOptions => ({
    cwd,
    run: shield.run,
    runMemory: fakeMemory().run,
    memoryScript: () => '/forge/shield/.agents/scripts/shield-memory.mjs',
    version: () => BUNDLED,
    nodeVersion: '26.13.1',
    ...extra,
});

const dryArgs = (cwd: string): string[] => [
    '--project',
    cwd,
    '--update',
    '--dry-run',
];

const realArgs = (cwd: string): string[] => ['--project', cwd, '--update'];

/** Runs `updateShield` and returns the ForgeError it throws. */
const refusal = async (promise: Promise<unknown>): Promise<string> => {
    const error = await promise.then(
        () => undefined,
        (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ForgeError);

    return (error as Error).message;
};

describe('not installed (AC4)', () => {
    test('stops with no process and nothing changed', async () => {
        const cwd = tempDir();
        const shield = fakeUpdater();
        const memory = fakeMemory();

        expect(
            await refusal(
                updateShield(options(cwd, shield, { runMemory: memory.run })),
            ),
        ).toBe(
            "shield isn't set up here, so there's nothing to update. To set it up, run: forge add shield",
        );
        expect(shield.calls).toEqual([]);
        expect(memory.calls).toEqual([]);
        expect(deepSnapshot(cwd)).toEqual({});
    });
});

describe('arguments (AC6)', () => {
    test('runs the update dry run, then the real update, and nothing else', async () => {
        const cwd = installed();
        const shield = fakeUpdater();

        const result = await updateShield(options(cwd, shield));

        expect(shield.calls).toEqual([
            { args: dryArgs(cwd), cwd },
            { args: realArgs(cwd), cwd },
        ]);

        for (const { args } of shield.calls) {
            for (const flag of FORBIDDEN) {
                expect(args).not.toContain(flag);
            }
        }

        expect(result).toEqual({
            action: 'updated',
            from: '0.28.0',
            to: BUNDLED,
            tools: ['claude'],
            roles: ['architect', 'developer', 'reviewer', 'tester'],
            count: 6,
            kept: ['.agents/handoffs.md'],
            warnings: [],
        });
    });

    test('prints nothing', async () => {
        const stdout = vi.spyOn(process.stdout, 'write');
        const stderr = vi.spyOn(process.stderr, 'write');

        await updateShield(
            options(installed({ memory: true }), fakeUpdater(), {
                confirmMigration: () => true,
            }),
        );

        expect(stdout).not.toHaveBeenCalled();
        expect(stderr).not.toHaveBeenCalled();
    });
});

describe('a newer shield in the project (AC7)', () => {
    test.each(['0.32.0', '99.0.0', '0.31.2', '1.0.0-beta.1'])(
        'refuses %s with no process and nothing changed',
        async (recorded) => {
            const cwd = installed({ first: `# shield ${recorded}` });
            const shield = fakeUpdater();
            const memory = fakeMemory();
            const before = deepSnapshot(cwd);

            expect(
                await refusal(
                    updateShield(
                        options(cwd, shield, { runMemory: memory.run }),
                    ),
                ),
            ).toBe(
                `This project has shield ${recorded}, newer than the shield ${BUNDLED} this Forge includes, so nothing was changed. Update Forge, then rerun: npx @jakezneal/forge@latest update shield`,
            );
            expect(shield.calls).toEqual([]);
            expect(memory.calls).toEqual([]);
            expect(deepSnapshot(cwd)).toEqual(before);
        },
    );

    test.each(['0.31.1', '0.31.1-beta.1', '0.31.0', '0.9.9'])(
        'continues with %s',
        async (recorded) => {
            const shield = fakeUpdater();

            await updateShield(
                options(installed({ first: `# shield ${recorded}` }), shield),
            );

            expect(shield.calls).toHaveLength(2);
        },
    );
});

describe('an unknown recorded version (AC8)', () => {
    test.each([
        ['no first line', false as const],
        ['an empty version', '# shield '],
        ['text', '# shield latest'],
    ])('%s continues, with no from version', async (_name, first) => {
        const shield = fakeUpdater();
        const confirm = vi.fn((plan: ShieldUpdatePlan) => {
            expect(plan.from).toBeUndefined();

            return true;
        });

        const result = await updateShield(
            options(installed({ first }), shield, { confirm }),
        );

        expect(confirm).toHaveBeenCalledOnce();
        expect(result.action).toBe('updated');
        expect(result).not.toHaveProperty('from');
    });
});

describe('already up to date (AC9)', () => {
    test('starts only the dry run', async () => {
        const cwd = installed({ first: '# shield 0.31.1' });
        const shield = fakeUpdater({
            dryRun: { code: 0, stdout: upToDateUpdate, stderr: '' },
        });
        const confirm = vi.fn(() => true);

        const result = await updateShield(options(cwd, shield, { confirm }));

        expect(shield.calls).toEqual([{ args: dryArgs(cwd), cwd }]);
        expect(confirm).not.toHaveBeenCalled();
        expect(result).toEqual({
            action: 'up-to-date',
            from: '0.31.1',
            to: BUNDLED,
            tools: ['claude'],
            roles: ['architect', 'developer', 'reviewer', 'tester'],
            count: 0,
            kept: [],
            warnings: [],
        });
    });
});

describe('the plan and the confirm (AC10, AC11)', () => {
    test('passes the plan to confirm before the real run', async () => {
        const cwd = installed();
        const shield = fakeUpdater({
            dryRun: {
                code: 0,
                stdout: removingDryRun,
                stderr: 'warning: AGENTS.md has a shield start marker but no end marker, so it was left alone.\n',
            },
        });
        const confirm = vi.fn(() => {
            expect(shield.calls).toHaveLength(1);

            return true;
        });

        await updateShield(options(cwd, shield, { confirm }));

        expect(confirm).toHaveBeenCalledWith({
            kind: 'update',
            cwd,
            from: '0.28.0',
            to: BUNDLED,
            tools: ['claude'],
            roles: ['architect', 'developer', 'reviewer', 'tester'],
            changes: [
                { label: 'updated', path: '.agents/README.md' },
                { label: 'restored', path: '.agents/dispatcher.md' },
                { label: 'added', path: '.agents/scripts/shield-memory.mjs' },
                { label: 'updated', path: 'AGENTS.md' },
                { label: 'removed', path: '.agents/retired.md' },
                { label: 'written', path: '.agents/shield.manifest' },
            ],
            kept: ['.agents/handoffs.md'],
            notes: [],
            warnings: [
                'AGENTS.md has a shield start marker but no end marker, so it was left alone.',
            ],
            count: 7,
            destructive: true,
        } satisfies ShieldUpdatePlan);
        expect(shield.calls).toHaveLength(2);
    });

    test('a plan that removes nothing is not destructive', async () => {
        const confirm = vi.fn((plan: ShieldUpdatePlan) => {
            expect(plan.destructive).toBe(false);

            return true;
        });

        await updateShield(options(installed(), fakeUpdater(), { confirm }));

        expect(confirm).toHaveBeenCalledOnce();
    });

    test('declining starts only the dry run and no memory process', async () => {
        const cwd = installed({ memory: true });
        const shield = fakeUpdater();
        const memory = fakeMemory();
        const confirmMigration = vi.fn(() => true);
        const before = deepSnapshot(cwd);

        const result = await updateShield(
            options(cwd, shield, {
                confirm: () => false,
                confirmMigration,
                runMemory: memory.run,
            }),
        );

        expect(result).toEqual({
            action: 'declined',
            from: '0.28.0',
            to: BUNDLED,
            tools: ['claude'],
            roles: ['architect', 'developer', 'reviewer', 'tester'],
            count: 6,
            kept: ['.agents/handoffs.md'],
            warnings: [],
        });
        expect(shield.calls).toHaveLength(1);
        expect(memory.calls).toEqual([]);
        expect(confirmMigration).not.toHaveBeenCalled();
        expect(deepSnapshot(cwd)).toEqual(before);
    });
});

describe('folders shield would write through (AC13a)', () => {
    posixOnly.each(['.memory', '.skills', '.claude'])(
        'a symlinked %s stops before the dry run',
        async (name) => {
            const cwd = installed({ folders: [] });
            const outside = tempDir();

            symlinkSync(outside, join(cwd, name));

            const shield = fakeUpdater();
            const before = deepSnapshot(cwd);

            expect(await refusal(updateShield(options(cwd, shield)))).toBe(
                `Forge won't update shield through a symlink, and nothing was changed: ${name} is a symlink, and shield would write into whatever it points to. Make it a real folder, then rerun forge update shield.`,
            );
            expect(shield.calls).toEqual([]);
            expect(deepSnapshot(cwd)).toEqual(before);
            expect(deepSnapshot(outside)).toEqual({});
        },
    );

    test('a file where a recorded tool folder goes stops before the dry run', async () => {
        const cwd = installed({ tools: 'claude codex', folders: ['.claude'] });

        writeFileSync(join(cwd, '.codex'), 'not a folder\n');

        const shield = fakeUpdater();

        expect(await refusal(updateShield(options(cwd, shield)))).toBe(
            "Forge can't update shield, and nothing was changed: .codex should be a folder, but it isn't, and shield writes files inside it. Move it aside, then rerun forge update shield.",
        );
        expect(shield.calls).toEqual([]);
    });

    posixOnly(
        'the folder of a tool that is not recorded is not checked',
        async () => {
            const cwd = installed({ tools: 'claude' });

            symlinkSync(tempDir(), join(cwd, '.cursor'));

            const shield = fakeUpdater();

            await updateShield(options(cwd, shield));

            expect(shield.calls).toHaveLength(2);
        },
    );

    posixOnly(
        'with no tools recorded, every tool folder is checked',
        async () => {
            const cwd = installed({ tools: false, folders: [] });

            symlinkSync(tempDir(), join(cwd, '.cursor'));

            const shield = fakeUpdater();

            expect(await refusal(updateShield(options(cwd, shield)))).toContain(
                '.cursor is a symlink',
            );
            expect(shield.calls).toEqual([]);
        },
    );
});

describe('a manifest Forge refuses (AC13b)', () => {
    posixOnly('a symlinked manifest stops with no process', async () => {
        const cwd = tempDir();
        const outside = tempDir();

        mkdirSync(join(cwd, '.agents'));
        writeFileSync(join(outside, 'manifest'), '# shield 0.28.0\n');
        symlinkSync(
            join(outside, 'manifest'),
            join(cwd, '.agents/shield.manifest'),
        );

        const shield = fakeUpdater();

        expect(await refusal(updateShield(options(cwd, shield)))).toContain(
            '.agents/shield.manifest is a symlink',
        );
        expect(shield.calls).toEqual([]);
    });
});

describe('the planned paths (AC13c, AC13d)', () => {
    const planWith = (lines: string[]) => ({
        code: 0,
        stdout: [
            'Dry run: nothing will be changed.',
            'Updating shield 0.28.0 to 0.31.1 in /tmp/demo for: claude (roles: architect)',
            ...lines,
            '',
            `Dry run complete: ${lines.length} change(s) would be made.`,
            '',
        ].join('\n'),
        stderr: '',
    });

    posixOnly(
        'a symlinked folder on a planned path stops before the confirm',
        async () => {
            const cwd = installed();
            const outside = tempDir();

            symlinkSync(outside, join(cwd, '.claude/agents'));

            const shield = fakeUpdater({
                dryRun: planWith([
                    '  updated   .claude/agents/shield-developer.md',
                ]),
            });
            const confirm = vi.fn(() => true);
            const before = deepSnapshot(cwd);

            expect(
                await refusal(updateShield(options(cwd, shield, { confirm }))),
            ).toBe(
                "Forge won't update shield through a symlink, and nothing was changed: .claude/agents is a symlink, and shield would write into whatever it points to. Make it a real folder, then rerun forge update shield.",
            );
            expect(confirm).not.toHaveBeenCalled();
            expect(shield.calls).toHaveLength(1);
            expect(deepSnapshot(cwd)).toEqual(before);
        },
    );

    test('a file on the way to a planned path stops before the confirm', async () => {
        const cwd = installed();

        writeFileSync(join(cwd, '.claude/agents'), 'not a folder\n');

        const shield = fakeUpdater({
            dryRun: planWith(['  added     .claude/agents/shield-designer.md']),
        });
        const confirm = vi.fn(() => true);

        expect(
            await refusal(updateShield(options(cwd, shield, { confirm }))),
        ).toBe(
            "Forge can't update shield, and nothing was changed: .claude/agents should be a folder, but it isn't, and shield writes files inside it. Move it aside, then rerun forge update shield.",
        );
        expect(confirm).not.toHaveBeenCalled();
        expect(shield.calls).toHaveLength(1);
    });

    posixOnly.each([
        [
            'an updated file',
            '  updated   .agents/README.md',
            '.agents/README.md',
        ],
        [
            'a removed file',
            '  removed   .agents/retired.md (no longer part of shield for these tools and roles)',
            '.agents/retired.md',
        ],
        [
            'a kept file',
            '  kept      .agents/handoffs.md (you edited it; new version in .agents/handoffs.md.shield-new)',
            '.agents/handoffs.md',
        ],
        [
            "a kept file's copy",
            '  kept      .agents/handoffs.md (you edited it; new version in .agents/handoffs.md.shield-new)',
            '.agents/handoffs.md.shield-new',
        ],
    ])(
        'a symlink at %s stops before the confirm, dangling or not',
        async (_name, line, link) => {
            for (const target of ['/nonexistent/forge-test', tempDir()]) {
                const cwd = installed();

                symlinkSync(target, join(cwd, link));

                const shield = fakeUpdater({ dryRun: planWith([line]) });
                const confirm = vi.fn(() => true);

                expect(
                    await refusal(
                        updateShield(options(cwd, shield, { confirm })),
                    ),
                ).toBe(
                    `Forge won't update shield through a symlink, and nothing was changed: ${link} is a symlink, and shield would write through it. Make it a regular file, then rerun forge update shield.`,
                );
                expect(confirm).not.toHaveBeenCalled();
                expect(shield.calls).toHaveLength(1);
            }
        },
    );

    posixOnly('names every symlinked planned file', async () => {
        const cwd = installed();

        symlinkSync('/nonexistent/a', join(cwd, '.agents/README.md'));
        symlinkSync('/nonexistent/b', join(cwd, 'AGENTS.md'));

        const shield = fakeUpdater({
            dryRun: planWith([
                '  updated   .agents/README.md',
                '  updated   AGENTS.md',
            ]),
        });

        expect(await refusal(updateShield(options(cwd, shield)))).toBe(
            "Forge won't update shield through a symlink, and nothing was changed: .agents/README.md and AGENTS.md are symlinks, and shield would write through them. Make them regular files, then rerun forge update shield.",
        );
    });
});

describe('shield fails (AC14)', () => {
    test("a failed dry run reports shield's message, with nothing changed", async () => {
        const shield = fakeUpdater({
            dryRun: {
                code: 1,
                stdout: '',
                stderr: 'error: the roles recorded in .agents/shield.manifest are not valid.\n',
            },
        });

        expect(await refusal(updateShield(options(installed(), shield)))).toBe(
            'shield stopped, and nothing was changed:\nerror: the roles recorded in .agents/shield.manifest are not valid.',
        );
        expect(shield.calls).toHaveLength(1);
    });

    test('a failed dry run with no message gives its exit code', async () => {
        const shield = fakeUpdater({
            dryRun: { code: 3, stdout: '', stderr: '' },
        });

        expect(await refusal(updateShield(options(installed(), shield)))).toBe(
            'shield stopped, and nothing was changed:\nit exited with code 3',
        );
    });

    posixOnly(
        'a failed dry run naming a path behind a symlinked folder names the link',
        async () => {
            const cwd = installed();

            symlinkSync(tempDir(), join(cwd, '.claude/skills'));

            const shield = fakeUpdater({
                dryRun: {
                    code: 1,
                    stdout: '',
                    stderr: 'These files already exist and were not installed by shield:\n  .claude/skills/shield/SKILL.md\nerror: nothing was changed.\n',
                },
            });

            expect(await refusal(updateShield(options(cwd, shield)))).toBe(
                "Forge won't update shield through a symlink, and nothing was changed: .claude/skills is a symlink, and shield would write into whatever it points to. Make it a real folder, then rerun forge update shield.",
            );
        },
    );

    test('unreadable dry-run output stops with nothing changed', async () => {
        const shield = fakeUpdater({
            dryRun: { code: 0, stdout: 'Something new.\n', stderr: '' },
        });

        expect(await refusal(updateShield(options(installed(), shield)))).toBe(
            "Forge couldn't read shield's update plan, so nothing was changed. Update Forge, or run shield yourself: npx @jakezneal/shield --here --update",
        );
        expect(shield.calls).toHaveLength(1);
    });

    test('a failed real run says it may have changed files, and starts no memory process', async () => {
        const memory = fakeMemory();
        const shield = fakeUpdater({
            update: { code: 1, stdout: '', stderr: 'error: disk full\n' },
        });

        expect(
            await refusal(
                updateShield(
                    options(installed({ memory: true }), shield, {
                        runMemory: memory.run,
                        confirmMigration: () => true,
                    }),
                ),
            ),
        ).toBe(
            'shield failed: error: disk full. It may have changed some files; check git status.',
        );
        expect(memory.calls).toEqual([]);
    });

    test('a failed real run with no message gives its exit code', async () => {
        const shield = fakeUpdater({
            update: { code: 2, stdout: '', stderr: '' },
        });

        expect(await refusal(updateShield(options(installed(), shield)))).toBe(
            'shield failed: it exited with code 2. It may have changed some files; check git status.',
        );
    });
});

describe('warnings', () => {
    test("the real run's warnings are in the result", async () => {
        const shield = fakeUpdater({
            update: {
                code: 0,
                stdout: 'Updated shield to 0.31.1.\n',
                stderr: "warning: CLAUDE.md \u001b[31mcan't be read.\n",
            },
        });

        const result = await updateShield(options(installed(), shield));

        expect(result.warnings).toEqual(["CLAUDE.md can't be read."]);
    });
});

describe('Node version (AC16)', () => {
    test('stops before any process on an older Node', async () => {
        const shield = fakeUpdater();

        expect(
            await refusal(
                updateShield(
                    options(installed(), shield, { nodeVersion: '22.13.0' }),
                ),
            ),
        ).toBe(
            `shield needs Node.js ${SHIELD_MIN_NODE} or later; this is Node 22.13.0.`,
        );
        expect(shield.calls).toEqual([]);
    });

    test('comes after the not-installed and newer-version checks', async () => {
        const old = { nodeVersion: '22.13.0' };

        expect(
            await refusal(updateShield(options(tempDir(), fakeUpdater(), old))),
        ).toContain("shield isn't set up here");
        expect(
            await refusal(
                updateShield(
                    options(
                        installed({ first: '# shield 99.0.0' }),
                        fakeUpdater(),
                        old,
                    ),
                ),
            ),
        ).toContain('This project has shield 99.0.0');
    });
});
