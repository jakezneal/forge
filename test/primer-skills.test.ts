import * as fs from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ForgeError } from '../src/errors';
import { installSkill, type SkillTree } from '../src/tools/primer/skills';
import { treeOf } from './helpers/primer';
import { cleanupProjects, createProject } from './helpers/project';

// renameSync and writeFileSync are replaced, and call the real ones unless a test says otherwise.
vi.mock('node:fs', async (importOriginal) => {
    const actual = await importOriginal<typeof import('node:fs')>();

    return {
        ...actual,
        renameSync: vi.fn(actual.renameSync),
        writeFileSync: vi.fn(actual.writeFileSync),
    };
});

const posixOnly = test.skipIf(process.platform === 'win32');

afterEach(() => {
    vi.mocked(fs.renameSync).mockClear();
    vi.mocked(fs.writeFileSync).mockClear();
    cleanupProjects();
});

const tree: SkillTree = {
    name: 'db-migration',
    files: [
        { path: 'SKILL.md', bytes: Buffer.from('# Database migration\n') },
        { path: 'references/drizzle.md', bytes: Buffer.from('# Drizzle\n') },
        { path: 'references/prisma.md', bytes: Buffer.from('# Prisma\n') },
    ],
};

const skillsDir = (cwd: string): string => join(cwd, '.claude', 'skills');

/** Every entry in `.claude/skills`, so a left-over staging folder shows up. */
const skillEntries = (cwd: string): string[] =>
    fs.readdirSync(skillsDir(cwd)).sort();

const actualFs = () => vi.importActual<typeof fs>('node:fs');

describe('installSkill (AC12)', () => {
    test('creates .claude and .claude/skills, and writes exactly the files', () => {
        const cwd = createProject();

        installSkill(cwd, tree);

        expect(treeOf(join(skillsDir(cwd), 'db-migration'))).toEqual(
            tree.files,
        );
        expect(skillEntries(cwd)).toEqual(['db-migration']);
    });

    test('leaves the rest of .claude alone', () => {
        const cwd = createProject();

        fs.mkdirSync(join(cwd, '.claude', 'skills', 'mine'), {
            recursive: true,
        });
        fs.writeFileSync(join(cwd, '.claude', 'settings.json'), '{}\n');
        fs.writeFileSync(
            join(cwd, '.claude', 'skills', 'mine', 'SKILL.md'),
            'x',
        );

        installSkill(cwd, tree);

        expect(fs.readdirSync(join(cwd, '.claude')).sort()).toEqual([
            'settings.json',
            'skills',
        ]);
        expect(
            fs.readFileSync(join(cwd, '.claude', 'settings.json'), 'utf-8'),
        ).toBe('{}\n');
        expect(skillEntries(cwd)).toEqual(['db-migration', 'mine']);
        expect(
            fs.readFileSync(join(skillsDir(cwd), 'mine', 'SKILL.md'), 'utf-8'),
        ).toBe('x');
    });
});

describe('installSkill safety (AC13)', () => {
    test.each([
        ['a folder', (path: string) => fs.mkdirSync(path)],
        ['a file', (path: string) => fs.writeFileSync(path, 'mine')],
    ])('a target that is already %s stops the run', (_name, make) => {
        const cwd = createProject();
        const target = join(skillsDir(cwd), 'db-migration');

        fs.mkdirSync(skillsDir(cwd), { recursive: true });
        make(target);

        expect(() => installSkill(cwd, tree)).toThrow(
            new ForgeError(
                ".claude/skills/db-migration already exists, so Forge didn't write it.",
            ),
        );
        expect(skillEntries(cwd)).toEqual(['db-migration']);
        expect(fs.renameSync).not.toHaveBeenCalled();
    });

    test('an empty target folder created before the rename is replaced, and nothing is lost', async () => {
        const cwd = createProject();
        const actual = await actualFs();

        vi.mocked(fs.renameSync).mockImplementationOnce((from, to) => {
            actual.mkdirSync(to);
            actual.renameSync(from, to);
        });

        installSkill(cwd, tree);

        expect(treeOf(join(skillsDir(cwd), 'db-migration'))).toEqual(
            tree.files,
        );
        expect(skillEntries(cwd)).toEqual(['db-migration']);
    });

    test('a target with files created before the rename stops, keeps them and leaves no staging folder', async () => {
        const cwd = createProject();
        const actual = await actualFs();

        vi.mocked(fs.renameSync).mockImplementationOnce((from, to) => {
            actual.mkdirSync(to);
            actual.writeFileSync(join(String(to), 'mine.md'), 'mine');
            actual.renameSync(from, to);
        });

        expect(() => installSkill(cwd, tree)).toThrow(
            new ForgeError(
                ".claude/skills/db-migration already exists, so Forge didn't write it.",
            ),
        );
        expect(skillEntries(cwd)).toEqual(['db-migration']);
        expect(fs.readdirSync(join(skillsDir(cwd), 'db-migration'))).toEqual([
            'mine.md',
        ]);
    });

    test('a failure while staging leaves no staging folder', () => {
        const cwd = createProject();

        vi.mocked(fs.writeFileSync).mockImplementationOnce(() => {
            throw Object.assign(new Error('disk full.'), { code: 'ENOSPC' });
        });

        expect(() => installSkill(cwd, tree)).toThrow('disk full.');
        expect(skillEntries(cwd)).toEqual([]);
    });

    test('a failed rename leaves no staging folder', () => {
        const cwd = createProject();

        vi.mocked(fs.renameSync).mockImplementationOnce(() => {
            throw Object.assign(new Error('rename failed.'), { code: 'EIO' });
        });

        expect(() => installSkill(cwd, tree)).toThrow('rename failed.');
        expect(skillEntries(cwd)).toEqual([]);
    });

    posixOnly(
        '.claude as a symlink to a folder stops, writing nothing there',
        () => {
            const cwd = createProject();

            fs.mkdirSync(join(cwd, 'real'));
            fs.symlinkSync('real', join(cwd, '.claude'));

            expect(() => installSkill(cwd, tree)).toThrow(
                new ForgeError(
                    ".claude/skills isn't a folder, so Forge didn't add Primer's skills.",
                ),
            );
            expect(fs.readdirSync(join(cwd, 'real'))).toEqual([]);
        },
    );

    test('.claude/skills as a file stops', () => {
        const cwd = createProject();

        fs.mkdirSync(join(cwd, '.claude'));
        fs.writeFileSync(join(cwd, '.claude', 'skills'), 'mine');

        expect(() => installSkill(cwd, tree)).toThrow(
            ".claude/skills isn't a folder, so Forge didn't add Primer's skills.",
        );
        expect(fs.readFileSync(join(cwd, '.claude', 'skills'), 'utf-8')).toBe(
            'mine',
        );
    });

    posixOnly.each([
        [
            'after the last file',
            3,
            ".claude/skills isn't a folder, so Forge didn't add Primer's skills.",
        ],
        ['after the first file', 1, 'ENOENT'],
    ])(
        '.claude swapped for a symlink %s stops before the rename, writing nothing there',
        async (_name, after, message) => {
            const cwd = createProject();
            const actual = await actualFs();
            let writes = 0;

            fs.mkdirSync(join(cwd, 'real'));
            vi.mocked(fs.writeFileSync).mockImplementation((...args) => {
                actual.writeFileSync(...args);
                writes++;

                if (writes === after) {
                    actual.renameSync(join(cwd, '.claude'), join(cwd, 'moved'));
                    actual.symlinkSync('real', join(cwd, '.claude'));
                }
            });

            try {
                expect(() => installSkill(cwd, tree)).toThrow(message);
            } finally {
                vi.mocked(fs.writeFileSync).mockImplementation(
                    actual.writeFileSync,
                );
            }

            expect(fs.renameSync).not.toHaveBeenCalled();
            expect(fs.readdirSync(join(cwd, 'real'))).toEqual([]);
        },
    );
});
