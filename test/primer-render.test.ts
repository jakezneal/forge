import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { listSkills } from '@jakezneal/primer';
import { afterEach, describe, expect, test } from 'vitest';
import { ForgeError } from '../src/errors';
import { renderBasis, type RenderBasis } from '../src/tools/primer/detect';
import { renderPrimer } from '../src/tools/primer/render';
import type { PrimerSettings } from '../src/tools/primer/settings';
import { demoSettings, primeInCopy, treeOf } from './helpers/primer';
import { cleanupProjects, createProject, tempDir } from './helpers/project';

afterEach(cleanupProjects);

const settings: PrimerSettings = {
    ...demoSettings,
    projectEssentials: ['Keep the public API small.'],
    extraStopRules: ['Change the public API.'],
    baselineCommands: ['pnpm run typecheck', 'pnpm run test'],
};

const demo = {
    name: 'demo-lib',
    description: 'a tiny maths library',
    scripts: { test: 'vitest run', build: 'tsdown' },
    devDependencies: { typescript: '^5.9.0', vitest: '^4.0.0' },
};

const pnpmBasis: RenderBasis = {
    packageManager: 'pnpm',
    dependencyFiles: ['package.json'],
    holaCommand: 'pnpm exec hola make:component',
    makeComponentScript: false,
};

const holaSettings: PrimerSettings = { ...settings, ruleSets: ['hola'] };

const holaLine = (command: string): string =>
    `- Scaffold new components with Hola, never by hand: \`${command} <path>/<Name> --skip-confirmation\`.`;

/** Forge's render for the project, and what prime() writes in a copy of it. */
const both = async (cwd: string, context: PrimerSettings) => {
    const rendered = await renderPrimer(context, { basis: renderBasis(cwd) });
    const copy = await primeInCopy(cwd, { ...context });

    return {
        rendered,
        primed: readFileSync(join(copy, 'AGENTS.md'), 'utf-8'),
    };
};

describe('renderPrimer (AC2)', () => {
    test('matches what prime() writes in a copy of the demo fixture, byte for byte', async () => {
        const cwd = createProject({ manifest: demo });
        const { rendered, primed } = await both(cwd, demoSettings);

        expect(rendered).toEqual({
            agentsMd: primed,
            claudeMd: '@AGENTS.md\n',
            skills: [],
        });
        expect(rendered.agentsMd.split('\n')).toContain(
            '- Add, remove or upgrade a dependency in any `package.json`.',
        );
        expect(rendered.agentsMd.split('\n')).toContain(
            'demo-lib is a tiny maths library: TypeScript, Vitest. These rules apply to every change, by people and AI agents alike. `README.md` has the details.',
        );
    });

    test('renders the new fields as prime() does', async () => {
        const cwd = createProject({ manifest: demo });
        const context: PrimerSettings = {
            ...settings,
            purpose: 'Sets up tools in any codebase.',
            layout: ['`src/`: the code'],
            commands: ['`pnpm play`: runs the CLI from source'],
            writingStyle: 'British English',
            commits: ['Use Conventional Commits.'],
            extraDoneChecks: ['The README documents every new flag.'],
            toolingConfig: ['tsconfig.json'],
        };
        const { rendered, primed } = await both(cwd, context);

        expect(rendered.agentsMd).toBe(primed);
        expect(rendered.agentsMd).toContain('### Codebase');
        expect(rendered.agentsMd).toContain('### Commits');
        expect(rendered.agentsMd).toContain(
            '- Change tooling config: `tsconfig.json`.',
        );
    });
});

describe('the Hola line and the dependency rule match the project (AC3)', () => {
    test('pnpm with a make:component script', async () => {
        const cwd = createProject({
            manifest: {
                ...demo,
                packageManager: 'pnpm@12.26.0',
                scripts: {
                    ...demo.scripts,
                    'make:component': 'hola make:component',
                },
                devDependencies: {
                    ...demo.devDependencies,
                    '@jakezneal/hola': '^1.11.0',
                    vue: '^3.5.0',
                },
            },
        });
        const { rendered, primed } = await both(cwd, {
            ...settings,
            ruleSets: ['typescript', 'components', 'hola'],
        });

        expect(rendered.agentsMd).toBe(primed);
        expect(rendered.agentsMd.split('\n')).toContain(
            holaLine('pnpm run make:component'),
        );
    });

    test('npm with a make:component script', async () => {
        const cwd = createProject({
            manifest: {
                ...demo,
                scripts: { 'make:component': 'hola make:component' },
            },
            lockfile: false,
        });
        const { rendered, primed } = await both(cwd, holaSettings);

        expect(rendered.agentsMd).toBe(primed);
        expect(rendered.agentsMd.split('\n')).toContain(
            holaLine('npm run make:component --'),
        );
    });

    test('no package.json, with yarn.lock', async () => {
        const cwd = createProject({ manifest: false, lockfile: 'yarn.lock' });
        const { rendered, primed } = await both(cwd, holaSettings);

        expect(rendered.agentsMd).toBe(primed);
        expect(rendered.agentsMd.split('\n')).toContain(
            holaLine('yarn hola make:component'),
        );
        expect(rendered.agentsMd.split('\n')).toContain(
            '- Add, remove or upgrade a dependency.',
        );
    });

    test('an empty go.mod and no package.json', async () => {
        const cwd = createProject({
            manifest: false,
            lockfile: false,
            files: { 'go.mod': '' },
        });
        const { rendered, primed } = await both(cwd, holaSettings);

        expect(rendered.agentsMd).toBe(primed);
        expect(rendered.agentsMd.split('\n')).toContain(
            '- Add, remove or upgrade a dependency in `go.mod`.',
        );
        expect(rendered.agentsMd.split('\n')).toContain(
            holaLine('npx @jakezneal/hola make:component'),
        );
    });

    test.each([
        ['bun.lockb', 'bunx @jakezneal/hola make:component'],
        ['pnpm-lock.yaml', 'pnpm exec hola make:component'],
    ])('no package.json, with %s', async (lockfile, command) => {
        const cwd = createProject({ manifest: false, lockfile });
        const { rendered, primed } = await both(cwd, holaSettings);

        expect(rendered.agentsMd).toBe(primed);
        expect(rendered.agentsMd.split('\n')).toContain(holaLine(command));
    });

    test('an invalid package.json still counts as a dependency file', async () => {
        const cwd = createProject({
            manifest: false,
            lockfile: 'yarn.lock',
            files: { 'package.json': '{ nope' },
        });
        const { rendered, primed } = await both(cwd, holaSettings);

        expect(rendered.agentsMd).toBe(primed);
        expect(rendered.agentsMd).toContain('in any `package.json`');
    });
});

describe('skills (AC12)', () => {
    test("every skill's tree equals what prime() installs in an empty folder", async () => {
        const names = listSkills();
        const { skills } = await renderPrimer(settings, {
            basis: pnpmBasis,
            skills: names,
        });
        const copy = await primeInCopy(tempDir(), {
            ...settings,
            skills: names,
        });

        expect(skills.map((tree) => tree.name)).toEqual(names);

        for (const tree of skills) {
            expect(tree.files).toEqual(
                treeOf(join(copy, '.claude', 'skills', tree.name)),
            );
        }

        expect(
            skills
                .find((tree) => tree.name === 'db-migration')
                ?.files.map((file) => file.path),
        ).toEqual([
            'SKILL.md',
            'references/drizzle.md',
            'references/prisma.md',
        ]);
    });

    test('renders only the skills asked for', async () => {
        const { skills } = await renderPrimer(settings, {
            basis: pnpmBasis,
            skills: ['make-component'],
        });

        expect(skills.map((tree) => tree.name)).toEqual(['make-component']);
    });
});

describe('the temp folder (AC5)', () => {
    test('is removed after a render, with skills', async () => {
        const root = tempDir('forge-root-');

        await renderPrimer(
            settings,
            { basis: pnpmBasis, skills: listSkills() },
            root,
        );

        expect(readdirSync(root)).toEqual([]);
    });

    test("turns Primer's context error into a ForgeError and still cleans up", async () => {
        const root = tempDir('forge-root-');

        await expect(
            renderPrimer(
                { ...settings, techStack: [] },
                { basis: pnpmBasis },
                root,
            ),
        ).rejects.toThrow(
            new ForgeError(
                'Primer couldn\'t use the context: techStack is empty: pass --stack or set "techStack" in the context',
            ),
        );
        expect(readdirSync(root)).toEqual([]);
    });

    test('joins several problems with semicolons', async () => {
        await expect(
            renderPrimer(
                {
                    ...settings,
                    description: 'two\nlines',
                    name: '',
                },
                { basis: pnpmBasis },
            ),
        ).rejects.toThrow(
            new ForgeError(
                'Primer couldn\'t use the context: "name" must not be empty; "description" must be a single line',
            ),
        );
    });

    test.each<[string, Partial<RenderBasis>, string]>([
        [
            'dependency file list',
            { dependencyFiles: ['go.mod', 'package.json'] },
            'dependency file list',
        ],
        [
            'Hola command',
            { holaCommand: 'pnpm run make:component' },
            'Hola command',
        ],
    ])(
        'a basis the stand-ins cannot reproduce stops (%s) and cleans up (AC4)',
        async (_name, change, difference) => {
            const root = tempDir('forge-root-');

            await expect(
                renderPrimer(
                    settings,
                    { basis: { ...pnpmBasis, ...change } },
                    root,
                ),
            ).rejects.toThrow(
                new ForgeError(
                    `Forge couldn't render Primer's files for this project (Primer detected a different ${difference}). Nothing was changed.`,
                ),
            );
            expect(readdirSync(root)).toEqual([]);
        },
    );
});
