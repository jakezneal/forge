import {
    closeSync,
    constants,
    fstatSync,
    lstatSync,
    openSync,
    readFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import { isRecord, readPackageJson } from '@jakezneal/cli-kit';
import {
    detectContext,
    type DetectedContext,
    type PackageManagerType,
} from '@jakezneal/primer';
import { existingAt } from '../../project/files';
import { fieldFor } from './fields';
import {
    itemProblem,
    normaliseText,
    textProblem,
    type PrimerDefaults,
} from './settings';

export const AGENTS_FILE = 'AGENTS.md';
export const CLAUDE_FILE = 'CLAUDE.md';

/** The largest `AGENTS.md` Forge reads, in bytes (100 KiB). */
export const MAX_AGENTS_BYTES = 102_400;

export type Eol = '\n' | '\r\n';

/** A regular file Forge read. `text` never includes the BOM. */
export interface ExistingText {
    kind: 'text';
    bytes: Buffer;
    text: string;
    bom: boolean;
    eol: Eol;
}

export type AgentsState =
    | { kind: 'absent' }
    /** A symlink, folder or anything else that isn't a regular file. */
    | { kind: 'other' }
    /** A regular file larger than 100 KiB, or not UTF-8. */
    | { kind: 'unusable' }
    | ExistingText;

export type ClaudeState =
    | { kind: 'absent' }
    | { kind: 'other' }
    /** A regular file that already imports `AGENTS.md`. */
    | { kind: 'imports' }
    | ExistingText;

const BOM = Buffer.from([0xef, 0xbb, 0xbf]);

const hasBom = (bytes: Buffer): boolean => bytes.subarray(0, 3).equals(BOM);

const eolOf = (text: string): Eol => (text.includes('\r\n') ? '\r\n' : '\n');

/** The name used when neither the detected name nor the folder name is usable. */
const FALLBACK_NAME = 'project';

/** The text normalised, when it passes the text rules. */
const usableText = (value: unknown): string | undefined =>
    typeof value === 'string' && textProblem(value) === undefined
        ? normaliseText(value)
        : undefined;

/**
 * What Forge detects for Primer: Primer's own detection (name, tech stack,
 * rule sets, tooling config and commands), plus the `package.json`
 * description when it passes the text rules. The other lists start empty.
 * Never stops on a missing or invalid `package.json`.
 *
 * The name and the tooling config file names come from the repository, so
 * they're untrusted: the name is normalised and must pass the text rules, or
 * the folder name is used, or `project`; a file name that fails the item
 * rules is left out. So no control character in them reaches the terminal or
 * Claude Code's prompt.
 */
export const detectDefaults = (
    cwd: string,
    detected: DetectedContext = detectContext(cwd),
): PrimerDefaults => {
    const result = readPackageJson(cwd);
    const raw = 'manifest' in result ? result.manifest.description : undefined;
    const description = usableText(raw);
    const toolingProblem = itemProblem(fieldFor('toolingConfig'));

    return {
        name:
            usableText(detected.name) ??
            usableText(basename(cwd)) ??
            FALLBACK_NAME,
        ...(description === undefined ? {} : { description }),
        techStack: detected.techStack,
        layout: [],
        commands: [],
        projectEssentials: [],
        extraStopRules: [],
        commits: [],
        baselineCommands: detected.baselineCommands,
        dodCommands: detected.dodCommands,
        extraDoneChecks: [],
        ruleSets: detected.ruleSets,
        toolingConfig: detected.toolingConfig.filter(
            (item) => toolingProblem(item) === undefined,
        ),
    };
};

/**
 * What Primer's template takes from the folder it renders in, rather than
 * from the context: the package manager, the dependency files and the Hola
 * command. Forge rebuilds these in its temp folder with stand-in files.
 */
export interface RenderBasis {
    packageManager: PackageManagerType;
    /** `package.json` and `go.mod`, in Primer's order, when present. */
    dependencyFiles: string[];
    holaCommand: string;
    /** True when `package.json` has a `make:component` script, as Primer checks it. */
    makeComponentScript: boolean;
}

/** The project's render basis, from Primer's detection and `package.json`. */
export const renderBasis = (
    cwd: string,
    detected: DetectedContext = detectContext(cwd),
): RenderBasis => {
    const result = readPackageJson(cwd);
    const scripts =
        'manifest' in result && isRecord(result.manifest.scripts)
            ? result.manifest.scripts
            : {};

    return {
        packageManager: detected.packageManager,
        dependencyFiles: detected.dependencyFiles,
        holaCommand: detected.holaCommand,
        makeComponentScript: typeof scripts['make:component'] === 'string',
    };
};

export const CLAUDE_DIR = '.claude';
export const SKILLS_DIR = 'skills';

export type FolderState = 'absent' | 'folder' | 'other';

/** What is at `path`, without following a symlink: a real folder, nothing, or anything else. */
export const folderAt = (path: string): FolderState => {
    try {
        return lstatSync(path).isDirectory() ? 'folder' : 'other';
    } catch (error) {
        if (
            error instanceof Error &&
            'code' in error &&
            error.code === 'ENOENT'
        ) {
            return 'absent';
        }

        throw error;
    }
};

export type SkillsState =
    /**
     * `.claude` or `.claude/skills` exists and isn't a real folder, or Forge
     * can't look inside it (an error other than ENOENT, such as EACCES).
     */
    | { kind: 'blocked' }
    /** The names with anything at `.claude/skills/<name>`. */
    | { kind: 'ok'; present: string[] };

/** Like `folderAt`, but any error other than ENOENT gives `unreadable`. */
const probeFolder = (path: string): FolderState | 'unreadable' => {
    try {
        return folderAt(path);
    } catch {
        return 'unreadable';
    }
};

/**
 * Where Primer's skills would go. Never follows a symlink: `.claude` and
 * `.claude/skills` must be real folders when they exist, and anything at a
 * skill's path, of any kind, counts as present. A folder Forge can't look
 * inside counts as blocked, so no skill is offered and the run carries on.
 */
export const inspectSkills = (
    cwd: string,
    names: readonly string[],
): SkillsState => {
    const claude = join(cwd, CLAUDE_DIR);
    const claudeState = probeFolder(claude);

    if (claudeState === 'other' || claudeState === 'unreadable') {
        return { kind: 'blocked' };
    }

    if (claudeState === 'absent') {
        return { kind: 'ok', present: [] };
    }

    const skills = join(claude, SKILLS_DIR);
    const skillsState = probeFolder(skills);

    if (skillsState === 'other' || skillsState === 'unreadable') {
        return { kind: 'blocked' };
    }

    if (skillsState === 'absent') {
        return { kind: 'ok', present: [] };
    }

    const states = names.map((name) => probeFolder(join(skills, name)));

    // A skill's path can't be checked only when `.claude/skills` itself
    // can't be searched.
    if (states.includes('unreadable')) {
        return { kind: 'blocked' };
    }

    return {
        kind: 'ok',
        present: names.filter((_, index) => states[index] !== 'absent'),
    };
};

const isSymlinkLoop = (error: unknown): boolean =>
    error instanceof Error && 'code' in error && error.code === 'ELOOP';

/**
 * Reads a regular file without following a symlink or blocking on a pipe.
 * Returns `other` when it isn't a regular file, and `large` when it's bigger
 * than `limit` bytes.
 */
const readRegular = (
    path: string,
    limit: number,
): Buffer | 'other' | 'large' => {
    let fd: number;

    try {
        fd = openSync(
            path,
            constants.O_RDONLY |
                (constants.O_NOFOLLOW ?? 0) |
                (constants.O_NONBLOCK ?? 0),
        );
    } catch (error) {
        if (isSymlinkLoop(error)) {
            return 'other';
        }

        throw error;
    }

    try {
        const stats = fstatSync(fd);

        if (!stats.isFile()) {
            return 'other';
        }

        if (stats.size > limit) {
            return 'large';
        }

        const bytes = readFileSync(fd);

        return bytes.length > limit ? 'large' : bytes;
    } finally {
        closeSync(fd);
    }
};

const decodeStrict = (bytes: Buffer): string | undefined => {
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
        return undefined;
    }
};

const existingText = (bytes: Buffer, text: string): ExistingText => ({
    kind: 'text',
    bytes,
    text,
    bom: hasBom(bytes),
    eol: eolOf(text),
});

/**
 * What `AGENTS.md` is. Never follows a symlink, and never reads a file that
 * isn't regular or is larger than 100 KiB.
 */
export const inspectAgents = (cwd: string): AgentsState => {
    const path = join(cwd, AGENTS_FILE);
    const existing = existingAt(path);

    if (existing !== 'file') {
        return { kind: existing };
    }

    const bytes = readRegular(path, MAX_AGENTS_BYTES);

    if (bytes === 'other') {
        return { kind: 'other' };
    }

    if (bytes === 'large') {
        return { kind: 'unusable' };
    }

    const text = decodeStrict(bytes);

    return text === undefined
        ? { kind: 'unusable' }
        : existingText(bytes, text);
};

const IMPORTS = new Set(['@AGENTS.md', '@./AGENTS.md']);

/**
 * What `CLAUDE.md` is: whether it already imports `AGENTS.md` on a line of
 * its own. Forge only ever adds a line to its start, so the bytes are kept
 * as they are, whatever their encoding.
 */
export const inspectClaude = (cwd: string): ClaudeState => {
    const path = join(cwd, CLAUDE_FILE);
    const existing = existingAt(path);

    if (existing !== 'file') {
        return { kind: existing };
    }

    const bytes = readRegular(path, Number.MAX_SAFE_INTEGER);

    if (bytes === 'other' || bytes === 'large') {
        return { kind: 'other' };
    }

    const text = new TextDecoder('utf-8').decode(bytes);

    return text.split('\n').some((line) => IMPORTS.has(line.trim()))
        ? { kind: 'imports' }
        : existingText(bytes, text);
};
