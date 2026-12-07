import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { ForgeError } from '../src/errors';
import {
    readManifest,
    sniffFormat,
    writeManifest,
} from '../src/project/package-json';
import {
    cleanupProjects,
    createProject,
    readText,
    serialiseManifest,
    tempDir,
} from './helpers/project';

afterEach(cleanupProjects);

const manifest = {
    name: 'fixture',
    version: '1.0.0',
    scripts: { build: 'tsc' },
    devDependencies: { zod: '^3' },
};

describe('sniffFormat', () => {
    test.each([
        ['2 spaces', { indent: 2 }, '  ', '\n', true, false],
        ['4 spaces', { indent: 4 }, '    ', '\n', true, false],
        ['tabs', { indent: '\t' }, '\t', '\n', true, false],
        ['CRLF', { crlf: true }, '    ', '\r\n', true, false],
        [
            'no final newline',
            { finalNewline: false },
            '    ',
            '\n',
            false,
            false,
        ],
        ['a BOM', { bom: true }, '    ', '\n', true, true],
    ] as const)(
        'detects %s',
        (_label, options, indent, eol, finalNewline, bom) => {
            expect(sniffFormat(serialiseManifest(manifest, options))).toEqual({
                indent,
                eol,
                finalNewline,
                bom,
            });
        },
    );

    test('defaults to 2 spaces when nothing is indented', () => {
        expect(sniffFormat('{"name":"x"}').indent).toBe('  ');
    });
});

describe('readManifest and writeManifest', () => {
    test.each([
        ['2 spaces', { indent: 2 }],
        ['tabs', { indent: '\t' }],
        ['CRLF', { crlf: true, indent: 2 }],
        ['no final newline', { finalNewline: false }],
        ['a BOM', { bom: true }],
    ] as const)('round-trips %s byte for byte', (_label, options) => {
        const cwd = createProject({ manifest, ...options });
        const before = readText(cwd, 'package.json');
        const { manifest: read, format } = readManifest(cwd);

        writeManifest(cwd, read, format);

        expect(readText(cwd, 'package.json')).toBe(before);
    });

    test('keeps key order and adds new keys at the end', () => {
        const cwd = createProject({ manifest, crlf: true, indent: '\t' });
        const { manifest: read, format } = readManifest(cwd);

        (read.scripts as Record<string, string>).format = 'prettier --write .';
        writeManifest(cwd, read, format);

        expect(readText(cwd, 'package.json')).toBe(
            serialiseManifest(
                {
                    ...manifest,
                    scripts: { build: 'tsc', format: 'prettier --write .' },
                },
                { crlf: true, indent: '\t' },
            ),
        );
    });
});

describe('readManifest problems', () => {
    test('names the directory when package.json is missing', () => {
        const cwd = tempDir();

        expect(() => readManifest(cwd)).toThrow(ForgeError);
        expect(() => readManifest(cwd)).toThrow(
            `No package.json in ${cwd}. Run Forge from the project root.`,
        );
    });

    test('gives the reason when package.json is not a JSON object', () => {
        const cwd = createProject({ manifest: false });

        writeFileSync(join(cwd, 'package.json'), '[]');

        expect(() => readManifest(cwd)).toThrow('not a JSON object');
    });

    test('gives the reason when package.json is invalid JSON', () => {
        const cwd = createProject({ manifest: false });

        writeFileSync(join(cwd, 'package.json'), '{');

        expect(() => readManifest(cwd)).toThrow('not a JSON object');
    });

    test("gives the reason when package.json can't be read", () => {
        const cwd = createProject({ manifest: false });

        mkdirSync(join(cwd, 'package.json'));

        expect(() => readManifest(cwd)).toThrow("can't be read");
    });
});
