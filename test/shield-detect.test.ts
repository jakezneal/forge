import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
    detectAgentTools,
    isShieldInstalled,
    nodeAtLeast,
    nonFolders,
    nonFoldersOnPaths,
    realFolder,
    symlinkedFiles,
    symlinkedFolders,
    symlinkedFoldersOnPaths,
} from '../src/tools/shield/detect';
import { cleanupProjects, createProject, snapshot } from './helpers/project';

afterEach(() => {
    cleanupProjects();
});

const posixOnly = test.skipIf(process.platform === 'win32');
const posixUser = test.skipIf(
    process.platform === 'win32' || process.getuid?.() === 0,
);

const withAgents = (): string => {
    const cwd = createProject({ manifest: false, lockfile: false });

    mkdirSync(join(cwd, '.agents'));

    return cwd;
};

describe('isShieldInstalled (AC5)', () => {
    test('is false when there is no manifest', () => {
        expect(isShieldInstalled(withAgents())).toBe(false);
    });

    test('is false when there is no .agents folder', () => {
        expect(
            isShieldInstalled(
                createProject({ manifest: false, lockfile: false }),
            ),
        ).toBe(false);
    });

    test('is true for a manifest file', () => {
        const cwd = withAgents();

        writeFileSync(
            join(cwd, '.agents/shield.manifest'),
            '# shield 0.26.0\n',
        );

        expect(isShieldInstalled(cwd)).toBe(true);
    });

    test('is true for a folder at the manifest path', () => {
        const cwd = withAgents();

        mkdirSync(join(cwd, '.agents/shield.manifest'));

        expect(isShieldInstalled(cwd)).toBe(true);
    });

    posixOnly('is true for a symlink to a file', () => {
        const cwd = withAgents();

        writeFileSync(join(cwd, 'elsewhere'), '');
        symlinkSync('../elsewhere', join(cwd, '.agents/shield.manifest'));

        expect(isShieldInstalled(cwd)).toBe(true);
    });

    posixOnly('is true for a dangling symlink', () => {
        const cwd = withAgents();

        symlinkSync('../missing', join(cwd, '.agents/shield.manifest'));

        expect(isShieldInstalled(cwd)).toBe(true);
    });

    posixUser('is true when Forge cannot look inside .agents', () => {
        const cwd = withAgents();

        chmodSync(join(cwd, '.agents'), 0o000);

        try {
            expect(isShieldInstalled(cwd)).toBe(true);
        } finally {
            chmodSync(join(cwd, '.agents'), 0o755);
        }
    });

    test('is true when .agents is a file (any error but ENOENT counts)', () => {
        const cwd = createProject({
            manifest: false,
            lockfile: false,
            files: { '.agents': '' },
        });

        expect(isShieldInstalled(cwd)).toBe(true);
    });

    test('changes nothing', () => {
        const cwd = withAgents();
        const before = snapshot(cwd);

        isShieldInstalled(cwd);

        expect(snapshot(cwd)).toEqual(before);
    });
});

describe('detectAgentTools (AC2)', () => {
    const empty = (): string =>
        createProject({ manifest: false, lockfile: false });

    test('uses all three tools when none is present', () => {
        expect(detectAgentTools(empty())).toEqual([
            'claude',
            'codex',
            'cursor',
        ]);
    });

    test('finds a .claude folder', () => {
        const cwd = empty();

        mkdirSync(join(cwd, '.claude'));

        expect(detectAgentTools(cwd)).toEqual(['claude']);
    });

    test('finds a CLAUDE.md file without a .claude folder', () => {
        const cwd = empty();

        writeFileSync(join(cwd, 'CLAUDE.md'), '');

        expect(detectAgentTools(cwd)).toEqual(['claude']);
    });

    test("a CLAUDE.md holding only Primer's @AGENTS.md import does not count (R2)", () => {
        const cwd = empty();

        writeFileSync(join(cwd, 'CLAUDE.md'), '@AGENTS.md\n');

        expect(detectAgentTools(cwd)).toEqual(['claude', 'codex', 'cursor']);
    });

    test('a CLAUDE.md with only the import, in other line endings or spacing, does not count', () => {
        for (const text of [
            '@AGENTS.md',
            '@AGENTS.md\r\n',
            '\n @AGENTS.md \n\n',
        ]) {
            const cwd = empty();

            writeFileSync(join(cwd, 'CLAUDE.md'), text);
            mkdirSync(join(cwd, '.cursor'));

            expect(detectAgentTools(cwd)).toEqual(['cursor']);
        }
    });

    test('a CLAUDE.md with the import and anything else counts', () => {
        const cwd = empty();

        writeFileSync(join(cwd, 'CLAUDE.md'), '@AGENTS.md\n\nUse pnpm.\n');

        expect(detectAgentTools(cwd)).toEqual(['claude']);
    });

    test("a .claude folder counts even next to Primer's CLAUDE.md", () => {
        const cwd = empty();

        mkdirSync(join(cwd, '.claude'));
        writeFileSync(join(cwd, 'CLAUDE.md'), '@AGENTS.md\n');

        expect(detectAgentTools(cwd)).toEqual(['claude']);
    });

    test('finds .codex and .cursor folders, in tool order', () => {
        const cwd = empty();

        mkdirSync(join(cwd, '.cursor'));
        mkdirSync(join(cwd, '.codex'));

        expect(detectAgentTools(cwd)).toEqual(['codex', 'cursor']);
    });

    test('lists every tool found in the order claude, codex, cursor', () => {
        const cwd = empty();

        mkdirSync(join(cwd, '.cursor'));
        mkdirSync(join(cwd, '.codex'));
        writeFileSync(join(cwd, 'CLAUDE.md'), '');

        expect(detectAgentTools(cwd)).toEqual(['claude', 'codex', 'cursor']);
    });

    test('a .codex file is not a folder, so it does not count', () => {
        const cwd = empty();

        writeFileSync(join(cwd, '.codex'), '');
        mkdirSync(join(cwd, '.cursor'));

        expect(detectAgentTools(cwd)).toEqual(['cursor']);
    });

    test('a .claude file and a CLAUDE.md folder do not count', () => {
        const cwd = empty();

        writeFileSync(join(cwd, '.claude'), '');
        mkdirSync(join(cwd, 'CLAUDE.md'));
        mkdirSync(join(cwd, '.codex'));

        expect(detectAgentTools(cwd)).toEqual(['codex']);
    });

    posixOnly('a symlink counts only if it points to the right kind', () => {
        const cwd = empty();

        mkdirSync(join(cwd, 'real-folder'));
        writeFileSync(join(cwd, 'real-file'), '');
        symlinkSync('real-folder', join(cwd, '.codex'));
        symlinkSync('real-file', join(cwd, '.cursor'));
        symlinkSync('real-folder', join(cwd, 'CLAUDE.md'));

        expect(detectAgentTools(cwd)).toEqual(['codex']);
    });

    posixOnly('a symlinked CLAUDE.md file counts', () => {
        const cwd = empty();

        writeFileSync(join(cwd, 'real-file'), '');
        symlinkSync('real-file', join(cwd, 'CLAUDE.md'));

        expect(detectAgentTools(cwd)).toEqual(['claude']);
    });

    posixOnly(
        "a symlinked CLAUDE.md holding only Primer's import does not count",
        () => {
            const cwd = empty();

            writeFileSync(join(cwd, 'real-file'), '@AGENTS.md\n');
            symlinkSync('real-file', join(cwd, 'CLAUDE.md'));
            mkdirSync(join(cwd, '.codex'));

            expect(detectAgentTools(cwd)).toEqual(['codex']);
        },
    );

    posixUser('a CLAUDE.md Forge cannot read counts', () => {
        const cwd = empty();
        const path = join(cwd, 'CLAUDE.md');

        writeFileSync(path, '@AGENTS.md\n');
        chmodSync(path, 0o000);

        try {
            expect(detectAgentTools(cwd)).toEqual(['claude']);
        } finally {
            chmodSync(path, 0o644);
        }
    });

    posixOnly('a dangling symlink does not count', () => {
        const cwd = empty();

        symlinkSync('missing', join(cwd, '.claude'));
        mkdirSync(join(cwd, '.cursor'));

        expect(detectAgentTools(cwd)).toEqual(['cursor']);
    });

    test('changes nothing', () => {
        const cwd = empty();

        mkdirSync(join(cwd, '.claude'));

        const before = snapshot(cwd);

        detectAgentTools(cwd);

        expect(snapshot(cwd)).toEqual(before);
    });
});

describe('symlinkedFolders (R1)', () => {
    const empty = (): string =>
        createProject({ manifest: false, lockfile: false });
    const names = ['.agents', '.memory', '.skills', '.claude'];

    test('is empty when the folders are real or absent', () => {
        const cwd = empty();

        mkdirSync(join(cwd, '.agents'));
        mkdirSync(join(cwd, '.claude'));

        expect(symlinkedFolders(cwd, names)).toEqual([]);
    });

    test('a file is not a symlink', () => {
        const cwd = empty();

        writeFileSync(join(cwd, '.memory'), '');

        expect(symlinkedFolders(cwd, names)).toEqual([]);
    });

    posixOnly('names each symlink, in the order given', () => {
        const cwd = empty();

        mkdirSync(join(cwd, 'elsewhere'));
        symlinkSync('elsewhere', join(cwd, '.claude'));
        symlinkSync('elsewhere', join(cwd, '.agents'));

        expect(symlinkedFolders(cwd, names)).toEqual(['.agents', '.claude']);
    });

    posixOnly('a dangling symlink counts', () => {
        const cwd = empty();

        symlinkSync('missing', join(cwd, '.skills'));

        expect(symlinkedFolders(cwd, names)).toEqual(['.skills']);
    });

    posixOnly('only the names given are checked', () => {
        const cwd = empty();

        mkdirSync(join(cwd, 'elsewhere'));
        symlinkSync('elsewhere', join(cwd, '.cursor'));

        expect(symlinkedFolders(cwd, names)).toEqual([]);
    });

    posixOnly('changes nothing', () => {
        const cwd = empty();

        symlinkSync('missing', join(cwd, '.claude'));

        const before = snapshot(cwd);

        symlinkedFolders(cwd, names);

        expect(snapshot(cwd)).toEqual(before);
    });
});

describe('symlinkedFoldersOnPaths (R7)', () => {
    const empty = (): string =>
        createProject({ manifest: false, lockfile: false });

    test('is empty when every folder on the paths is real or absent', () => {
        const cwd = empty();

        mkdirSync(join(cwd, '.claude/skills'), { recursive: true });

        expect(
            symlinkedFoldersOnPaths(cwd, [
                '.claude/skills/shield/SKILL.md',
                '.memory/project.md',
                'AGENTS.md',
            ]),
        ).toEqual([]);
    });

    posixOnly('names a symlinked folder below the top level', () => {
        const cwd = empty();

        mkdirSync(join(cwd, '.claude'));
        mkdirSync(join(cwd, 'elsewhere'));
        symlinkSync('../elsewhere', join(cwd, '.claude/skills'));

        expect(
            symlinkedFoldersOnPaths(cwd, ['.claude/skills/shield/SKILL.md']),
        ).toEqual(['.claude/skills']);
    });

    posixOnly('names a symlinked top-level folder', () => {
        const cwd = empty();

        mkdirSync(join(cwd, 'elsewhere'));
        symlinkSync('elsewhere', join(cwd, '.memory'));

        expect(symlinkedFoldersOnPaths(cwd, ['.memory/project.md'])).toEqual([
            '.memory',
        ]);
    });

    posixOnly(
        'stops at the first symlink on a path, and names each one once, in order',
        () => {
            const cwd = empty();

            mkdirSync(join(cwd, '.claude/skills'), { recursive: true });
            mkdirSync(join(cwd, '.agents'));
            symlinkSync('../.claude/skills', join(cwd, '.agents/skills'));
            symlinkSync('../elsewhere', join(cwd, '.claude/agents'));

            expect(
                symlinkedFoldersOnPaths(cwd, [
                    '.agents/skills/shield/SKILL.md',
                    '.agents/skills/shield-init/SKILL.md',
                    '.claude/skills/shield/SKILL.md',
                    '.claude/agents/shield-developer.md',
                ]),
            ).toEqual(['.agents/skills', '.claude/agents']);
        },
    );

    posixOnly('a dangling symlink counts', () => {
        const cwd = empty();

        mkdirSync(join(cwd, '.claude'));
        symlinkSync('missing', join(cwd, '.claude/hooks'));

        expect(
            symlinkedFoldersOnPaths(cwd, [
                '.claude/hooks/shield-save-report.mjs',
            ]),
        ).toEqual(['.claude/hooks']);
    });

    posixOnly('the file at the end of a path is not checked', () => {
        const cwd = empty();

        writeFileSync(join(cwd, 'real.md'), '');
        symlinkSync('real.md', join(cwd, 'AGENTS.md'));

        expect(symlinkedFoldersOnPaths(cwd, ['AGENTS.md'])).toEqual([]);
    });

    test('a file where a folder would be is not a symlink', () => {
        const cwd = empty();

        writeFileSync(join(cwd, '.claude'), '');

        expect(
            symlinkedFoldersOnPaths(cwd, ['.claude/skills/shield/SKILL.md']),
        ).toEqual([]);
    });

    posixOnly(
        'reads paths from the project root, and ignores any outside it',
        () => {
            const cwd = empty();

            mkdirSync(join(cwd, 'elsewhere'));
            symlinkSync('elsewhere', join(cwd, 'link'));
            symlinkSync('elsewhere', join(cwd, 'other'));

            expect(
                symlinkedFoldersOnPaths(cwd, [
                    '../outside/file.md',
                    '.claude/../link/file.md',
                    join(cwd, 'other/file.md'),
                ]),
            ).toEqual(['link', 'other']);
        },
    );

    posixOnly('changes nothing', () => {
        const cwd = empty();

        mkdirSync(join(cwd, '.claude'));
        symlinkSync('missing', join(cwd, '.claude/skills'));

        const before = snapshot(cwd);

        symlinkedFoldersOnPaths(cwd, ['.claude/skills/shield/SKILL.md']);

        expect(snapshot(cwd)).toEqual(before);
    });
});

describe('nonFolders (T1)', () => {
    const empty = (): string =>
        createProject({ manifest: false, lockfile: false });
    const names = ['.agents', '.memory', '.skills', '.claude', '.codex'];

    test('is empty when the names are folders or absent', () => {
        const cwd = empty();

        mkdirSync(join(cwd, '.agents'));
        mkdirSync(join(cwd, '.claude'));

        expect(nonFolders(cwd, names)).toEqual([]);
    });

    test('names each one that is a file, in the order given', () => {
        const cwd = empty();

        writeFileSync(join(cwd, '.codex'), 'x\n');
        writeFileSync(join(cwd, '.memory'), '');
        mkdirSync(join(cwd, '.claude'));

        expect(nonFolders(cwd, names)).toEqual(['.memory', '.codex']);
    });

    posixOnly('leaves symlinks to the symlink check', () => {
        const cwd = empty();

        writeFileSync(join(cwd, 'file.md'), '');
        symlinkSync('file.md', join(cwd, '.claude'));
        symlinkSync('missing', join(cwd, '.memory'));

        expect(nonFolders(cwd, names)).toEqual([]);
    });

    test('only the names given are checked', () => {
        const cwd = empty();

        writeFileSync(join(cwd, '.cursor'), '');

        expect(nonFolders(cwd, names)).toEqual([]);
    });

    test('changes nothing', () => {
        const cwd = empty();

        writeFileSync(join(cwd, '.codex'), 'x\n');

        const before = snapshot(cwd);

        nonFolders(cwd, names);

        expect(snapshot(cwd)).toEqual(before);
    });
});

describe('nonFoldersOnPaths (T1)', () => {
    const empty = (): string =>
        createProject({ manifest: false, lockfile: false });

    test('is empty when every folder on the paths is real or absent', () => {
        const cwd = empty();

        mkdirSync(join(cwd, '.claude/skills'), { recursive: true });

        expect(
            nonFoldersOnPaths(cwd, [
                '.claude/skills/shield/SKILL.md',
                '.memory/project.md',
                'AGENTS.md',
            ]),
        ).toEqual([]);
    });

    test('names a top-level file where a folder would be', () => {
        const cwd = empty();

        writeFileSync(join(cwd, '.codex'), 'x\n');

        expect(
            nonFoldersOnPaths(cwd, ['.codex/agents/shield-developer.toml']),
        ).toEqual(['.codex']);
    });

    test('names a file deeper down, once, in the order found', () => {
        const cwd = empty();

        mkdirSync(join(cwd, '.claude'));
        mkdirSync(join(cwd, '.agents'));
        writeFileSync(join(cwd, '.claude/skills'), '');
        writeFileSync(join(cwd, '.agents/templates'), '');

        expect(
            nonFoldersOnPaths(cwd, [
                '.claude/skills/shield/SKILL.md',
                '.agents/templates/queue.md',
                '.claude/skills/shield-init/SKILL.md',
                '.agents/README.md',
            ]),
        ).toEqual(['.claude/skills', '.agents/templates']);
    });

    test('the file at the end of a path is not checked', () => {
        const cwd = empty();

        mkdirSync(join(cwd, '.agents/README.md'), { recursive: true });

        expect(nonFoldersOnPaths(cwd, ['.agents/README.md'])).toEqual([]);
    });

    posixOnly('leaves symlinks to the symlink check', () => {
        const cwd = empty();

        mkdirSync(join(cwd, '.claude'));
        writeFileSync(join(cwd, 'file.md'), '');
        symlinkSync('../file.md', join(cwd, '.claude/skills'));

        expect(
            nonFoldersOnPaths(cwd, ['.claude/skills/shield/SKILL.md']),
        ).toEqual([]);
    });

    test('changes nothing', () => {
        const cwd = empty();

        writeFileSync(join(cwd, '.claude'), '');

        const before = snapshot(cwd);

        nonFoldersOnPaths(cwd, ['.claude/skills/shield/SKILL.md']);

        expect(snapshot(cwd)).toEqual(before);
    });
});

describe('symlinkedFiles (update AC13d)', () => {
    posixOnly('names planned paths that are symlinks, dangling or not', () => {
        const cwd = withAgents();
        const outside = createProject({ manifest: false, lockfile: false });

        writeFileSync(join(cwd, '.agents/plain.md'), 'x\n');
        symlinkSync(
            '/nonexistent/forge-test',
            join(cwd, '.agents/dangling.md'),
        );
        symlinkSync(join(outside, 'package.json'), join(cwd, 'AGENTS.md'));
        mkdirSync(join(cwd, '.agents/folder'));

        const before = snapshot(cwd);

        expect(
            symlinkedFiles(cwd, [
                'AGENTS.md',
                '.agents/plain.md',
                '.agents/dangling.md',
                '.agents/folder',
                '.agents/missing.md',
                'AGENTS.md',
            ]),
        ).toEqual(['AGENTS.md', '.agents/dangling.md']);
        expect(snapshot(cwd)).toEqual(before);
    });

    posixOnly('ignores paths outside the project', () => {
        const cwd = withAgents();
        const parent = join(cwd, '..');

        expect(symlinkedFiles(join(cwd, '.agents'), ['../..', parent])).toEqual(
            [],
        );
    });
});

describe('realFolder (update AC22)', () => {
    test('tells a missing path, a folder and anything else apart', () => {
        const cwd = withAgents();

        writeFileSync(join(cwd, 'file'), 'x\n');

        expect(realFolder(cwd, 'missing')).toBe('missing');
        expect(realFolder(cwd, '.agents')).toBe('folder');
        expect(realFolder(cwd, 'file')).toBe('other');
    });

    posixOnly('a symlink to a folder is not a real folder', () => {
        const cwd = withAgents();

        symlinkSync(join(cwd, '.agents'), join(cwd, 'link'));
        symlinkSync('/nonexistent/forge-test', join(cwd, 'dangling'));

        expect(realFolder(cwd, 'link')).toBe('other');
        expect(realFolder(cwd, 'dangling')).toBe('other');
    });

    posixUser("a path Forge can't check is not a real folder", () => {
        const cwd = withAgents();

        mkdirSync(join(cwd, '.agents/inner'));
        chmodSync(join(cwd, '.agents'), 0o000);

        try {
            expect(realFolder(cwd, '.agents/inner')).toBe('other');
        } finally {
            chmodSync(join(cwd, '.agents'), 0o755);
        }
    });
});

describe('nodeAtLeast (AC9)', () => {
    test.each([
        ['22.18.0', '22.18.0', true],
        ['22.18.1', '22.18.0', true],
        ['22.19.0', '22.18.5', true],
        ['23.0.0', '22.99.99', true],
        ['26.13.1', '22.18.0', true],
        ['22.17.9', '22.18.0', false],
        ['22.13.0', '22.18.0', false],
        ['21.99.99', '22.0.0', false],
        ['22.18.0', '22.18.1', false],
        ['v22.18.0', '22.18.0', true],
        ['22.18.0-nightly2026', '22.18.0', true],
        ['22.9.0', '22.10.0', false],
        ['22.10.0', '22.9.0', true],
    ])('%s >= %s is %s', (current, min, expected) => {
        expect(nodeAtLeast(current, min)).toBe(expected);
    });

    test('an unreadable version is not enough', () => {
        expect(nodeAtLeast('banana', '22.18.0')).toBe(false);
        expect(nodeAtLeast('', '22.18.0')).toBe(false);
    });
});
