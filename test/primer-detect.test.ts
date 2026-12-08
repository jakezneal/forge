import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
    detectDefaults,
    inspectAgents,
    inspectClaude,
} from '../src/tools/primer/detect';
import { cleanupProjects, createProject, tempDir } from './helpers/project';

const posixOnly = test.skipIf(process.platform === 'win32');

afterEach(cleanupProjects);

const demo = {
    name: 'demo-lib',
    description: 'a tiny maths library',
    scripts: { test: 'vitest run', build: 'tsdown' },
    devDependencies: { typescript: '^5.9.0', vitest: '^4.0.0' },
};

describe('detectDefaults (AC4, AC6)', () => {
    test("uses Primer's detection and the package.json description", () => {
        expect(detectDefaults(createProject({ manifest: demo }))).toEqual({
            name: 'demo-lib',
            description: 'a tiny maths library',
            techStack: ['TypeScript', 'Vitest'],
            projectEssentials: [],
            extraStopRules: [],
            baselineCommands: ['pnpm run test'],
            dodCommands: ['pnpm run build'],
        });
    });

    test.each([
        ['blank', '  '],
        ['201 characters', 'x'.repeat(201)],
        ['a number', 42],
        ['a control character', 'a \u001b[31mlibrary'],
    ])('leaves out a description that is %s', (_name, description) => {
        const defaults = detectDefaults(
            createProject({ manifest: { ...demo, description } }),
        );

        expect(defaults).not.toHaveProperty('description');
    });

    test('collapses a multi-line description', () => {
        expect(
            detectDefaults(
                createProject({
                    manifest: {
                        ...demo,
                        description: 'a tiny\n  maths library',
                    },
                }),
            ).description,
        ).toBe('a tiny maths library');
    });

    test('without package.json, the name is the folder name', () => {
        const cwd = tempDir();

        expect(detectDefaults(cwd)).toEqual({
            name: basename(cwd),
            techStack: [],
            projectEssentials: [],
            extraStopRules: [],
            baselineCommands: [],
            dodCommands: [],
        });
    });

    describe('the package.json name is untrusted (R1)', () => {
        const hostile = 'demo\u001b]0;pwned\u0007\u001b[2J';

        test('collapses whitespace in a name', () => {
            expect(
                detectDefaults(
                    createProject({
                        manifest: { ...demo, name: ' demo\n  lib ' },
                    }),
                ).name,
            ).toBe('demo lib');
        });

        test.each([
            ['an escape sequence', hostile],
            ['a bidi override', 'demo\u202Elib'],
            ['201 characters', 'x'.repeat(201)],
        ])('a name with %s falls back to the folder name', (_name, name) => {
            const cwd = createProject({ manifest: { ...demo, name } });

            expect(detectDefaults(cwd).name).toBe(basename(cwd));
        });

        test('falls back to "project" when the folder name fails too', () => {
            const cwd = join(tempDir(), 'x'.repeat(201));

            mkdirSync(cwd);
            writeFileSync(
                join(cwd, 'package.json'),
                JSON.stringify({ ...demo, name: hostile }),
            );

            expect(detectDefaults(cwd).name).toBe('project');
        });

        test('a folder name that fails, without package.json, is "project"', () => {
            const cwd = join(tempDir(), 'x'.repeat(201));

            mkdirSync(cwd);

            expect(detectDefaults(cwd).name).toBe('project');
        });
    });

    test('an invalid package.json is treated as missing', () => {
        const cwd = createProject({
            manifest: false,
            files: { 'package.json': '{ not json' },
        });

        expect(detectDefaults(cwd).name).toBe(basename(cwd));
    });
});

describe('inspectAgents (AC9)', () => {
    test('absent', () => {
        expect(inspectAgents(createProject())).toEqual({ kind: 'absent' });
    });

    test('a regular file', () => {
        const cwd = createProject({ files: { 'AGENTS.md': '# Rules\n' } });

        expect(inspectAgents(cwd)).toEqual({
            kind: 'text',
            bytes: Buffer.from('# Rules\n'),
            text: '# Rules\n',
            bom: false,
            eol: '\n',
        });
    });

    test('a BOM is kept out of the text', () => {
        const cwd = createProject({
            files: { 'AGENTS.md': '\uFEFF# Rules\n' },
        });

        expect(inspectAgents(cwd)).toMatchObject({
            kind: 'text',
            text: '# Rules\n',
            bom: true,
        });
    });

    test('CRLF', () => {
        const cwd = createProject({
            files: { 'AGENTS.md': '# Rules\r\n\r\n- One\r\n' },
        });

        expect(inspectAgents(cwd)).toMatchObject({
            kind: 'text',
            text: '# Rules\r\n\r\n- One\r\n',
            eol: '\r\n',
        });
    });

    posixOnly('a symlink is other', () => {
        const cwd = createProject({ files: { 'CLAUDE.md': '# Rules\n' } });

        symlinkSync('CLAUDE.md', join(cwd, 'AGENTS.md'));

        expect(inspectAgents(cwd)).toEqual({ kind: 'other' });
    });

    posixOnly('a dangling symlink is other', () => {
        const cwd = createProject();

        symlinkSync('missing.md', join(cwd, 'AGENTS.md'));

        expect(inspectAgents(cwd)).toEqual({ kind: 'other' });
    });

    test('a folder is other', () => {
        const cwd = createProject();

        mkdirSync(join(cwd, 'AGENTS.md'));

        expect(inspectAgents(cwd)).toEqual({ kind: 'other' });
    });

    test('100 KiB is usable, one byte more is not', () => {
        const cwd = createProject();

        writeFileSync(join(cwd, 'AGENTS.md'), 'x'.repeat(102_400));
        expect(inspectAgents(cwd).kind).toBe('text');

        writeFileSync(join(cwd, 'AGENTS.md'), 'x'.repeat(102_401));
        expect(inspectAgents(cwd)).toEqual({ kind: 'unusable' });
    });

    test('invalid UTF-8 is unusable', () => {
        const cwd = createProject();

        writeFileSync(
            join(cwd, 'AGENTS.md'),
            Buffer.from([0x23, 0x20, 0xff, 0xfe, 0x0a]),
        );

        expect(inspectAgents(cwd)).toEqual({ kind: 'unusable' });
    });
});

describe('inspectClaude (AC8)', () => {
    test('absent', () => {
        expect(inspectClaude(createProject())).toEqual({ kind: 'absent' });
    });

    test.each([
        ['@AGENTS.md', '@AGENTS.md\n'],
        ['@./AGENTS.md', '# Claude\n\n@./AGENTS.md\n'],
        ['an indented import', 'Notes\n   @AGENTS.md  \r\nMore\r\n'],
        ['an import after a BOM', '\uFEFF@AGENTS.md\n'],
    ])('imports: %s', (_name, contents) => {
        const cwd = createProject({ files: { 'CLAUDE.md': contents } });

        expect(inspectClaude(cwd)).toEqual({ kind: 'imports' });
    });

    test('a file without the import', () => {
        const cwd = createProject({
            files: { 'CLAUDE.md': '\uFEFF# Claude\r\n\r\nSee @AGENTS.md.\r\n' },
        });

        expect(inspectClaude(cwd)).toEqual({
            kind: 'text',
            bytes: Buffer.from('\uFEFF# Claude\r\n\r\nSee @AGENTS.md.\r\n'),
            text: '# Claude\r\n\r\nSee @AGENTS.md.\r\n',
            bom: true,
            eol: '\r\n',
        });
    });

    test('an import of another file is not the import', () => {
        const cwd = createProject({
            files: { 'CLAUDE.md': '@docs/AGENTS.md\n' },
        });

        expect(inspectClaude(cwd).kind).toBe('text');
    });

    posixOnly('a symlink, even to AGENTS.md, is other', () => {
        const cwd = createProject({ files: { 'AGENTS.md': '# Rules\n' } });

        symlinkSync('AGENTS.md', join(cwd, 'CLAUDE.md'));

        expect(inspectClaude(cwd)).toEqual({ kind: 'other' });
    });

    test('a folder is other', () => {
        const cwd = createProject();

        mkdirSync(join(cwd, 'CLAUDE.md'));

        expect(inspectClaude(cwd)).toEqual({ kind: 'other' });
    });

    test('a file that is not UTF-8 keeps its bytes', () => {
        const cwd = createProject();
        const bytes = Buffer.from([0x23, 0x20, 0xff, 0x0a]);

        writeFileSync(join(cwd, 'CLAUDE.md'), bytes);

        expect(inspectClaude(cwd)).toMatchObject({ kind: 'text', bytes });
    });
});
