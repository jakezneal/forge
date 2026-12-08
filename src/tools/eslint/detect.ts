import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { existingAt } from '../../project/files';
import type { Manifest } from '../../project/package-json';
import type { SharedConfig } from './packages';

/** Every flat config file name ESLint 9 looks for in the project root. */
export const FLAT_FILES = [
    'eslint.config.js',
    'eslint.config.mjs',
    'eslint.config.cjs',
    'eslint.config.ts',
    'eslint.config.mts',
    'eslint.config.cts',
];

/** Old-format files ESLint 9 no longer reads. */
export const LEGACY_FILES = [
    '.eslintrc',
    '.eslintrc.js',
    '.eslintrc.cjs',
    '.eslintrc.yaml',
    '.eslintrc.yml',
    '.eslintrc.json',
    '.eslintignore',
];

/** The old-format config key in `package.json`. */
export const LEGACY_KEY = 'eslintConfig';

/** How the `package.json` key is listed among the old-format sources. */
export const LEGACY_KEY_SOURCE = `package.json (${LEGACY_KEY})`;

const SHARED_PATTERN = /@jakezneal\/eslint-config-(basic|vue)(?![\w-])/;
const DEPRECATED_PATTERN = /@jakezneal\/eslint-config(?![\w-])/;

export type ManualReason =
    'multiple' | 'notRegular' | 'deprecatedShared' | 'handWritten';

export type DetectedConfig =
    | { kind: 'none' }
    | { kind: 'already'; source: string; sharedConfig: SharedConfig }
    | { kind: 'manual'; sources: string[]; reason: ManualReason };

const classifyFile = (cwd: string, file: string): DetectedConfig => {
    if (existingAt(join(cwd, file)) !== 'file') {
        return { kind: 'manual', sources: [file], reason: 'notRegular' };
    }

    const text = readFileSync(join(cwd, file), 'utf-8');
    const shared = SHARED_PATTERN.exec(text)?.[1];

    if (shared === 'basic' || shared === 'vue') {
        return {
            kind: 'already',
            source: file,
            sharedConfig: `@jakezneal/eslint-config-${shared}`,
        };
    }

    return {
        kind: 'manual',
        sources: [file],
        reason: DEPRECATED_PATTERN.test(text)
            ? 'deprecatedShared'
            : 'handWritten',
    };
};

/**
 * Finds the flat ESLint config in the project root only, and works out
 * whether Forge can create one, already set one up, or must hand over.
 * Reads files as data and never runs them.
 */
export const detectConfig = (cwd: string): DetectedConfig => {
    const files = FLAT_FILES.filter(
        (file) => existingAt(join(cwd, file)) !== 'absent',
    );
    const [file] = files;

    if (file === undefined) {
        return { kind: 'none' };
    }

    if (files.length > 1) {
        return { kind: 'manual', sources: files, reason: 'multiple' };
    }

    return classifyFile(cwd, file);
};

/** The old-format files and key in the project, in a fixed order. */
export const legacySources = (cwd: string, manifest: Manifest): string[] => [
    ...LEGACY_FILES.filter((file) => existingAt(join(cwd, file)) !== 'absent'),
    ...(Object.hasOwn(manifest, LEGACY_KEY) ? [LEGACY_KEY_SOURCE] : []),
];
