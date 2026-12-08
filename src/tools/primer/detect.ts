import {
    closeSync,
    constants,
    fstatSync,
    openSync,
    readFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import { readPackageJson } from '@jakezneal/cli-kit';
import { detectContext } from '@jakezneal/primer';
import { existingAt } from '../../project/files';
import { normaliseText, textProblem, type PrimerDefaults } from './settings';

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
 * essentials and commands), plus the `package.json` description when it
 * passes the text rules. Never stops on a missing or invalid `package.json`.
 *
 * The name comes from the repository, so it's untrusted: it's normalised and
 * must pass the text rules, or the folder name is used, or `project`. So no
 * control character in it reaches the terminal or Claude Code's prompt.
 */
export const detectDefaults = (cwd: string): PrimerDefaults => {
    const detected = detectContext(cwd);
    const result = readPackageJson(cwd);
    const raw = 'manifest' in result ? result.manifest.description : undefined;
    const description = usableText(raw);

    return {
        name:
            usableText(detected.name) ??
            usableText(basename(cwd)) ??
            FALLBACK_NAME,
        ...(description === undefined ? {} : { description }),
        techStack: detected.techStack,
        projectEssentials: detected.projectEssentials,
        extraStopRules: [],
        baselineCommands: detected.baselineCommands,
        dodCommands: detected.dodCommands,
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
