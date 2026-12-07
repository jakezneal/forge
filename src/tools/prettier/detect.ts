import { isRecord } from '@jakezneal/cli-kit';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { existingAt } from '../../project/files';
import type { Manifest } from '../../project/package-json';
import { SHARED_CONFIG } from './render';

const extensions = [
    'json',
    'yaml',
    'yml',
    'json5',
    'toml',
    'js',
    'mjs',
    'cjs',
    'ts',
    'mts',
    'cts',
];

/** Every config file name Prettier 3 looks for in a folder. */
export const CONFIG_FILES = [
    '.prettierrc',
    ...extensions.map((extension) => `.prettierrc.${extension}`),
    ...extensions.map((extension) => `prettier.config.${extension}`),
];

/** Config files that may hold plain JSON, which Forge can migrate. */
const JSON_FILES = new Set(['.prettierrc', '.prettierrc.json']);

export const PACKAGE_SOURCE = 'package.json';

export type ManualReason =
    'multiple' | 'notRegular' | 'handWritten' | 'otherShared' | 'invalid';

export type DetectedConfig =
    | { kind: 'none' }
    | {
          kind: 'data';
          from: { kind: 'file'; file: string } | { kind: 'package' };
          source: string;
          options: Record<string, unknown>;
      }
    | { kind: 'already'; source: string }
    | { kind: 'manual'; sources: string[]; reason: ManualReason };

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
    isRecord(value) && !Array.isArray(value);

const hasValidPlugins = (options: Record<string, unknown>): boolean =>
    !Object.hasOwn(options, 'plugins') ||
    (Array.isArray(options.plugins) &&
        options.plugins.every((plugin) => typeof plugin === 'string'));

/** Classifies a parsed JSON value from a data config source. */
const classifyValue = (
    value: unknown,
    from: { kind: 'file'; file: string } | { kind: 'package' },
    source: string,
): DetectedConfig => {
    if (value === SHARED_CONFIG) {
        return { kind: 'already', source };
    }

    if (typeof value === 'string') {
        return { kind: 'manual', sources: [source], reason: 'otherShared' };
    }

    if (isPlainObject(value) && hasValidPlugins(value)) {
        return { kind: 'data', from, source, options: value };
    }

    return { kind: 'manual', sources: [source], reason: 'invalid' };
};

const classifyFile = (cwd: string, file: string): DetectedConfig => {
    if (existingAt(join(cwd, file)) !== 'file') {
        return { kind: 'manual', sources: [file], reason: 'notRegular' };
    }

    const text = readFileSync(join(cwd, file), 'utf-8');

    if (text.includes(SHARED_CONFIG)) {
        return { kind: 'already', source: file };
    }

    if (!JSON_FILES.has(file)) {
        return { kind: 'manual', sources: [file], reason: 'handWritten' };
    }

    let parsed: unknown;

    try {
        parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch {
        return { kind: 'manual', sources: [file], reason: 'invalid' };
    }

    return classifyValue(parsed, { kind: 'file', file }, file);
};

/**
 * Finds Prettier config sources in the project root only, and works out
 * whether Forge can migrate, should leave alone, or must hand over each one.
 * Reads files as data and never runs them.
 */
export const detectConfig = (
    cwd: string,
    manifest: Manifest,
): DetectedConfig => {
    const files = CONFIG_FILES.filter(
        (file) => existingAt(join(cwd, file)) !== 'absent',
    );
    const inPackage = Object.hasOwn(manifest, 'prettier');
    const sources = [...(inPackage ? [PACKAGE_SOURCE] : []), ...files];

    if (sources.length === 0) {
        return { kind: 'none' };
    }

    if (sources.length > 1) {
        return { kind: 'manual', sources, reason: 'multiple' };
    }

    const [file] = files;

    return file === undefined
        ? classifyValue(manifest.prettier, { kind: 'package' }, PACKAGE_SOURCE)
        : classifyFile(cwd, file);
};
