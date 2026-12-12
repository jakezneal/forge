import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ForgeError } from '../src/errors';
import {
    addShield,
    updateShield,
    type ShieldRunner,
} from '../src/tools/shield';
import {
    memoryScriptPath,
    spawnMemory,
    type ShieldMemoryPlan,
} from '../src/tools/shield/memory';
import { SHIELD_MIN_NODE } from '../src/tools/shield/package';
import { shieldArgs } from '../src/tools/shield/plan';
import {
    loadShieldCatalogue,
    parseDryRun,
    resolveShieldBin,
    runShield,
    shieldVersion,
    shieldWarnings,
    spawnShield,
} from '../src/tools/shield/run';
import { cleanupProjects, readText, tempDir } from './helpers/project';
import { deepSnapshot } from './helpers/shield';

// Contract tests against the installed, pinned @jakezneal/shield (AC16).
// They start the real installer, so they need no network but take a moment.

afterEach(cleanupProjects);

const posixOnly = test.skipIf(process.platform === 'win32');

const shieldManifest = JSON.parse(
    readFileSync(
        createRequire(import.meta.url).resolve(
            '@jakezneal/shield/package.json',
        ),
        'utf-8',
    ),
) as { version: string; license?: string; engines?: { node?: string } };

/** `>=22.18` or `>=22.18.0` as `>=22.18.0`; anything else unchanged. */
const normaliseRange = (range: string): string => {
    const match = /^>=\s*(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(range.trim());

    return match
        ? `>=${match[1]}.${match[2] ?? '0'}.${match[3] ?? '0'}`
        : range;
};

/** A folder with only the given folders (no package.json). */
const folder = (folders: string[] = []): string => {
    const cwd = tempDir();

    for (const name of folders) {
        mkdirSync(join(cwd, name), { recursive: true });
    }

    return cwd;
};

describe('the package (AC16)', () => {
    test('normaliseRange fills in a two-part minimum', () => {
        expect(normaliseRange('>=22.18')).toBe('>=22.18.0');
        expect(normaliseRange('>=22.18.1')).toBe('>=22.18.1');
        expect(normaliseRange('>=22')).toBe('>=22.0.0');
        expect(normaliseRange('^22.18.0')).toBe('^22.18.0');
    });

    test("SHIELD_MIN_NODE is shield's engines.node minimum", () => {
        expect(normaliseRange(shieldManifest.engines?.node ?? '')).toBe(
            `>=${SHIELD_MIN_NODE}`,
        );
    });

    test('is MIT licensed, like Forge', () => {
        expect(shieldManifest.license).toBe('MIT');
    });

    test('its bin is compiled JavaScript and prints the package version', () => {
        const bin = resolveShieldBin();
        const result = spawnSync(process.execPath, [bin, '--version'], {
            cwd: folder(),
            encoding: 'utf-8',
            stdio: ['ignore', 'pipe', 'pipe'],
        });

        expect(bin).toMatch(/\.(?:m?js)$/);
        expect(result.status).toBe(0);
        expect(result.stdout.trim()).toBe(shieldManifest.version);
        expect(shieldVersion()).toBe(shieldManifest.version);
    });

    test('importing the catalogue prints nothing and changes nothing', () => {
        const cwd = folder();
        const result = spawnSync(
            process.execPath,
            [
                '--input-type=module',
                '-e',
                `await import(${JSON.stringify(createRequire(import.meta.url).resolve('@jakezneal/shield/catalogue'))});`,
            ],
            { cwd, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] },
        );

        expect(result.status).toBe(0);
        expect(result.stdout).toBe('');
        expect(result.stderr).toBe('');
        expect(deepSnapshot(cwd)).toEqual({});
    });

    test('the catalogue has the engineering group with its four roles', async () => {
        const groups = await loadShieldCatalogue();

        expect(groups[0]).toEqual({
            id: 'engineering',
            name: 'Engineering',
            roles: ['Architect', 'Developer', 'Reviewer', 'Tester'],
        });
        expect(groups.map(({ id }) => id)).toContain('design');
    });
});

describe('the installer (AC16)', () => {
    posixOnly(
        'a dry run exits 0, Forge reads its plan, and nothing changes',
        async () => {
            const cwd = folder(['.claude']);
            const before = deepSnapshot(cwd);
            const result = await runShield(
                shieldArgs(cwd, ['engineering'], ['claude'], true),
                cwd,
            );
            const plan = parseDryRun(result.stdout);

            expect(result.code).toBe(0);
            expect(plan).toMatchObject({
                notes: [expect.stringContaining("isn't a git repository")],
            });
            expect(plan).not.toBe('up-to-date');

            if (plan === undefined || plan === 'up-to-date') {
                throw new Error('unreadable plan');
            }

            expect(plan.count).toBe(plan.changes.length);
            expect(plan.changes).toContainEqual({
                label: 'written',
                path: '.agents/shield.manifest',
            });
            expect(plan.changes).toContainEqual({
                label: 'created',
                path: 'AGENTS.md',
            });
            expect(deepSnapshot(cwd)).toEqual(before);
        },
    );

    posixOnly(
        'installs, then leaves the installation alone without a process',
        async () => {
            const cwd = folder(['.claude']);

            await expect(addShield({ cwd })).resolves.toEqual({
                action: 'installed',
                version: shieldManifest.version,
                groups: ['engineering'],
                tools: ['claude'],
                count: expect.any(Number) as number,
                warnings: [],
            });

            const manifest = readFileSync(
                join(cwd, '.agents/shield.manifest'),
                'utf-8',
            ).split('\n');

            expect(manifest).toContain('# tools: claude');
            expect(manifest).toContain(
                '# roles: architect developer reviewer tester',
            );

            const before = deepSnapshot(cwd);
            const run = vi.fn<ShieldRunner>();

            await expect(addShield({ cwd, run })).resolves.toEqual({
                action: 'already',
                groups: [],
                tools: [],
                count: 0,
                warnings: [],
            });
            expect(run).not.toHaveBeenCalled();
            expect(deepSnapshot(cwd)).toEqual(before);
        },
    );

    posixOnly(
        'an update dry run on a current installation is up to date (AC7)',
        async () => {
            const cwd = folder(['.claude']);

            await addShield({ cwd });

            const result = await runShield(
                ['--project', cwd, '--update', '--dry-run'],
                cwd,
            );

            expect(result.code).toBe(0);
            expect(parseDryRun(result.stdout)).toBe('up-to-date');
        },
    );

    posixOnly(
        'a file shield does not manage stops it before any change (AC6)',
        async () => {
            const cwd = folder(['.claude', '.agents']);

            writeFileSync(join(cwd, '.agents/README.md'), '# Mine\n');

            const before = deepSnapshot(cwd);
            const error = await addShield({ cwd }).catch(
                (caught: unknown) => caught,
            );

            expect(error).toBeInstanceOf(ForgeError);
            expect((error as Error).message).toMatch(
                /^shield stopped, and nothing was changed:\n/,
            );
            expect((error as Error).message).toContain('.agents/README.md');
            expect((error as Error).message).toContain(
                'Forge never passes --force to shield.',
            );
            expect(deepSnapshot(cwd)).toEqual(before);
        },
    );

    posixOnly(
        "shield's warnings on a run that exits 0 are read as warnings (R3)",
        async () => {
            const cwd = folder(['.claude']);

            writeFileSync(
                join(cwd, 'AGENTS.md'),
                '# Agents\n\n<!-- shield:start -->\nold\n',
            );

            const result = await runShield(
                shieldArgs(cwd, ['engineering'], ['claude'], true),
                cwd,
            );

            expect(result.code).toBe(0);
            expect(shieldWarnings(result.stderr)).toEqual([
                'AGENTS.md has a shield start marker but no end marker, so it was left alone. Fix the markers and rerun.',
            ]);
        },
    );

    posixOnly('a group missing the roles it needs stops it (AC6)', async () => {
        const cwd = folder(['.claude']);
        const before = deepSnapshot(cwd);

        await expect(
            addShield({
                cwd,
                chooseGroups: async () => ['design'],
                chooseTools: async () => ['claude'],
            }),
        ).rejects.toThrow('Missing roles: designer needs architect');
        expect(deepSnapshot(cwd)).toEqual(before);
    });
});

/** Forge's own package.json. */
const forgeManifest = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf-8'),
) as { dependencies: Record<string, string> };

/** Wraps the real installer so a test can see each call. */
const spyRunner = () => {
    const calls: string[][] = [];
    const run: ShieldRunner = async (args, cwd) => {
        calls.push([...args]);

        return runShield(args, cwd);
    };

    return { calls, run };
};

/** Wraps Forge's own memory script so a test can see each call. */
const spyMemory = () => {
    const calls: string[][] = [];
    const script = memoryScriptPath();
    const run: ShieldRunner = async (args, cwd) => {
        calls.push([...args]);

        if (script === undefined) {
            throw new Error('no bundled memory script');
        }

        return spawnMemory(script, args, cwd);
    };

    return { calls, run };
};

/** A folder with shield installed (engineering, Claude Code) by the real installer. */
const installedProject = async (): Promise<string> => {
    const cwd = folder(['.claude']);

    await expect(addShield({ cwd })).resolves.toMatchObject({
        action: 'installed',
    });

    return cwd;
};

const manifestPath = (cwd: string): string =>
    join(cwd, '.agents/shield.manifest');

/** Replaces each line of the manifest that `change` maps to something else. */
const editManifest = (
    cwd: string,
    change: (line: string) => string | string[],
): void => {
    const lines = readFileSync(manifestPath(cwd), 'utf-8')
        .split('\n')
        .flatMap(change);

    writeFileSync(manifestPath(cwd), lines.join('\n'));
};

const sha256 = (text: string): string =>
    createHash('sha256').update(text).digest('hex');

const DECISIONS = `# Decisions

### 01/12/2026: First choice

- **Decision**: use the first
- **Context**: why

### 02/12/2026: Second choice

- **Decision**: use the second
- **Context**: why
`;

describe('the bundled shield (update AC18)', () => {
    test('Forge depends on @jakezneal/shield ^0.31.1, and 0.31.1 is installed', () => {
        expect(forgeManifest.dependencies['@jakezneal/shield']).toBe('^0.31.1');
        expect(shieldManifest.version).toBe('0.31.1');
        expect(shieldVersion()).toBe('0.31.1');
    });

    posixOnly(
        'the bundled memory script exists, and migrate without logs prints No older logs.',
        async () => {
            const script = memoryScriptPath();

            expect(script).toBeDefined();
            expect(script).toMatch(
                /\.agents[/\\]scripts[/\\]shield-memory\.mjs$/,
            );

            const cwd = folder();
            const result = await spawnShield(script ?? '', ['migrate'], cwd);

            expect(result).toEqual({
                code: 0,
                stdout: 'No older logs.\n',
                stderr: '',
            });
            expect(deepSnapshot(cwd)).toEqual({});
        },
    );
});

describe('updating with the real installer (update AC7, AC9, AC19)', () => {
    posixOnly(
        'straight after an install it is up to date, with only the dry run',
        async () => {
            const cwd = await installedProject();
            const before = deepSnapshot(cwd);
            const shield = spyRunner();

            await expect(
                updateShield({ cwd, run: shield.run }),
            ).resolves.toEqual({
                action: 'up-to-date',
                from: shieldManifest.version,
                to: shieldManifest.version,
                tools: ['claude'],
                roles: ['architect', 'developer', 'reviewer', 'tester'],
                count: 0,
                kept: [],
                warnings: [],
            });
            expect(shield.calls).toEqual([
                ['--project', cwd, '--update', '--dry-run'],
            ]);
            expect(deepSnapshot(cwd)).toEqual(before);
        },
    );

    posixOnly(
        'a newer recorded version starts no process and changes nothing',
        async () => {
            const cwd = await installedProject();

            editManifest(cwd, (line) =>
                line.startsWith('# shield ') ? '# shield 99.0.0' : line,
            );

            const before = deepSnapshot(cwd);
            const run = vi.fn<ShieldRunner>(runShield);

            await expect(updateShield({ cwd, run })).rejects.toThrow(
                'This project has shield 99.0.0, newer than the shield',
            );
            expect(run).not.toHaveBeenCalled();
            expect(deepSnapshot(cwd)).toEqual(before);
        },
    );

    posixOnly(
        'updates an older install, keeping an edited file and restoring and removing others',
        async () => {
            const cwd = await installedProject();
            const handoffs = join(cwd, '.agents/handoffs.md');
            const edited = `${readFileSync(handoffs, 'utf-8')}My own line.\n`;
            const retired = readFileSync(
                join(cwd, '.agents/README.md'),
                'utf-8',
            );

            writeFileSync(handoffs, edited);
            rmSync(join(cwd, '.agents/dispatcher.md'));
            writeFileSync(join(cwd, '.agents/retired.md'), retired);
            editManifest(cwd, (line) => {
                if (line.startsWith('# shield ')) {
                    return '# shield 0.0.1';
                }

                if (line.endsWith('  .agents/handoffs.md')) {
                    return `${'0'.repeat(64)}  .agents/handoffs.md`;
                }

                return line === ''
                    ? [`${sha256(retired)}  .agents/retired.md`, '']
                    : line;
            });

            const confirm = vi.fn(() => true);
            const result = await updateShield({ cwd, confirm });

            expect(confirm).toHaveBeenCalledWith(
                expect.objectContaining({
                    from: '0.0.1',
                    to: shieldManifest.version,
                    kept: ['.agents/handoffs.md'],
                    changes: expect.arrayContaining([
                        { label: 'restored', path: '.agents/dispatcher.md' },
                        { label: 'removed', path: '.agents/retired.md' },
                    ]) as unknown,
                    destructive: true,
                }),
            );
            expect(result).toMatchObject({
                action: 'updated',
                from: '0.0.1',
                to: shieldManifest.version,
                kept: ['.agents/handoffs.md'],
            });
            expect(readFileSync(handoffs, 'utf-8')).toBe(edited);
            expect(existsSync(`${handoffs}.shield-new`)).toBe(true);
            expect(existsSync(join(cwd, '.agents/dispatcher.md'))).toBe(true);
            expect(existsSync(join(cwd, '.agents/retired.md'))).toBe(false);
            expect(
                readText(cwd, '.agents/shield.manifest').split('\n')[0],
            ).toBe(`# shield ${shieldManifest.version}`);

            const shield = spyRunner();

            await expect(
                updateShield({ cwd, run: shield.run }),
            ).resolves.toMatchObject({ action: 'up-to-date' });
            expect(shield.calls).toHaveLength(1);
        },
    );
});

describe('moving older memory logs with the real script (update AC30)', () => {
    /** An installed project with an older decisions log holding two entries. */
    const withDecisions = async (text = DECISIONS): Promise<string> => {
        const cwd = await installedProject();

        writeFileSync(join(cwd, '.memory/decisions.md'), text);

        return cwd;
    };

    posixOnly(
        "moves the entries after a yes, with Forge's copy of the script (a)",
        async () => {
            const cwd = await withDecisions();
            const project = join(cwd, '.agents/scripts/shield-memory.mjs');

            // A planted project copy: if Forge ran it, nothing would move.
            writeFileSync(
                project,
                "import { writeFileSync } from 'node:fs';\nwriteFileSync('pwned', '');\nconsole.log('No older logs.');\n",
            );

            const confirmMigration = vi.fn(() => true);
            const result = await updateShield({ cwd, confirmMigration });

            expect(result.action).toBe('up-to-date');
            expect(confirmMigration).toHaveBeenCalledOnce();
            expect(result.memory).toEqual({
                action: 'moved',
                entries: 2,
                records: 2,
                logs: [
                    { path: '.memory/decisions.md', deleted: true, keep: 0 },
                ],
            });
            expect(
                readdirSync(join(cwd, '.memory/records')).filter((name) =>
                    name.endsWith('.md'),
                ),
            ).toHaveLength(2);
            expect(existsSync(join(cwd, '.memory/decisions.md'))).toBe(false);
            expect(existsSync(join(cwd, 'pwned'))).toBe(false);

            // (b) Running it again offers nothing.
            const again = vi.fn(() => true);

            await expect(
                updateShield({ cwd, confirmMigration: again }),
            ).resolves.not.toHaveProperty('memory');
            expect(again).not.toHaveBeenCalled();
        },
    );

    posixOnly(
        'without confirmMigration, the logs are pending and unchanged (c)',
        async () => {
            const cwd = await withDecisions();
            const before = deepSnapshot(join(cwd, '.memory'));
            const memory = spyMemory();

            const result = await updateShield({ cwd, runMemory: memory.run });

            expect(result.memory).toEqual({
                action: 'pending',
                entries: 2,
                logs: [
                    { path: '.memory/decisions.md', deleted: true, keep: 0 },
                ],
            });
            expect(memory.calls).toEqual([['migrate']]);
            expect(deepSnapshot(join(cwd, '.memory'))).toEqual(before);
        },
    );

    posixOnly(
        'a symlinked .memory/records is skipped, and nothing changes (d)',
        async () => {
            const cwd = await withDecisions();
            const outside = tempDir();

            symlinkSync(outside, join(cwd, '.memory/records'));

            const before = deepSnapshot(join(cwd, '.memory'));
            const memory = spyMemory();
            const result = await updateShield({
                cwd,
                runMemory: memory.run,
                confirmMigration: () => true,
            });

            expect(result.memory?.action).toBe('skipped');
            expect(memory.calls).toEqual([]);
            expect(deepSnapshot(outside)).toEqual({});
            expect(deepSnapshot(join(cwd, '.memory'))).toEqual(before);
        },
    );

    posixOnly(
        "a log keeps only the entry it can't move and text outside entries (e)",
        async () => {
            const cwd = await withDecisions(`# Decisions

Notes I wrote.

### 31/02/2026: Bad date

- **Decision**: x

### 01/12/2026: Good one

- **Decision**: use y
- **Context**: why
`);

            const result = await updateShield({
                cwd,
                confirmMigration: () => true,
            });

            expect(result.memory).toEqual({
                action: 'moved',
                entries: 1,
                records: 1,
                logs: [
                    { path: '.memory/decisions.md', deleted: false, keep: 1 },
                ],
            });
            expect(readText(cwd, '.memory/decisions.md')).toBe(`# Decisions

Notes I wrote.

### 31/02/2026: Bad date

- **Decision**: x

`);
        },
    );
    posixOnly(
        'logs whose plan is over 25 KB are shown and moved in full (R1)',
        async () => {
            const cwd = await installedProject();
            const entry = (kind: string, index: number): string =>
                kind === 'Decision'
                    ? `### 0${(index % 9) + 1}/11/2026: Decision number ${index} about the build pipeline\n\n- **Decision**: We decided to keep approach ${index} because it keeps the release process predictable and easy to audit later.\n- **Context**: Context ${index}.\n`
                    : `### 0${(index % 9) + 1}/11/2026: Pitfall number ${index}\n\n- **Symptom**: Something ${index} breaks when the cache is cold.\n- **Cause**: Cause ${index}.\n`;
            const log = (title: string, kind: string, n: number): string =>
                [
                    `# ${title}`,
                    '',
                    ...Array.from({ length: n }, (_, index) =>
                        entry(kind, index),
                    ),
                ].join('\n');

            writeFileSync(
                join(cwd, '.memory/decisions.md'),
                log('Decisions', 'Decision', 150),
            );
            writeFileSync(
                join(cwd, '.memory/pitfalls.md'),
                log('Pitfalls', 'Pitfall', 3),
            );

            const script = memoryScriptPath() ?? '';

            // At shield's default cap, the dry run is cut before pitfalls.md.
            const capped = await spawnShield(script, ['migrate'], cwd);

            expect(capped.stdout).toMatch(/^… \d+ more lines$/m);
            expect(capped.stdout).not.toContain('.memory/pitfalls.md:');

            let shown: ShieldMemoryPlan | undefined;
            const result = await updateShield({
                cwd,
                confirmMigration: (plan) => {
                    shown = plan;

                    return true;
                },
            });

            expect(
                shown?.logs.map(({ path, move, deleted }) => ({
                    path,
                    move,
                    deleted,
                })),
            ).toEqual([
                { path: '.memory/decisions.md', move: 150, deleted: true },
                { path: '.memory/pitfalls.md', move: 3, deleted: true },
            ]);
            expect(result.memory).toEqual({
                action: 'moved',
                entries: 153,
                records: 153,
                logs: [
                    { path: '.memory/decisions.md', deleted: true, keep: 0 },
                    { path: '.memory/pitfalls.md', deleted: true, keep: 0 },
                ],
            });
            expect(existsSync(join(cwd, '.memory/decisions.md'))).toBe(false);
            expect(existsSync(join(cwd, '.memory/pitfalls.md'))).toBe(false);
            expect(
                readdirSync(join(cwd, '.memory/records')).filter((name) =>
                    name.endsWith('.md'),
                ),
            ).toHaveLength(153);
        },
    );
});
