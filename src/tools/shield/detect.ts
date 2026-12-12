import {
    closeSync,
    constants,
    fstatSync,
    lstatSync,
    openSync,
    readFileSync,
    statSync,
} from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { AGENT_TOOLS, MANIFEST_FILE, type AgentTool } from './package';

const isMissing = (error: unknown): boolean =>
    error instanceof Error && 'code' in error && error.code === 'ENOENT';

/**
 * True when anything is at `.agents/shield.manifest`: a file, a folder or a
 * symlink, dangling or not. Only a missing path counts as not installed; any
 * other error counts as installed, so Forge leaves the project alone.
 */
export const isShieldInstalled = (cwd: string): boolean => {
    try {
        lstatSync(join(cwd, MANIFEST_FILE));

        return true;
    } catch (error) {
        return !isMissing(error);
    }
};

type Kind = 'folder' | 'file';

/** True when `path` is, or is a symlink to, the given kind. Never throws. */
const isKind = (path: string, kind: Kind): boolean => {
    try {
        const stats = statSync(path);

        return kind === 'folder' ? stats.isDirectory() : stats.isFile();
    } catch {
        return false;
    }
};

/** What marks each agent tool as present in a project. */
const MARKERS: Record<AgentTool, [string, Kind][]> = {
    claude: [
        ['.claude', 'folder'],
        ['CLAUDE.md', 'file'],
    ],
    codex: [['.codex', 'folder']],
    cursor: [['.cursor', 'folder']],
};

/** The whole of the `CLAUDE.md` Primer writes, give or take whitespace. */
const PRIMER_CLAUDE = '@AGENTS.md';

/** Longer than this, a `CLAUDE.md` can't be only Primer's import. */
const MAX_PRIMER_CLAUDE_BYTES = 64;

/**
 * True when the file at `path` holds only Primer's `@AGENTS.md` import (as
 * `forge add primer` writes it just before shield runs), so it says nothing
 * about which agent tools the project uses. Reads at most a few bytes of a
 * regular file, without blocking; any error counts as false.
 */
const isPrimerOnlyClaude = (path: string): boolean => {
    let fd: number | undefined;

    try {
        fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));

        const stats = fstatSync(fd);

        if (!stats.isFile() || stats.size > MAX_PRIMER_CLAUDE_BYTES) {
            return false;
        }

        return readFileSync(fd, 'utf-8').trim() === PRIMER_CLAUDE;
    } catch {
        return false;
    } finally {
        if (fd !== undefined) {
            closeSync(fd);
        }
    }
};

/** True when `name` marks a tool as present in `cwd`. */
const isMarker = (cwd: string, name: string, kind: Kind): boolean => {
    const path = join(cwd, name);

    if (!isKind(path, kind)) {
        return false;
    }

    // A `CLAUDE.md` holding only Primer's import is Forge's own doing (Primer
    // runs before shield), not a sign that the project uses Claude Code.
    return !(name === 'CLAUDE.md' && isPrimerOnlyClaude(path));
};

/**
 * The agent tools the project already uses, in shield's order. When it uses
 * none, all of them. A `CLAUDE.md` that holds only Primer's `@AGENTS.md`
 * import doesn't count. Reads file types and at most a few bytes of
 * `CLAUDE.md`; never changes a file.
 */
export const detectAgentTools = (cwd: string): AgentTool[] => {
    const found = AGENT_TOOLS.filter((tool) =>
        MARKERS[tool].some(([name, kind]) => isMarker(cwd, name, kind)),
    );

    return found.length > 0 ? found : [...AGENT_TOOLS];
};

/**
 * The names in `names` that are symlinks in `cwd` (dangling or not), in the
 * order given. Never follows a link. A name Forge can't check is left to
 * shield, which stops on anything it can't read.
 */
export const symlinkedFolders = (
    cwd: string,
    names: readonly string[],
): string[] =>
    names.filter((name) => {
        try {
            return lstatSync(join(cwd, name)).isSymbolicLink();
        } catch {
            return false;
        }
    });

/**
 * The names in `names` that exist in `cwd` but aren't folders, such as a
 * plain file called `.codex`, in the order given. Symlinks are left to
 * `symlinkedFolders`, and a name Forge can't check is left to shield.
 */
export const nonFolders = (cwd: string, names: readonly string[]): string[] =>
    names.filter((name) => {
        try {
            const stats = lstatSync(join(cwd, name));

            return !stats.isSymbolicLink() && !stats.isDirectory();
        } catch {
            return false;
        }
    });

/** True when `path` (relative to `cwd`) resolves inside `cwd`, as `inTheWay` checks. */
const isInside = (cwd: string, path: string): boolean => {
    const inside = relative(cwd, resolve(cwd, path));

    return !(
        inside === '' ||
        inside === '..' ||
        inside.startsWith(`..${sep}`) ||
        isAbsolute(inside)
    );
};

/**
 * The paths in `paths` (relative to `cwd`) that are themselves symlinks,
 * dangling or not, in the order given and each once. Never follows a link
 * at the end of a path. Missing paths, paths Forge can't check and paths
 * outside `cwd` are skipped.
 */
export const symlinkedFiles = (
    cwd: string,
    paths: readonly string[],
): string[] =>
    [...new Set(paths)].filter((path) => {
        if (!isInside(cwd, path)) {
            return false;
        }

        try {
            return lstatSync(resolve(cwd, path)).isSymbolicLink();
        } catch {
            return false;
        }
    });

/**
 * What is at `name` in `cwd`, without following a link: `'missing'` when
 * nothing is, `'folder'` for a real folder, and `'other'` for anything else,
 * a symlink included, or when Forge can't tell.
 */
export const realFolder = (
    cwd: string,
    name: string,
): 'missing' | 'folder' | 'other' => {
    try {
        return lstatSync(join(cwd, name)).isDirectory() ? 'folder' : 'other';
    } catch (error) {
        return isMissing(error) ? 'missing' : 'other';
    }
};

/** What stands in the way on the paths shield plans to write. */
interface InTheWay {
    /** Folders on the way that are symlinks, dangling or not. */
    links: string[];
    /** Parts of a path that exist but are neither folders nor symlinks. */
    nonFolders: string[];
}

/**
 * Walks each of `paths` (relative to `cwd`) from `cwd` with `lstat`, never
 * following a link, and checks every part before the last: for
 * `.claude/skills/shield/SKILL.md`, that is `.claude`, `.claude/skills` and
 * `.claude/skills/shield`. A path's walk stops at its first symlink or
 * non-folder, at a part that doesn't exist yet, or at anything Forge can't
 * check, which is left to shield. Each part is named once, relative to `cwd`
 * with `/`, in the order found. Paths outside `cwd` are ignored.
 */
const inTheWay = (cwd: string, paths: readonly string[]): InTheWay => {
    const links = new Set<string>();
    const others = new Set<string>();

    for (const path of paths) {
        const inside = relative(cwd, resolve(cwd, path));

        if (
            inside === '' ||
            inside === '..' ||
            inside.startsWith(`..${sep}`) ||
            isAbsolute(inside)
        ) {
            continue;
        }

        const folders = inside.split(sep).slice(0, -1);

        for (let depth = 1; depth <= folders.length; depth++) {
            const folder = folders.slice(0, depth);
            let isLink: boolean;
            let isFolder: boolean;

            try {
                const stats = lstatSync(join(cwd, ...folder));

                isLink = stats.isSymbolicLink();
                isFolder = stats.isDirectory();
            } catch {
                break;
            }

            if (isLink) {
                links.add(folder.join('/'));
            } else if (!isFolder) {
                others.add(folder.join('/'));
            }

            if (!isFolder) {
                break;
            }
        }
    }

    return { links: [...links], nonFolders: [...others] };
};

/**
 * The existing folders on the way from `cwd` to each of `paths` (relative to
 * `cwd`) that are symlinks, dangling or not, such as `.claude/skills` on the
 * way to `.claude/skills/shield/SKILL.md`. The file at the end of each path
 * isn't checked. Each link is named once, relative to `cwd` with `/`, in the
 * order found. Never follows a link. Paths outside `cwd` are ignored.
 */
export const symlinkedFoldersOnPaths = (
    cwd: string,
    paths: readonly string[],
): string[] => inTheWay(cwd, paths).links;

/**
 * The parts on the way from `cwd` to each of `paths` (relative to `cwd`)
 * that exist but aren't folders, such as a file called `.claude/skills` on
 * the way to `.claude/skills/shield/SKILL.md`. The file at the end of each
 * path isn't checked, and symlinks are left to `symlinkedFoldersOnPaths`.
 * Each part is named once, relative to `cwd` with `/`, in the order found.
 * Paths outside `cwd` are ignored.
 */
export const nonFoldersOnPaths = (
    cwd: string,
    paths: readonly string[],
): string[] => inTheWay(cwd, paths).nonFolders;

const VERSION = /^v?(\d+)\.(\d+)\.(\d+)/;

/**
 * True when Node version `current` is `min` or later, comparing major, minor
 * and patch as numbers. A version Forge can't read is never enough.
 */
export const nodeAtLeast = (current: string, min: string): boolean => {
    const have = VERSION.exec(current);
    const need = VERSION.exec(min);

    if (!have || !need) {
        return false;
    }

    for (let part = 1; part <= 3; part++) {
        const difference = Number(have[part]) - Number(need[part]);

        if (difference !== 0) {
            return difference > 0;
        }
    }

    return true;
};
