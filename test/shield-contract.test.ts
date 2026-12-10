import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ForgeError } from '../src/errors';
import { addShield, type ShieldRunner } from '../src/tools/shield';
import { SHIELD_MIN_NODE } from '../src/tools/shield/package';
import { shieldArgs } from '../src/tools/shield/plan';
import {
    loadShieldCatalogue,
    parseDryRun,
    resolveShieldBin,
    runShield,
    shieldVersion,
    shieldWarnings,
} from '../src/tools/shield/run';
import { cleanupProjects, tempDir } from './helpers/project';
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
