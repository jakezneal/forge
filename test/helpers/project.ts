import {
    lstatSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    realpathSync,
    rmSync,
    utimesSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface ManifestFormatOptions {
    indent?: string | number;
    crlf?: boolean;
    bom?: boolean;
    finalNewline?: boolean;
}

export interface ProjectOptions extends ManifestFormatOptions {
    manifest?: Record<string, unknown> | false;
    lockfile?: string | false;
    files?: Record<string, string>;
}

const roots: string[] = [];

export const serialiseManifest = (
    manifest: Record<string, unknown>,
    {
        indent = 4,
        crlf = false,
        bom = false,
        finalNewline = true,
    }: ManifestFormatOptions = {},
): string => {
    const eol = crlf ? '\r\n' : '\n';
    const body = JSON.stringify(manifest, null, indent).replace(/\n/g, eol);

    return `${bom ? '\uFEFF' : ''}${body}${finalNewline ? eol : ''}`;
};

export const tempDir = (prefix = 'forge-test-'): string => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));

    roots.push(dir);

    return dir;
};

export const createProject = ({
    manifest = { name: 'fixture', version: '1.0.0' },
    lockfile = 'pnpm-lock.yaml',
    files = {},
    ...format
}: ProjectOptions = {}): string => {
    const dir = tempDir();

    if (manifest) {
        writeFileSync(
            join(dir, 'package.json'),
            serialiseManifest(manifest, format),
        );
    }

    if (lockfile) {
        writeFileSync(join(dir, lockfile), '');
    }

    for (const [name, contents] of Object.entries(files)) {
        writeFileSync(join(dir, name), contents);
    }

    return dir;
};

export const readText = (dir: string, name: string): string =>
    readFileSync(join(dir, name), 'utf-8');

export const readJson = (dir: string, name: string): Record<string, unknown> =>
    JSON.parse(readText(dir, name).replace(/^\uFEFF/, '')) as Record<
        string,
        unknown
    >;

export const listFiles = (dir: string): string[] => readdirSync(dir).sort();

/** Snapshot every top-level entry's bytes (or link/dir marker) for equality checks. */
export const snapshot = (dir: string): Record<string, string> =>
    Object.fromEntries(
        listFiles(dir).map((name) => {
            const stats = lstatSync(join(dir, name));

            if (stats.isSymbolicLink()) {
                return [name, '<symlink>'];
            }

            if (stats.isDirectory()) {
                return [name, '<dir>'];
            }

            return [name, readFileSync(join(dir, name)).toString('base64')];
        }),
    );

const past = new Date('2000-01-01T00:00:00Z');

/** Set a file's times to the past, so any later write shows up in its mtime. */
export const ageFile = (dir: string, name: string): void => {
    utimesSync(join(dir, name), past, past);
};

export const mtimeOf = (dir: string, name: string): number =>
    lstatSync(join(dir, name)).mtimeMs;

export const modeOf = (dir: string, name: string): number =>
    lstatSync(join(dir, name)).mode & 0o7777;

export const cleanupProjects = (): void => {
    for (const dir of roots.splice(0)) {
        rmSync(dir, { recursive: true, force: true });
    }
};
