import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { existingAt } from '../../project/files';
import {
    declaredDependencies,
    type Manifest,
} from '../../project/package-json';

/** Every config file name oxlint looks for in the project root. */
export const CONFIG_FILES = [
    '.oxlintrc.json',
    '.oxlintrc.jsonc',
    'oxlint.config.ts',
    'oxlint.config.mts',
];

/** ESLint's flat and old-format config files. `.eslintignore` alone doesn't count. */
export const ESLINT_FILES = [
    'eslint.config.js',
    'eslint.config.mjs',
    'eslint.config.cjs',
    'eslint.config.ts',
    'eslint.config.mts',
    'eslint.config.cts',
    '.eslintrc',
    '.eslintrc.js',
    '.eslintrc.cjs',
    '.eslintrc.yaml',
    '.eslintrc.yml',
    '.eslintrc.json',
];

/** ESLint's old-format config key in `package.json`. */
export const ESLINT_KEY = 'eslintConfig';

/** How the `package.json` key is listed among the ESLint sources. */
export const ESLINT_KEY_SOURCE = `package.json (${ESLINT_KEY})`;

/** How a declared `eslint` is listed among the ESLint sources. */
export const ESLINT_PACKAGE_SOURCE = 'the eslint package';

const SHARED_PATTERN = /@jakezneal\/oxlint-config(?![\w-])/;

export type ManualReason = 'multiple' | 'notRegular' | 'json' | 'handWritten';

export type DetectedConfig =
    | { kind: 'none' }
    | { kind: 'already'; source: string }
    | { kind: 'manual'; sources: string[]; reason: ManualReason };

const classifyFile = (cwd: string, file: string): DetectedConfig => {
    if (existingAt(join(cwd, file)) !== 'file') {
        return { kind: 'manual', sources: [file], reason: 'notRegular' };
    }

    // A JSON config can't import a package, whatever it contains.
    if (file.endsWith('.json') || file.endsWith('.jsonc')) {
        return { kind: 'manual', sources: [file], reason: 'json' };
    }

    return SHARED_PATTERN.test(readFileSync(join(cwd, file), 'utf-8'))
        ? { kind: 'already', source: file }
        : { kind: 'manual', sources: [file], reason: 'handWritten' };
};

/**
 * Finds the oxlint config in the project root only, and works out whether
 * Forge can create one, already set one up, or must hand over. Reads files
 * as data and never imports or runs them.
 */
export const detectConfig = (cwd: string): DetectedConfig => {
    const files = CONFIG_FILES.filter(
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

/** What shows the project uses ESLint, in a fixed order. Forge leaves all of it alone. */
export const eslintSources = (cwd: string, manifest: Manifest): string[] => [
    ...ESLINT_FILES.filter((file) => existingAt(join(cwd, file)) !== 'absent'),
    ...(Object.hasOwn(manifest, ESLINT_KEY) ? [ESLINT_KEY_SOURCE] : []),
    ...(Object.hasOwn(declaredDependencies(manifest), 'eslint')
        ? [ESLINT_PACKAGE_SOURCE]
        : []),
];
