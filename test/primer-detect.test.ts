import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { listSkills } from '@jakezneal/primer';
import { afterEach, describe, expect, test } from 'vitest';
import {
    detectDefaults,
    inspectAgents,
    inspectClaude,
    inspectSkills,
    renderBasis,
} from '../src/tools/primer/detect';
import { demoSettings } from './helpers/primer';
import { cleanupProjects, createProject, tempDir } from './helpers/project';

const posixOnly = test.skipIf(process.platform === 'win32');

/** Permission tests: root can search any folder, and Windows has no POSIX modes. */
const posixNotRoot = test.skipIf(
    process.platform === 'win32' || process.getuid?.() === 0,
);

afterEach(cleanupProjects);

const demo = {
    name: 'demo-lib',
    description: 'a tiny maths library',
    scripts: { test: 'vitest run', build: 'tsdown' },
    devDependencies: { typescript: '^5.9.0', vitest: '^4.0.0' },
};

describe('detectDefaults (AC4, AC6)', () => {
    test("uses Primer's detection and the package.json description", () => {
        expect(detectDefaults(createProject({ manifest: demo }))).toEqual(
            demoSettings,
        );
    });

    test('takes the rule sets and tooling config from detection', () => {
        const cwd = createProject({
            manifest: {
                ...demo,
                devDependencies: {
                    ...demo.devDependencies,
                    '@jakezneal/hola': '^1.11.0',
                    vue: '^3.5.0',
                },
            },
            files: { 'tsconfig.json': '{}\n', '.hola.config.js': '' },
        });

        expect(detectDefaults(cwd)).toMatchObject({
            techStack: ['Vue', 'TypeScript', 'Vitest'],
            ruleSets: ['typescript', 'components', 'hola'],
            toolingConfig: ['tsconfig.json', '.hola.config.js'],
        });
    });

    test('finds changesets', () => {
        const cwd = createProject({ manifest: demo });

        mkdirSync(join(cwd, '.changeset'));
        writeFileSync(join(cwd, '.changeset', 'config.json'), '{}\n');

        expect(detectDefaults(cwd)).toMatchObject({
            ruleSets: ['typescript', 'changesets'],
            toolingConfig: ['.changeset/config.json'],
        });
    });

    posixOnly(
        'leaves out tooling config names that fail the item rules',
        () => {
            const cwd = createProject({
                manifest: demo,
                files: {
                    'tsconfig.json': '{}\n',
                    'tsconfig.`x`.json': '{}\n',
                    'tsconfig.\u001b[2J.json': '{}\n',
                },
            });

            expect(detectDefaults(cwd).toolingConfig).toEqual([
                'tsconfig.json',
            ]);
        },
    );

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
            layout: [],
            commands: [],
            projectEssentials: [],
            extraStopRules: [],
            commits: [],
            baselineCommands: [],
            dodCommands: [],
            extraDoneChecks: [],
            ruleSets: [],
            toolingConfig: [],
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

describe('renderBasis', () => {
    test('a make:component script', () => {
        const cwd = createProject({
            manifest: {
                ...demo,
                packageManager: 'pnpm@12.26.0',
                scripts: { 'make:component': 'hola make:component' },
            },
        });

        expect(renderBasis(cwd)).toEqual({
            packageManager: 'pnpm',
            dependencyFiles: ['package.json'],
            holaCommand: 'pnpm run make:component',
            makeComponentScript: true,
        });
    });

    test('no make:component script, or one that is not a string', () => {
        expect(renderBasis(createProject({ manifest: demo }))).toEqual({
            packageManager: 'pnpm',
            dependencyFiles: ['package.json'],
            holaCommand: 'pnpm exec hola make:component',
            makeComponentScript: false,
        });
        expect(
            renderBasis(
                createProject({
                    manifest: { ...demo, scripts: { 'make:component': 1 } },
                    lockfile: false,
                }),
            ),
        ).toMatchObject({
            packageManager: 'npm',
            holaCommand: 'npx @jakezneal/hola make:component',
            makeComponentScript: false,
        });
    });

    test('no package.json, with yarn.lock', () => {
        const cwd = createProject({ manifest: false, lockfile: 'yarn.lock' });

        expect(renderBasis(cwd)).toEqual({
            packageManager: 'yarn',
            dependencyFiles: [],
            holaCommand: 'yarn hola make:component',
            makeComponentScript: false,
        });
    });

    test('go.mod', () => {
        const cwd = createProject({
            manifest: false,
            lockfile: false,
            files: { 'go.mod': '' },
        });

        expect(renderBasis(cwd)).toMatchObject({
            packageManager: 'npm',
            dependencyFiles: ['go.mod'],
        });
    });
});

describe('inspectSkills (AC11, AC13)', () => {
    const names = listSkills();

    test('Primer 0.3.0 has three skills, in name order', () => {
        expect(names).toEqual([
            'component-tests-and-stories',
            'db-migration',
            'make-component',
        ]);
    });

    test('no .claude folder', () => {
        expect(inspectSkills(createProject(), names)).toEqual({
            kind: 'ok',
            present: [],
        });
    });

    test('an empty .claude folder', () => {
        const cwd = createProject();

        mkdirSync(join(cwd, '.claude'));

        expect(inspectSkills(cwd, names)).toEqual({ kind: 'ok', present: [] });
    });

    test('a skill folder, and a file where a skill folder would be', () => {
        const cwd = createProject();

        mkdirSync(join(cwd, '.claude', 'skills', 'make-component'), {
            recursive: true,
        });
        writeFileSync(join(cwd, '.claude', 'skills', 'db-migration'), '');
        mkdirSync(join(cwd, '.claude', 'skills', 'other'));

        expect(inspectSkills(cwd, names)).toEqual({
            kind: 'ok',
            present: ['db-migration', 'make-component'],
        });
    });

    posixOnly('a dangling symlink where a skill folder would be', () => {
        const cwd = createProject();

        mkdirSync(join(cwd, '.claude', 'skills'), { recursive: true });
        symlinkSync('missing', join(cwd, '.claude', 'skills', 'db-migration'));

        expect(inspectSkills(cwd, names)).toEqual({
            kind: 'ok',
            present: ['db-migration'],
        });
    });

    posixOnly('.claude as a symlink to a folder is blocked', () => {
        const cwd = createProject();

        mkdirSync(join(cwd, 'real'));
        symlinkSync('real', join(cwd, '.claude'));

        expect(inspectSkills(cwd, names)).toEqual({ kind: 'blocked' });
    });

    test('.claude as a file is blocked', () => {
        const cwd = createProject({ files: { '.claude': '' } });

        expect(inspectSkills(cwd, names)).toEqual({ kind: 'blocked' });
    });

    test('.claude/skills as a file is blocked', () => {
        const cwd = createProject();

        mkdirSync(join(cwd, '.claude'));
        writeFileSync(join(cwd, '.claude', 'skills'), '');

        expect(inspectSkills(cwd, names)).toEqual({ kind: 'blocked' });
    });

    posixOnly('.claude/skills as a symlink to a folder is blocked', () => {
        const cwd = createProject();

        mkdirSync(join(cwd, '.claude'));
        mkdirSync(join(cwd, 'skills'));
        symlinkSync('../skills', join(cwd, '.claude', 'skills'));

        expect(inspectSkills(cwd, names)).toEqual({ kind: 'blocked' });
    });

    describe('a folder Forge cannot search is blocked (R2)', () => {
        posixNotRoot.each([['.claude'], ['.claude/skills']])('%s', (folder) => {
            const cwd = createProject();
            const locked = join(cwd, ...folder.split('/'));

            mkdirSync(join(cwd, '.claude', 'skills'), { recursive: true });
            chmodSync(locked, 0o000);

            try {
                expect(inspectSkills(cwd, names)).toEqual({ kind: 'blocked' });
            } finally {
                chmodSync(locked, 0o755);
            }
        });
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
