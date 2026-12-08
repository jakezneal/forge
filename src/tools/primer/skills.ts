import { randomBytes } from 'node:crypto';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ForgeError } from '../../errors';
import { CLAUDE_DIR, folderAt, SKILLS_DIR } from './detect';

export interface SkillFile {
    /** POSIX path relative to the skill's folder. */
    path: string;
    bytes: Buffer;
}

/** One of Primer's skills, as Primer installs it. */
export interface SkillTree {
    name: string;
    /** Sorted by path. */
    files: SkillFile[];
}

const hasCode = (error: unknown, ...codes: string[]): boolean =>
    error instanceof Error &&
    'code' in error &&
    typeof error.code === 'string' &&
    codes.includes(error.code);

const notFolder = (): ForgeError =>
    new ForgeError(
        ".claude/skills isn't a folder, so Forge didn't add Primer's skills.",
    );

const alreadyExists = (name: string): ForgeError =>
    new ForgeError(
        `.claude/skills/${name} already exists, so Forge didn't write it.`,
    );

/** Makes sure `path` is a real folder, creating it when nothing is there. */
const ensureFolder = (path: string): void => {
    if (folderAt(path) === 'absent') {
        try {
            mkdirSync(path);
        } catch (error) {
            if (!hasCode(error, 'EEXIST')) {
                throw error;
            }
        }
    }

    if (folderAt(path) !== 'folder') {
        throw notFolder();
    }
};

/** Every folder the files need, parents first, as POSIX relative paths. */
const foldersOf = (files: readonly SkillFile[]): string[] => {
    const folders = new Set<string>();

    for (const { path } of files) {
        const parts = path.split('/');

        for (let end = 1; end < parts.length; end++) {
            folders.add(parts.slice(0, end).join('/'));
        }
    }

    return [...folders].sort();
};

/**
 * Writes one of Primer's skills to `.claude/skills/<name>/`, only when
 * nothing is at that path. Creates `.claude` and `.claude/skills` when
 * they're absent, and never writes through a symlink or into a folder that
 * already exists: the files are staged in a new folder beside the target,
 * which is renamed into place after `.claude`, `.claude/skills` and the
 * target are checked again. The staging folder is removed on any failure.
 */
export const installSkill = (cwd: string, { name, files }: SkillTree): void => {
    const claude = join(cwd, CLAUDE_DIR);
    const skills = join(claude, SKILLS_DIR);
    const target = join(skills, name);

    ensureFolder(claude);
    ensureFolder(skills);

    if (folderAt(target) !== 'absent') {
        throw alreadyExists(name);
    }

    const staging = join(
        skills,
        `.${name}.forge-${randomBytes(6).toString('hex')}.tmp`,
    );

    mkdirSync(staging);

    try {
        // One level at a time, so nothing is created if the staging folder is gone.
        for (const folder of foldersOf(files)) {
            mkdirSync(join(staging, ...folder.split('/')));
        }

        for (const file of files) {
            writeFileSync(join(staging, ...file.path.split('/')), file.bytes, {
                flag: 'wx',
            });
        }

        if (folderAt(claude) !== 'folder' || folderAt(skills) !== 'folder') {
            throw notFolder();
        }

        if (folderAt(target) !== 'absent') {
            throw alreadyExists(name);
        }

        renameSync(staging, target);
    } catch (error) {
        rmSync(staging, { recursive: true, force: true });

        if (hasCode(error, 'EEXIST', 'ENOTEMPTY')) {
            throw alreadyExists(name);
        }

        throw error;
    }
};
