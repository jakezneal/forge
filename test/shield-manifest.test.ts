import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { ForgeError } from '../src/errors';
import { readShieldManifest } from '../src/tools/shield/manifest';
import { cleanupProjects, tempDir } from './helpers/project';
import { deepSnapshot } from './helpers/shield';

afterEach(cleanupProjects);

const posixOnly = test.skipIf(process.platform === 'win32');
const posixNotRoot = test.skipIf(
    process.platform === 'win32' || process.getuid?.() === 0,
);

/** A folder with `.agents/shield.manifest` holding `text`. */
const withManifest = (text: string): string => {
    const cwd = tempDir();

    mkdirSync(join(cwd, '.agents'));
    writeFileSync(join(cwd, '.agents/shield.manifest'), text);

    return cwd;
};

const header = (lines: string[]): string =>
    [
        ...lines,
        "# Checksums of the shield files installed here, used by shield's installer for --update and --uninstall. Do not edit.",
        `${'a'.repeat(64)}  .agents/README.md`,
        '',
    ].join('\n');

/** Runs `readShieldManifest` and returns the ForgeError it throws. */
const refusal = (cwd: string): string => {
    try {
        readShieldManifest(cwd);
    } catch (error) {
        expect(error).toBeInstanceOf(ForgeError);

        return (error as Error).message;
    }

    throw new Error('readShieldManifest did not throw');
};

describe('readShieldManifest', () => {
    test('reads the version, tools and roles', () => {
        const cwd = withManifest(
            header([
                '# shield 0.28.0',
                '# tools: cursor claude',
                '# roles: architect developer reviewer tester',
            ]),
        );

        expect(readShieldManifest(cwd)).toEqual({
            version: '0.28.0',
            tools: ['claude', 'cursor'],
            roles: ['architect', 'developer', 'reviewer', 'tester'],
        });
    });

    test('a pre-release version is read', () => {
        const cwd = withManifest(header(['# shield 0.32.0-beta.1']));

        expect(readShieldManifest(cwd)?.version).toBe('0.32.0-beta.1');
    });

    test('is undefined when there is no manifest', () => {
        expect(readShieldManifest(tempDir())).toBeUndefined();

        const cwd = tempDir();

        mkdirSync(join(cwd, '.agents'));
        expect(readShieldManifest(cwd)).toBeUndefined();
    });

    test('missing tools give all three, and unknown tools are dropped', () => {
        expect(
            readShieldManifest(withManifest(header(['# shield 0.28.0'])))
                ?.tools,
        ).toEqual(['claude', 'codex', 'cursor']);
        expect(
            readShieldManifest(
                withManifest(
                    header(['# shield 0.28.0', '# tools: codex \u001b[31mvim']),
                ),
            )?.tools,
        ).toEqual(['codex']);
        expect(
            readShieldManifest(
                withManifest(header(['# shield 0.28.0', '# tools: vim'])),
            )?.tools,
        ).toEqual(['claude', 'codex', 'cursor']);
    });

    test('bad role ids are dropped, and roles are capped at 40', () => {
        const many = Array.from({ length: 50 }, (_, index) => `role-${index}`);

        expect(
            readShieldManifest(
                withManifest(
                    header([
                        '# shield 0.28.0',
                        '# roles: architect Bad $(rm) dev\u202eeloper tester',
                    ]),
                ),
            )?.roles,
        ).toEqual(['architect', 'tester']);
        expect(
            readShieldManifest(
                withManifest(
                    header(['# shield 0.28.0', `# roles: ${many.join(' ')}`]),
                ),
            )?.roles,
        ).toEqual(many.slice(0, 40));
    });

    test('uses the first tools and roles lines, as shield does', () => {
        expect(
            readShieldManifest(
                withManifest(
                    header([
                        '# shield 0.28.0',
                        '# tools: codex',
                        '# roles: tester',
                        '# tools: claude',
                        '# roles: architect',
                    ]),
                ),
            ),
        ).toEqual({ version: '0.28.0', tools: ['codex'], roles: ['tester'] });
    });

    test('a version that is not x.y.z is undefined', () => {
        for (const first of [
            '# shield ',
            '# shield latest',
            '# shield 0.28',
            '# shield 0.28.0\u001b[2J',
            '# shield 0.28.0 extra',
            'shield 0.28.0',
            '',
        ]) {
            expect(
                readShieldManifest(withManifest(header([first])))?.version,
            ).toBeUndefined();
        }

        expect(readShieldManifest(withManifest(''))).toEqual({
            tools: ['claude', 'codex', 'cursor'],
            roles: [],
        });
    });

    posixOnly('refuses a symlinked manifest (AC13b)', () => {
        const cwd = tempDir();
        const outside = tempDir();

        mkdirSync(join(cwd, '.agents'));
        writeFileSync(join(outside, 'manifest'), '# shield 0.28.0\n');
        symlinkSync(
            join(outside, 'manifest'),
            join(cwd, '.agents/shield.manifest'),
        );

        const before = deepSnapshot(cwd);

        expect(refusal(cwd)).toBe(
            "Forge won't update shield through a symlink, and nothing was changed: .agents/shield.manifest is a symlink, and shield would write through it. Make it a regular file, then rerun forge update shield.",
        );
        expect(deepSnapshot(cwd)).toEqual(before);
    });

    test('refuses a manifest that is a folder (AC13b)', () => {
        const cwd = tempDir();

        mkdirSync(join(cwd, '.agents/shield.manifest'), { recursive: true });

        expect(refusal(cwd)).toBe(
            "Forge can't update shield, and nothing was changed: .agents/shield.manifest isn't a regular file. Make it the file shield wrote, then rerun forge update shield.",
        );
    });

    test('refuses a manifest over 1 MiB (AC13b)', () => {
        const cwd = withManifest(
            `# shield 0.28.0\n${'x'.repeat(1024 * 1024)}\n`,
        );

        expect(refusal(cwd)).toBe(
            "Forge can't update shield, and nothing was changed: .agents/shield.manifest is larger than 1 MiB, so shield didn't write it. Check the file, then rerun forge update shield.",
        );
    });

    test('refuses .agents as a file (AC13a)', () => {
        const cwd = tempDir();

        writeFileSync(join(cwd, '.agents'), 'not a folder\n');

        expect(refusal(cwd)).toBe(
            "Forge can't update shield, and nothing was changed: .agents should be a folder, but it isn't, and shield writes files inside it. Move it aside, then rerun forge update shield.",
        );
    });

    posixOnly('refuses .agents as a symlink (AC13a)', () => {
        const cwd = tempDir();
        const outside = tempDir();

        writeFileSync(join(outside, 'shield.manifest'), '# shield 0.28.0\n');
        symlinkSync(outside, join(cwd, '.agents'));

        expect(refusal(cwd)).toBe(
            "Forge won't update shield through a symlink, and nothing was changed: .agents is a symlink, and shield would write into whatever it points to. Make it a real folder, then rerun forge update shield.",
        );
    });

    posixNotRoot("refuses a manifest Forge can't read", () => {
        const cwd = withManifest('# shield 0.28.0\n');

        chmodSync(join(cwd, '.agents/shield.manifest'), 0o000);

        try {
            expect(refusal(cwd)).toBe(
                "Forge can't read .agents/shield.manifest, so nothing was changed. Check that .agents is a folder and the manifest is a file you can read.",
            );
        } finally {
            chmodSync(join(cwd, '.agents/shield.manifest'), 0o644);
        }
    });

    posixNotRoot("refuses a .agents folder Forge can't search", () => {
        const cwd = withManifest('# shield 0.28.0\n');

        chmodSync(join(cwd, '.agents'), 0o000);

        try {
            expect(refusal(cwd)).toBe(
                "Forge can't read .agents/shield.manifest, so nothing was changed. Check that .agents is a folder and the manifest is a file you can read.",
            );
        } finally {
            chmodSync(join(cwd, '.agents'), 0o755);
        }
    });
});
