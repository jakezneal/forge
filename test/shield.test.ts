import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ForgeError } from '../src/errors';
import { toolNames, tools } from '../src/tools';
import {
    addShield,
    isShieldInstalled,
    type AddShieldOptions,
    type ShieldPlan,
} from '../src/tools/shield';
import { SHIELD_MIN_NODE } from '../src/tools/shield/package';
import { describePlan, reportResult } from '../src/tools/shield/report';
import { shieldTool } from '../src/tools/shield/tool';
import { cleanupProjects, createProject, snapshot } from './helpers/project';
import {
    clashStderr,
    existingAgentsDryRun,
    fakeGroups,
    fakeShield,
    freshDryRun,
    missingRolesStderr,
    upToDateDryRun,
    type FakeShield,
    type RunnerResult,
} from './helpers/shield';

afterEach(() => {
    cleanupProjects();
    vi.restoreAllMocks();
});

const VERSION = '0.27.0';
const NEXT =
    'Next: commit the new files, start a new session in your agent tool, then run /shield-init ($shield-init in Codex).';
const ALREADY =
    'shield is already set up (.agents/shield.manifest exists). To update it, run: npx @jakezneal/shield --here --update';
const FORBIDDEN = ['--force', '--update', '--uninstall', '--add-roles'];
const FORCE_ADVICE =
    'Forge never passes --force to shield. To let shield back up and replace them, run: npx @jakezneal/shield --here --force';
const MARKER_WARNING =
    'AGENTS.md has a shield start marker but no end marker, so it was left alone. Fix the markers and rerun.';

const posixOnly = test.skipIf(process.platform === 'win32');

/** A project with only the given folders and files (no package.json). */
const project = ({
    folders = [],
    files = {},
}: { folders?: string[]; files?: Record<string, string> } = {}): string => {
    const cwd = createProject({ manifest: false, lockfile: false });

    for (const folder of folders) {
        mkdirSync(join(cwd, folder), { recursive: true });
    }

    for (const [name, contents] of Object.entries(files)) {
        writeFileSync(join(cwd, name), contents);
    }

    return cwd;
};

const installed = (): string => {
    const cwd = project({ folders: ['.claude', '.agents'] });

    writeFileSync(join(cwd, '.agents/shield.manifest'), '# shield 0.26.0\n');

    return cwd;
};

const dryArgs = (cwd: string, roles: string, toolList: string): string[] => [
    '--project',
    cwd,
    '--roles',
    roles,
    '--tools',
    toolList,
    '--dry-run',
];

const realArgs = (cwd: string, roles: string, toolList: string): string[] =>
    dryArgs(cwd, roles, toolList).slice(0, -1);

const options = (
    cwd: string,
    shield: FakeShield,
    extra: Partial<AddShieldOptions> = {},
): AddShieldOptions => ({
    cwd,
    run: shield.run,
    catalogue: async () => fakeGroups,
    version: () => VERSION,
    nodeVersion: '26.13.1',
    ...extra,
});

const noForbiddenFlags = (shield: FakeShield): void => {
    for (const { args } of shield.calls) {
        for (const flag of FORBIDDEN) {
            expect(args).not.toContain(flag);
        }
    }
};

describe('without asking (AC1, AC2, AC11, AC14)', () => {
    test('runs a dry run, then the same run for real, with engineering and the detected tools', async () => {
        const cwd = project({ folders: ['.claude'] });
        const shield = fakeShield();
        const catalogue = vi.fn(async () => fakeGroups);

        const result = await addShield(options(cwd, shield, { catalogue }));

        expect(shield.calls).toEqual([
            { args: dryArgs(cwd, 'engineering', 'claude'), cwd },
            { args: realArgs(cwd, 'engineering', 'claude'), cwd },
        ]);
        expect(catalogue).not.toHaveBeenCalled();
        expect(result).toEqual({
            action: 'installed',
            version: VERSION,
            groups: ['engineering'],
            tools: ['claude'],
            count: 33,
            warnings: [],
        });
        noForbiddenFlags(shield);
    });

    test('uses all three tools in an empty folder', async () => {
        const cwd = project();
        const shield = fakeShield();

        await addShield(options(cwd, shield));

        expect(shield.calls.map(({ args }) => args)).toEqual([
            dryArgs(cwd, 'engineering', 'claude,codex,cursor'),
            realArgs(cwd, 'engineering', 'claude,codex,cursor'),
        ]);
    });

    test('lists the detected tools in tool order', async () => {
        const cwd = project({
            folders: ['.cursor', '.codex'],
            files: { 'CLAUDE.md': '' },
        });
        const shield = fakeShield();

        await addShield(options(cwd, shield));

        expect(shield.calls[0]?.args).toEqual(
            dryArgs(cwd, 'engineering', 'claude,codex,cursor'),
        );
    });

    test('prints nothing', async () => {
        const stdout = vi.spyOn(process.stdout, 'write');
        const stderr = vi.spyOn(process.stderr, 'write');

        await addShield(options(project(), fakeShield()));

        expect(stdout).not.toHaveBeenCalled();
        expect(stderr).not.toHaveBeenCalled();
    });

    test('reports the version, the change count and the next step', async () => {
        const result = await addShield(
            options(project({ folders: ['.claude'] }), fakeShield()),
        );

        expect(reportResult(result)).toEqual([
            { level: 'success', text: `Set up shield ${VERSION} (33 changes)` },
            { level: 'info', text: NEXT },
        ]);
    });
});

describe('asking (AC3)', () => {
    test('asks for groups from the catalogue, then tools with the detected ones', async () => {
        const cwd = project({ folders: ['.codex'] });
        const shield = fakeShield();
        const order: string[] = [];
        const chooseGroups = vi.fn(async () => {
            order.push('groups');

            return ['engineering'];
        });
        const chooseTools = vi.fn(async () => {
            order.push('tools');

            return ['codex'];
        });

        await addShield(options(cwd, shield, { chooseGroups, chooseTools }));

        expect(order).toEqual(['groups', 'tools']);
        expect(chooseGroups).toHaveBeenCalledWith(fakeGroups);
        expect(chooseTools).toHaveBeenCalledWith(['codex']);
        expect(shield.calls[0]?.args).toEqual(
            dryArgs(cwd, 'engineering', 'codex'),
        );
    });

    test('offers all three tools ticked when none is found', async () => {
        const chooseTools = vi.fn(async () => ['claude']);

        await addShield(options(project(), fakeShield(), { chooseTools }));

        expect(chooseTools).toHaveBeenCalledWith(['claude', 'codex', 'cursor']);
    });

    test('passes the answers in catalogue and tool order, whatever order they were ticked in', async () => {
        const cwd = project();
        const shield = fakeShield();

        const result = await addShield(
            options(cwd, shield, {
                chooseGroups: async () => ['career', 'engineering', 'design'],
                chooseTools: async () => ['cursor', 'claude'],
            }),
        );

        expect(shield.calls[0]?.args).toEqual(
            dryArgs(cwd, 'engineering,design,career', 'claude,cursor'),
        );
        expect(result).toMatchObject({
            groups: ['engineering', 'design', 'career'],
            tools: ['claude', 'cursor'],
        });
    });

    test('drops answers that are not in the catalogue or the tool list', async () => {
        const cwd = project();
        const shield = fakeShield();

        await addShield(
            options(cwd, shield, {
                chooseGroups: async () => ['design', 'nope', 'a,b'],
                chooseTools: async () => ['codex', 'vim', '--force'],
            }),
        );

        expect(shield.calls[0]?.args).toEqual(dryArgs(cwd, 'design', 'codex'));
        noForbiddenFlags(shield);
    });

    test('stops before shield runs when no group is chosen', async () => {
        const cwd = project();
        const shield = fakeShield();
        const before = snapshot(cwd);

        await expect(
            addShield(options(cwd, shield, { chooseGroups: async () => [] })),
        ).rejects.toThrow(
            new ForgeError('Choose at least one shield role group.'),
        );
        expect(shield.calls).toEqual([]);
        expect(snapshot(cwd)).toEqual(before);
    });

    test('stops before shield runs when no tool is chosen', async () => {
        const shield = fakeShield();

        await expect(
            addShield(
                options(project(), shield, {
                    chooseTools: async () => ['vim'],
                }),
            ),
        ).rejects.toThrow(new ForgeError('Choose at least one agent tool.'));
        expect(shield.calls).toEqual([]);
    });

    test('a prompt error stops before shield runs', async () => {
        const shield = fakeShield();
        const error = new Error('cancelled');

        error.name = 'PROMPT_CANCELLED';

        await expect(
            addShield(
                options(project(), shield, {
                    chooseGroups: async () => {
                        throw error;
                    },
                }),
            ),
        ).rejects.toBe(error);
        expect(shield.calls).toEqual([]);
    });
});

describe('plan and confirm (AC4)', () => {
    test('confirms the plan from the dry run before the real run', async () => {
        const cwd = project({ folders: ['.claude'] });
        const shield = fakeShield();
        const plans: ShieldPlan[] = [];

        await addShield(
            options(cwd, shield, {
                confirm: (plan) => {
                    plans.push(plan);
                    expect(shield.calls).toHaveLength(1);

                    return true;
                },
            }),
        );

        expect(shield.calls).toHaveLength(2);
        expect(plans).toHaveLength(1);
        expect(plans[0]).toMatchObject({
            kind: 'install',
            version: VERSION,
            groups: [{ id: 'engineering', name: 'Engineering' }],
            tools: ['claude'],
            count: 33,
            destructive: false,
        });
    });

    test('describes a fresh install', async () => {
        let lines: string[] = [];

        await addShield(
            options(project({ folders: ['.claude'] }), fakeShield(), {
                confirm: (plan) => {
                    lines = describePlan(plan);

                    return false;
                },
            }),
        );

        expect(lines).toEqual([
            `Install shield ${VERSION} for Claude Code with the Engineering roles`,
            'Add 30 files under .agents, .claude, .memory, .skills',
            'Create AGENTS.md',
            'Create CLAUDE.md',
            'Create .gitignore',
            "Note: this isn't a git repository; shield's branch and review steps work best with git",
        ]);
    });

    test('names every tool and group, and an AGENTS.md shield adds to', async () => {
        let lines: string[] = [];

        await addShield(
            options(
                project(),
                fakeShield({
                    dryRun: {
                        code: 0,
                        stdout: existingAgentsDryRun,
                        stderr: '',
                    },
                }),
                {
                    chooseGroups: async () => ['design', 'engineering'],
                    chooseTools: async () => ['claude', 'codex', 'cursor'],
                    confirm: (plan) => {
                        lines = describePlan(plan);

                        return false;
                    },
                },
            ),
        );

        expect(lines).toEqual([
            `Install shield ${VERSION} for Claude Code, Codex, Cursor with the Engineering, Design roles`,
            'Add 2 files under .memory, .agents',
            "Add shield's section to AGENTS.md",
            'Create CLAUDE.md',
            'Create .gitignore',
            "Note: this isn't a git repository; shield's branch and review steps work best with git",
        ]);
    });

    test('leaves out the files line when nothing goes in a folder, and passes other labels through', async () => {
        const stdout = [
            '  replaced  AGENTS.md',
            '  linked    CLAUDE.md',
            'Dry run complete: 2 change(s) would be made.',
        ].join('\n');
        let lines: string[] = [];

        await addShield(
            options(
                project({ folders: ['.claude'] }),
                fakeShield({ dryRun: { code: 0, stdout, stderr: '' } }),
                {
                    confirm: (plan) => {
                        lines = describePlan(plan);

                        return false;
                    },
                },
            ),
        );

        expect(lines).toEqual([
            `Install shield ${VERSION} for Claude Code with the Engineering roles`,
            'replaced AGENTS.md',
            'linked CLAUDE.md',
        ]);
    });

    test('uses the singular for one file and one change', async () => {
        const stdout = [
            '  added     .agents/README.md',
            'Dry run complete: 1 change(s) would be made.',
        ].join('\n');
        let lines: string[] = [];

        const result = await addShield(
            options(
                project({ folders: ['.claude'] }),
                fakeShield({ dryRun: { code: 0, stdout, stderr: '' } }),
                {
                    confirm: (plan) => {
                        lines = describePlan(plan);

                        return true;
                    },
                },
            ),
        );

        expect(lines).toEqual([
            `Install shield ${VERSION} for Claude Code with the Engineering roles`,
            'Add 1 file under .agents',
        ]);
        expect(reportResult(result)).toEqual([
            { level: 'success', text: `Set up shield ${VERSION} (1 change)` },
            { level: 'info', text: NEXT },
        ]);
    });

    test('declining runs only the dry run and changes nothing', async () => {
        const cwd = project({ folders: ['.claude'] });
        const shield = fakeShield();
        const before = snapshot(cwd);

        const result = await addShield(
            options(cwd, shield, { confirm: async () => false }),
        );

        expect(shield.calls).toEqual([
            { args: dryArgs(cwd, 'engineering', 'claude'), cwd },
        ]);
        expect(result).toEqual({
            action: 'declined',
            groups: ['engineering'],
            tools: ['claude'],
            count: 33,
            warnings: [],
        });
        expect(reportResult(result)).toEqual([
            { level: 'info', text: 'Left shield unchanged' },
        ]);
        expect(snapshot(cwd)).toEqual(before);
    });
});

describe('already set up (AC5)', () => {
    test('starts no process, asks nothing and changes nothing', async () => {
        const cwd = installed();
        const shield = fakeShield();
        const catalogue = vi.fn(async () => fakeGroups);
        const chooseGroups = vi.fn(async () => ['engineering']);
        const chooseTools = vi.fn(async () => ['claude']);
        const confirm = vi.fn(() => true);
        const version = vi.fn(() => VERSION);
        const before = snapshot(cwd);

        const result = await addShield(
            options(cwd, shield, {
                catalogue,
                chooseGroups,
                chooseTools,
                confirm,
                version,
            }),
        );

        expect(result).toEqual({
            action: 'already',
            groups: [],
            tools: [],
            count: 0,
            warnings: [],
        });
        expect(shield.calls).toEqual([]);
        expect(catalogue).not.toHaveBeenCalled();
        expect(chooseGroups).not.toHaveBeenCalled();
        expect(chooseTools).not.toHaveBeenCalled();
        expect(confirm).not.toHaveBeenCalled();
        expect(version).not.toHaveBeenCalled();
        expect(reportResult(result)).toEqual([
            { level: 'info', text: ALREADY },
        ]);
        expect(snapshot(cwd)).toEqual(before);
    });

    test('is checked before the Node version', async () => {
        const shield = fakeShield();

        await expect(
            addShield(options(installed(), shield, { nodeVersion: '18.0.0' })),
        ).resolves.toMatchObject({ action: 'already' });
    });

    test('isShieldInstalled is exported for the picker', () => {
        expect(isShieldInstalled(installed())).toBe(true);
        expect(isShieldInstalled(project())).toBe(false);
    });
});

describe('shield refuses at plan time (AC6)', () => {
    test("an unmanaged file in the way stops with shield's message", async () => {
        const cwd = project({
            folders: ['.agents'],
            files: { '.agents/README.md': 'mine\n' },
        });
        const shield = fakeShield({
            dryRun: {
                code: 1,
                stdout: 'Dry run: nothing will be changed.\n',
                stderr: clashStderr,
            },
        });
        const before = snapshot(cwd);
        const confirm = vi.fn(() => true);

        const error = await addShield(options(cwd, shield, { confirm })).catch(
            (caught: unknown) => caught,
        );

        expect(error).toBeInstanceOf(ForgeError);
        expect((error as Error).message).toBe(
            `shield stopped, and nothing was changed:\n${clashStderr.trim()}\n${FORCE_ADVICE}`,
        );
        expect((error as Error).message).toContain('.agents/README.md');
        expect(shield.calls).toHaveLength(1);
        expect(confirm).not.toHaveBeenCalled();
        expect(snapshot(cwd)).toEqual(before);
    });

    test("missing roles stop with shield's message", async () => {
        const shield = fakeShield({
            dryRun: { code: 1, stdout: '', stderr: missingRolesStderr },
        });

        await expect(
            addShield(
                options(project(), shield, {
                    chooseGroups: async () => ['design'],
                }),
            ),
        ).rejects.toThrow('Missing roles: designer needs architect');
        expect(shield.calls).toHaveLength(1);
    });

    test("cleans shield's stderr", async () => {
        const shield = fakeShield({
            dryRun: {
                code: 2,
                stdout: '',
                stderr: '\u001b[31merror:\u001b[0m bad\u0007\n',
            },
        });

        await expect(addShield(options(project(), shield))).rejects.toThrow(
            new ForgeError(
                'shield stopped, and nothing was changed:\nerror: bad',
            ),
        );
    });
});

describe('unreadable plan (AC7)', () => {
    const unreadable =
        "Forge couldn't read shield's plan, so nothing was changed. Update Forge, or run shield yourself: npx @jakezneal/shield --here";

    test('stops when the last line is not a summary', async () => {
        const shield = fakeShield({
            dryRun: { code: 0, stdout: 'Something new\n', stderr: '' },
        });
        const confirm = vi.fn(() => true);

        await expect(
            addShield(options(project(), shield, { confirm })),
        ).rejects.toThrow(new ForgeError(unreadable));
        expect(shield.calls).toHaveLength(1);
        expect(confirm).not.toHaveBeenCalled();
    });

    test('Already up to date. reports AC5 and does not run shield again', async () => {
        const shield = fakeShield({
            dryRun: { code: 0, stdout: upToDateDryRun, stderr: '' },
        });
        const confirm = vi.fn(() => true);

        const result = await addShield(options(project(), shield, { confirm }));

        expect(shield.calls).toHaveLength(1);
        expect(confirm).not.toHaveBeenCalled();
        expect(result.action).toBe('already');
        expect(reportResult(result)).toEqual([
            { level: 'info', text: ALREADY },
        ]);
    });
});

describe('the real run fails (AC8)', () => {
    test('says files may have changed', async () => {
        const shield = fakeShield({
            install: {
                code: 1,
                stdout: '',
                stderr: 'error: could not write .agents/roles.md\n',
            },
        });

        await expect(addShield(options(project(), shield))).rejects.toThrow(
            new ForgeError(
                'shield failed: error: could not write .agents/roles.md. It may have changed some files; check git status.',
            ),
        );
        expect(shield.calls).toHaveLength(2);
    });

    test('adds no second full stop when stderr ends with one', async () => {
        const shield = fakeShield({
            install: { code: 1, stdout: '', stderr: clashStderr },
        });

        await expect(addShield(options(project(), shield))).rejects.toThrow(
            new ForgeError(
                `shield failed: ${clashStderr.trim()} It may have changed some files; check git status.\n${FORCE_ADVICE}`,
            ),
        );
    });

    test('a runner that rejects passes its error through', async () => {
        const error = new ForgeError('boom');

        await expect(
            addShield(
                options(project(), {
                    calls: [],
                    run: async () => {
                        throw error;
                    },
                }),
            ),
        ).rejects.toBe(error);
    });
});

describe('shield exits with no message (R6)', () => {
    test('a dry run that fails with nothing on stderr gives the exit code', async () => {
        const shield = fakeShield({
            dryRun: { code: 2, stdout: '', stderr: '' },
        });

        await expect(addShield(options(project(), shield))).rejects.toThrow(
            new ForgeError(
                'shield stopped, and nothing was changed:\nit exited with code 2',
            ),
        );
        expect(shield.calls).toHaveLength(1);
    });

    test('a real run that fails with nothing on stderr gives the exit code', async () => {
        const shield = fakeShield({
            install: { code: 2, stdout: '', stderr: '' },
        });

        await expect(addShield(options(project(), shield))).rejects.toThrow(
            new ForgeError(
                'shield failed: it exited with code 2. It may have changed some files; check git status.',
            ),
        );
        expect(shield.calls).toHaveLength(2);
    });
});

describe("shield's advice to use --force (R5)", () => {
    test('is followed by how to run shield with --force yourself', async () => {
        const shield = fakeShield({
            dryRun: { code: 1, stdout: '', stderr: clashStderr },
        });

        const error = await addShield(options(project(), shield)).catch(
            (caught: unknown) => caught,
        );

        expect((error as Error).message.split('\n').at(-1)).toBe(FORCE_ADVICE);
    });

    test('is not added when shield does not mention --force', async () => {
        const shield = fakeShield({
            dryRun: { code: 1, stdout: '', stderr: missingRolesStderr },
        });

        const error = await addShield(options(project(), shield)).catch(
            (caught: unknown) => caught,
        );

        expect((error as Error).message).toBe(
            `shield stopped, and nothing was changed:\n${missingRolesStderr.trim()}`,
        );
    });
});

describe("shield's warnings (R3)", () => {
    const warningStderr = `warning: ${MARKER_WARNING}\n`;

    test('a dry run that warns shows each warning as a note in the plan', async () => {
        const shield = fakeShield({
            dryRun: {
                code: 0,
                stdout: existingAgentsDryRun,
                stderr: `\u001b[33m${warningStderr}\u001b[0m`,
            },
        });
        let plan: ShieldPlan | undefined;

        await addShield(
            options(project(), shield, {
                confirm: (planned) => {
                    plan = planned;

                    return false;
                },
            }),
        );

        expect(plan?.warnings).toEqual([MARKER_WARNING]);
        expect(plan && describePlan(plan).slice(-2)).toEqual([
            "Note: this isn't a git repository; shield's branch and review steps work best with git",
            `Note: ${MARKER_WARNING}`,
        ]);
    });

    test('a real run that warns reports each warning after success', async () => {
        const shield = fakeShield({
            install: {
                code: 0,
                stdout: 'Installed.\n',
                stderr: `${warningStderr}something else\nwarning: couldn't read CLAUDE.md (EACCES), so it was left alone\n`,
            },
        });

        const result = await addShield(options(project(), shield));

        expect(result.warnings).toEqual([
            MARKER_WARNING,
            "couldn't read CLAUDE.md (EACCES), so it was left alone",
        ]);
        expect(reportResult(result)).toEqual([
            { level: 'success', text: `Set up shield ${VERSION} (33 changes)` },
            { level: 'warn', text: MARKER_WARNING },
            {
                level: 'warn',
                text: "couldn't read CLAUDE.md (EACCES), so it was left alone",
            },
            { level: 'info', text: NEXT },
        ]);
    });

    test('a run with no warnings has none', async () => {
        const shield = fakeShield({
            dryRun: {
                code: 0,
                stdout: existingAgentsDryRun,
                stderr: 'not a warning\n',
            },
        });
        let plan: ShieldPlan | undefined;

        const result = await addShield(
            options(project(), shield, {
                confirm: (planned) => {
                    plan = planned;

                    return true;
                },
            }),
        );

        expect(plan?.warnings).toEqual([]);
        expect(result.warnings).toEqual([]);
    });
});

describe('symlinked folders (R1)', () => {
    const withLink = (link: string, folders: string[] = []): string => {
        const cwd = project({ folders: ['elsewhere', ...folders] });

        symlinkSync('elsewhere', join(cwd, link));

        return cwd;
    };

    posixOnly(
        'a symlinked .claude stops before the dry run, with nothing changed',
        async () => {
            const cwd = withLink('.claude');
            const shield = fakeShield();
            const confirm = vi.fn(() => true);
            const before = snapshot(cwd);

            await expect(
                addShield(options(cwd, shield, { confirm })),
            ).rejects.toThrow(
                new ForgeError(
                    "Forge won't set up shield through a symlink, and nothing was changed: .claude is a symlink, and shield would write into whatever it points to. Make it a real folder, then rerun forge add shield.",
                ),
            );
            expect(shield.calls).toEqual([]);
            expect(confirm).not.toHaveBeenCalled();
            expect(snapshot(cwd)).toEqual(before);
        },
    );

    posixOnly(
        'a symlinked .agents, .memory or .skills stops before any question',
        async () => {
            for (const link of ['.agents', '.memory', '.skills']) {
                const cwd = withLink(link, ['.claude']);
                const shield = fakeShield();
                const chooseGroups = vi.fn(async () => ['engineering']);
                const catalogue = vi.fn(async () => fakeGroups);

                await expect(
                    addShield(
                        options(cwd, shield, { chooseGroups, catalogue }),
                    ),
                ).rejects.toThrow(`: ${link} is a symlink,`);
                expect(shield.calls).toEqual([]);
                expect(chooseGroups).not.toHaveBeenCalled();
                expect(catalogue).not.toHaveBeenCalled();
            }
        },
    );

    posixOnly('names every symlinked folder', async () => {
        const shared = project({ folders: ['elsewhere'] });
        const tools = project({ folders: ['elsewhere'] });

        for (const link of ['.agents', '.memory', '.skills']) {
            symlinkSync('elsewhere', join(shared, link));
        }

        for (const link of ['.codex', '.cursor']) {
            symlinkSync('elsewhere', join(tools, link));
        }

        await expect(addShield(options(shared, fakeShield()))).rejects.toThrow(
            new ForgeError(
                "Forge won't set up shield through a symlink, and nothing was changed: .agents, .memory and .skills are symlinks, and shield would write into whatever they point to. Make them real folders, then rerun forge add shield.",
            ),
        );
        await expect(addShield(options(tools, fakeShield()))).rejects.toThrow(
            new ForgeError(
                "Forge won't set up shield through a symlink, and nothing was changed: .codex and .cursor are symlinks, and shield would write into whatever they point to. Make them real folders, then rerun forge add shield.",
            ),
        );
    });

    posixOnly(
        'names symlinked shared and tool folders together when the tools are known (R8)',
        async () => {
            const cwd = project({ folders: ['elsewhere'] });
            const shield = fakeShield();
            const chooseGroups = vi.fn(async () => ['engineering']);
            const catalogue = vi.fn(async () => fakeGroups);

            for (const link of ['.memory', '.claude']) {
                symlinkSync('elsewhere', join(cwd, link));
            }

            await expect(
                addShield(options(cwd, shield, { chooseGroups, catalogue })),
            ).rejects.toThrow(
                new ForgeError(
                    "Forge won't set up shield through a symlink, and nothing was changed: .memory and .claude are symlinks, and shield would write into whatever they point to. Make them real folders, then rerun forge add shield.",
                ),
            );
            expect(chooseGroups).not.toHaveBeenCalled();
            expect(catalogue).not.toHaveBeenCalled();
            expect(shield.calls).toEqual([]);
        },
    );

    posixOnly(
        'when asked for the tools, names the shared folders first (R8)',
        async () => {
            const cwd = project({ folders: ['elsewhere'] });
            const chooseTools = vi.fn(async () => ['claude']);

            for (const link of ['.memory', '.claude']) {
                symlinkSync('elsewhere', join(cwd, link));
            }

            await expect(
                addShield(options(cwd, fakeShield(), { chooseTools })),
            ).rejects.toThrow(': .memory is a symlink,');
            expect(chooseTools).not.toHaveBeenCalled();
        },
    );

    posixOnly('a dangling symlink stops too', async () => {
        const cwd = project({ folders: ['.claude'] });
        const shield = fakeShield();

        symlinkSync('missing', join(cwd, '.skills'));

        await expect(addShield(options(cwd, shield))).rejects.toThrow(
            ': .skills is a symlink,',
        );
        expect(shield.calls).toEqual([]);
    });

    posixOnly(
        "a symlinked folder of a tool that isn't chosen is left alone",
        async () => {
            const cwd = withLink('.cursor', ['.claude']);
            const shield = fakeShield();

            await addShield(
                options(cwd, shield, {
                    chooseTools: async () => ['claude'],
                    confirm: () => true,
                }),
            );

            expect(shield.calls).toHaveLength(2);
        },
    );

    posixOnly(
        'a chosen tool whose folder is a symlink stops after the questions',
        async () => {
            const cwd = withLink('.cursor', ['.claude']);
            const shield = fakeShield();
            const chooseTools = vi.fn(async () => ['claude', 'cursor']);

            await expect(
                addShield(options(cwd, shield, { chooseTools })),
            ).rejects.toThrow(': .cursor is a symlink,');
            expect(chooseTools).toHaveBeenCalled();
            expect(shield.calls).toEqual([]);
        },
    );

    posixOnly('an installed shield is reported before the check', async () => {
        const cwd = installed();

        symlinkSync('missing', join(cwd, '.memory'));

        await expect(
            addShield(options(cwd, fakeShield())),
        ).resolves.toMatchObject({ action: 'already' });
    });
});

describe('symlinked folders on the paths shield plans to write (R7)', () => {
    /** freshDryRun with Codex's copies of the skills added. */
    const codexDryRun = freshDryRun.replace(
        '  added     .agents/templates/queue.md\n',
        '  added     .agents/skills/shield/SKILL.md\n  added     .agents/skills/shield-init/SKILL.md\n  added     .agents/templates/queue.md\n',
    );

    posixOnly(
        '.claude/skills pointing outside the project stops after the dry run, before the confirm',
        async () => {
            const cwd = project({ folders: ['.claude'] });
            const outside = project();

            symlinkSync(outside, join(cwd, '.claude/skills'));

            const shield = fakeShield();
            const confirm = vi.fn(() => true);
            const before = snapshot(cwd);
            const outsideBefore = snapshot(outside);

            await expect(
                addShield(options(cwd, shield, { confirm })),
            ).rejects.toThrow(
                new ForgeError(
                    "Forge won't set up shield through a symlink, and nothing was changed: .claude/skills is a symlink, and shield would write into whatever it points to. Make it a real folder, then rerun forge add shield.",
                ),
            );
            expect(shield.calls).toEqual([
                { args: dryArgs(cwd, 'engineering', 'claude'), cwd },
            ]);
            expect(confirm).not.toHaveBeenCalled();
            expect(snapshot(cwd)).toEqual(before);
            expect(snapshot(outside)).toEqual(outsideBefore);
        },
    );

    posixOnly(
        '.agents/skills pointing at .claude/skills stops before the confirm',
        async () => {
            const cwd = project({
                folders: ['.claude/skills', '.codex', '.agents'],
            });

            symlinkSync('../.claude/skills', join(cwd, '.agents/skills'));

            const shield = fakeShield({
                dryRun: { code: 0, stdout: codexDryRun, stderr: '' },
            });
            const confirm = vi.fn(() => true);

            await expect(
                addShield(options(cwd, shield, { confirm })),
            ).rejects.toThrow(
                new ForgeError(
                    "Forge won't set up shield through a symlink, and nothing was changed: .agents/skills is a symlink, and shield would write into whatever it points to. Make it a real folder, then rerun forge add shield.",
                ),
            );
            expect(shield.calls).toEqual([
                { args: dryArgs(cwd, 'engineering', 'claude,codex'), cwd },
            ]);
            expect(confirm).not.toHaveBeenCalled();
        },
    );

    posixOnly('without a confirm, stops before the real run', async () => {
        const cwd = project({ folders: ['.claude/skills'] });

        symlinkSync('missing', join(cwd, '.claude/agents'));

        const shield = fakeShield();

        await expect(addShield(options(cwd, shield))).rejects.toThrow(
            ': .claude/agents is a symlink,',
        );
        expect(shield.calls).toHaveLength(1);
    });

    posixOnly(
        'a symlinked folder no planned path goes through is left alone',
        async () => {
            const cwd = project({ folders: ['.claude', 'elsewhere'] });

            symlinkSync('../elsewhere', join(cwd, '.claude/commands'));

            const shield = fakeShield();
            const result = await addShield(options(cwd, shield));

            expect(result.action).toBe('installed');
            expect(shield.calls).toHaveLength(2);
        },
    );

    posixOnly('an up-to-date dry run is not checked', async () => {
        const cwd = project({ folders: ['.claude'] });

        symlinkSync('missing', join(cwd, '.claude/skills'));

        await expect(
            addShield(
                options(
                    cwd,
                    fakeShield({
                        dryRun: { code: 0, stdout: upToDateDryRun, stderr: '' },
                    }),
                ),
            ),
        ).resolves.toMatchObject({ action: 'already' });
    });
});

describe("a symlinked folder on a path shield's refusal names (R10)", () => {
    /** shield 0.28.0's stderr when a different shield/SKILL.md is in the way. */
    const skillClash = `These files already exist and were not installed by shield:
  .claude/skills/shield/SKILL.md
error: nothing was changed. Move them aside, or rerun with --force to back them up and replace them.
`;
    const refusal = (stderr: string): RunnerResult => ({
        code: 1,
        stdout: 'Dry run: nothing will be changed.\n',
        stderr,
    });

    posixOnly(
        "stops with the symlink refusal instead of shield's message and its --force advice",
        async () => {
            const cwd = project({ folders: ['.claude'] });
            const outside = project({ folders: ['shield'] });

            writeFileSync(join(outside, 'shield/SKILL.md'), 'different\n');
            symlinkSync(outside, join(cwd, '.claude/skills'));

            const shield = fakeShield({ dryRun: refusal(skillClash) });
            const confirm = vi.fn(() => true);
            const before = snapshot(cwd);
            const outsideBefore = snapshot(outside);

            const error = await addShield(
                options(cwd, shield, { confirm }),
            ).catch((caught: unknown) => caught);

            expect(error).toEqual(
                new ForgeError(
                    "Forge won't set up shield through a symlink, and nothing was changed: .claude/skills is a symlink, and shield would write into whatever it points to. Make it a real folder, then rerun forge add shield.",
                ),
            );
            expect((error as Error).message).not.toContain('--force');
            expect(shield.calls).toEqual([
                { args: dryArgs(cwd, 'engineering', 'claude'), cwd },
            ]);
            expect(confirm).not.toHaveBeenCalled();
            expect(snapshot(cwd)).toEqual(before);
            expect(snapshot(outside)).toEqual(outsideBefore);
        },
    );

    posixOnly(
        'names every symlinked folder on the paths in each list',
        async () => {
            const cwd = project({
                folders: ['.claude', '.agents', 'elsewhere'],
            });

            symlinkSync('../elsewhere', join(cwd, '.claude/skills'));
            symlinkSync('missing', join(cwd, '.agents/templates'));

            const stderr = `shield won't write through symlinks that point to nothing:
  .agents/templates/queue.md
These files already exist and were not installed by shield:
  .claude/skills/shield/SKILL.md
error: nothing was changed. Remove or repair these links, then rerun.
`;

            await expect(
                addShield(
                    options(cwd, fakeShield({ dryRun: refusal(stderr) })),
                ),
            ).rejects.toThrow(
                ': .agents/templates and .claude/skills are symlinks,',
            );
        },
    );

    posixOnly(
        "keeps shield's message when no listed path goes through a symlink",
        async () => {
            const cwd = project({ folders: ['.claude/skills', 'elsewhere'] });

            symlinkSync('../elsewhere', join(cwd, '.claude/commands'));

            await expect(
                addShield(
                    options(cwd, fakeShield({ dryRun: refusal(skillClash) })),
                ),
            ).rejects.toThrow(
                new ForgeError(
                    `shield stopped, and nothing was changed:\n${skillClash.trim()}\n${FORCE_ADVICE}`,
                ),
            );
        },
    );
});

describe('a file where shield needs a folder (T1)', () => {
    const notAFolder = (names: string, one: boolean): string =>
        `Forge can't set up shield, and nothing was changed: ${names} ${one ? "should be a folder, but it isn't" : "should be folders, but they aren't"}, and shield writes files inside ${one ? 'it' : 'them'}. Move ${one ? 'it' : 'them'} aside, then rerun forge add shield.`;

    const expectRefused = async (
        cwd: string,
        message: string,
        extra: Partial<AddShieldOptions> = {},
    ): Promise<FakeShield> => {
        const shield = fakeShield();
        const confirm = vi.fn(() => true);
        const before = snapshot(cwd);

        await expect(
            addShield(options(cwd, shield, { confirm, ...extra })),
        ).rejects.toThrow(new ForgeError(message));
        expect(confirm).not.toHaveBeenCalled();
        expect(snapshot(cwd)).toEqual(before);

        return shield;
    };

    test('.codex as a file in an otherwise empty project stops before the dry run', async () => {
        const cwd = project({ files: { '.codex': 'x\n' } });
        const shield = await expectRefused(cwd, notAFolder('.codex', true));

        expect(shield.calls).toEqual([]);
    });

    test('.claude as a file stops before the dry run', async () => {
        const cwd = project({ files: { '.claude': 'x\n' } });
        const shield = await expectRefused(cwd, notAFolder('.claude', true));

        expect(shield.calls).toEqual([]);
    });

    test('.memory as a file, with a .claude folder, stops before any question', async () => {
        const cwd = project({
            folders: ['.claude'],
            files: { '.memory': 'x\n' },
        });
        const chooseGroups = vi.fn(async () => ['engineering']);
        const chooseTools = vi.fn(async () => ['claude']);
        const shield = await expectRefused(cwd, notAFolder('.memory', true), {
            chooseGroups,
            chooseTools,
        });

        expect(chooseGroups).not.toHaveBeenCalled();
        expect(chooseTools).not.toHaveBeenCalled();
        expect(shield.calls).toEqual([]);
    });

    test('names every one', async () => {
        const cwd = project({
            folders: ['.claude'],
            files: { '.memory': '', '.skills': '' },
        });

        await expectRefused(cwd, notAFolder('.memory and .skills', false));
    });

    test("a file in place of a tool's folder that isn't chosen is left alone", async () => {
        const cwd = project({
            folders: ['.claude'],
            files: { '.cursor': 'x\n' },
        });
        const shield = fakeShield();

        await addShield(
            options(cwd, shield, {
                chooseTools: async () => ['claude'],
                confirm: () => true,
            }),
        );

        expect(shield.calls).toHaveLength(2);
    });

    test("a file in place of a chosen tool's folder stops after the questions", async () => {
        const cwd = project({
            folders: ['.claude'],
            files: { '.cursor': 'x\n' },
        });
        const chooseTools = vi.fn(async () => ['claude', 'cursor']);
        const shield = await expectRefused(cwd, notAFolder('.cursor', true), {
            chooseTools,
        });

        expect(chooseTools).toHaveBeenCalled();
        expect(shield.calls).toEqual([]);
    });

    test('a file deeper down on a planned path stops after the dry run, before the confirm', async () => {
        const cwd = project({
            folders: ['.claude'],
            files: { '.claude/skills': 'x\n' },
        });
        const shield = await expectRefused(
            cwd,
            notAFolder('.claude/skills', true),
        );

        expect(shield.calls).toEqual([
            { args: dryArgs(cwd, 'engineering', 'claude'), cwd },
        ]);
    });

    test('an installed shield is reported before the check', async () => {
        const cwd = installed();

        writeFileSync(join(cwd, '.memory'), '');

        await expect(
            addShield(options(cwd, fakeShield())),
        ).resolves.toMatchObject({ action: 'already' });
    });
});

describe('Node version (AC9)', () => {
    test('stops before any question or process on an older Node', async () => {
        const shield = fakeShield();
        const chooseGroups = vi.fn(async () => ['engineering']);
        const catalogue = vi.fn(async () => fakeGroups);

        await expect(
            addShield(
                options(project(), shield, {
                    nodeVersion: '22.13.0',
                    chooseGroups,
                    catalogue,
                }),
            ),
        ).rejects.toThrow(
            new ForgeError(
                `shield needs Node.js ${SHIELD_MIN_NODE} or later; this is Node 22.13.0.`,
            ),
        );
        expect(shield.calls).toEqual([]);
        expect(chooseGroups).not.toHaveBeenCalled();
        expect(catalogue).not.toHaveBeenCalled();
    });

    test('runs on exactly the minimum', async () => {
        const shield = fakeShield();

        await addShield(
            options(project(), shield, { nodeVersion: SHIELD_MIN_NODE }),
        );

        expect(shield.calls).toHaveLength(2);
    });
});

describe('arguments (AC10)', () => {
    test('never passes --force, --update, --uninstall or --add-roles', async () => {
        const shield = fakeShield();

        await addShield(
            options(project(), shield, {
                chooseGroups: async () => ['engineering', 'design', 'career'],
                chooseTools: async () => ['claude', 'codex', 'cursor'],
                confirm: () => true,
            }),
        );

        expect(shield.calls).toHaveLength(2);
        noForbiddenFlags(shield);
    });
});

describe('registry (AC13)', () => {
    test('shield runs last, after Primer', () => {
        expect(toolNames).toEqual([
            'prettier',
            'oxlint',
            'hola',
            'primer',
            'shield',
        ]);
        expect(tools.shield).toBe(shieldTool);
    });

    test('names and describes shield', () => {
        expect(shieldTool.name).toBe('shield');
        expect(shieldTool.label).toBe('shield');
        expect(shieldTool.description).toBe(
            'Agent team for Claude Code, Codex and Cursor with @jakezneal/shield',
        );
    });

    test('an installed shield is left alone, even with --force', async () => {
        const cwd = installed();
        const before = snapshot(cwd);

        await expect(shieldTool.run({ cwd, force: true })).resolves.toEqual([
            { level: 'info', text: ALREADY },
        ]);
        expect(snapshot(cwd)).toEqual(before);
    });
});
