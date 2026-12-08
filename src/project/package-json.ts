import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    PackageJsonProblem,
    packageJsonProblemReasons,
    readDependencies,
    readPackageJson,
} from '@jakezneal/cli-kit';
import { ForgeError } from '../errors';
import { replaceFile } from './files';

export type Manifest = Record<string, unknown>;

export interface ManifestFormat {
    indent: string;
    eol: '\n' | '\r\n';
    finalNewline: boolean;
    bom: boolean;
}

export interface ReadManifest {
    manifest: Manifest;
    format: ManifestFormat;
}

const BOM = '\uFEFF';

export const sniffFormat = (text: string): ManifestFormat => {
    const indent = /^([ \t]+)\S/m.exec(text)?.[1] ?? '  ';

    return {
        indent,
        eol: text.includes('\r\n') ? '\r\n' : '\n',
        finalNewline: text.endsWith('\n'),
        bom: text.startsWith(BOM),
    };
};

const problemError = (
    cwd: string,
    problem: keyof typeof packageJsonProblemReasons,
): ForgeError =>
    problem === PackageJsonProblem.missing
        ? new ForgeError(
              `No package.json in ${cwd}. Run Forge from the project root.`,
          )
        : new ForgeError(
              `Forge can't use package.json in ${cwd} (${packageJsonProblemReasons[problem]}).`,
          );

export const readManifest = (cwd: string): ReadManifest => {
    const result = readPackageJson(cwd);

    if ('problem' in result) {
        throw problemError(cwd, result.problem);
    }

    let text: string;

    try {
        text = readFileSync(join(cwd, 'package.json'), 'utf-8');
    } catch {
        throw problemError(cwd, PackageJsonProblem.unreadable);
    }

    return { manifest: result.manifest, format: sniffFormat(text) };
};

export const serialiseManifest = (
    manifest: Manifest,
    format: ManifestFormat,
): string =>
    `${format.bom ? BOM : ''}${JSON.stringify(manifest, null, format.indent).replace(/\n/g, format.eol)}${format.finalNewline ? format.eol : ''}`;

/** Writes package.json in its original format. Only replaces a regular file. */
export const writeManifest = (
    cwd: string,
    manifest: Manifest,
    format: ManifestFormat,
): void => {
    replaceFile(join(cwd, 'package.json'), serialiseManifest(manifest, format));
};

export const declaredDependencies = readDependencies;
