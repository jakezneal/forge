import { spawnSync } from 'node:child_process';
import {
    chmodSync,
    existsSync,
    mkdirSync,
    readFileSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test } from 'vitest';
import { claudeCalls, fakeClaude } from './helpers/claude';
import {
    ageFile,
    cleanupProjects,
    createProject,
    mtimeOf,
    readJson,
    readText,
    snapshot,
    tempDir,
} from './helpers/project';
import { deepSnapshot, installedShieldVersion } from './helpers/shield';

const posixOnly = test.skipIf(process.platform === 'win32');

const jitiCli = join(
    dirname(createRequire(import.meta.url).resolve('jiti/package.json')),
    'lib',
    'jiti-cli.mjs',
);

const entry = fileURLToPath(new URL('../src/cli.ts', import.meta.url));

const forgeVersion = (
    JSON.parse(
        readFileSync(new URL('../package.json', import.meta.url), 'utf-8'),
    ) as { version: string }
).version;

/**
 * A stand-in package manager: logs its arguments and, like a real one, adds
 * the packages to devDependencies, with the range given after the last `@`
 * (or `^3.0.0` without one). Exits with FAKE_PM_EXIT when that is set.
 */
const fakePackageManager = `#!/usr/bin/env node
const { appendFileSync, readFileSync, writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
appendFileSync(process.env.FAKE_PM_LOG, JSON.stringify(args) + '\\n');
if (process.env.FAKE_PM_EXIT) process.exit(Number(process.env.FAKE_PM_EXIT));
const manifest = JSON.parse(readFileSync('package.json', 'utf-8'));
manifest.devDependencies = manifest.devDependencies || {};
for (const spec of args.slice(1).filter((arg) => !arg.startsWith('-'))) {
    const at = spec.lastIndexOf('@');
    if (at > 0) {
        manifest.devDependencies[spec.slice(0, at)] = spec.slice(at + 1);
    } else {
        manifest.devDependencies[spec] = '^3.0.0';
    }
}
writeFileSync('package.json', JSON.stringify(manifest, null, 2) + '\\n');
`;

interface Fake {
    bin: string;
    log: string;
}

const fakeBin = (): Fake => {
    const bin = tempDir('forge-bin-');

    for (const name of ['pnpm', 'npm']) {
        writeFileSync(join(bin, name), fakePackageManager);
        chmodSync(join(bin, name), 0o755);
    }

    return { bin, log: join(bin, 'calls.log') };
};

const calls = (fake: Fake): string[][] =>
    existsSync(fake.log)
        ? readFileSync(fake.log, 'utf-8')
              .trim()
              .split('\n')
              .map((line) => JSON.parse(line) as string[])
        : [];

const run = (
    cwd: string,
    args: string[],
    {
        fake = fakeBin(),
        env: extra = {},
    }: { fake?: Fake; env?: Record<string, string> } = {},
): { status: number | null; output: string; fake: Fake } => {
    const env: NodeJS.ProcessEnv = { ...process.env };

    delete env.NODE_ENV;
    delete env.TEST;

    const result = spawnSync(process.execPath, [jitiCli, entry, ...args], {
        cwd,
        env: {
            ...env,
            ...extra,
            NO_COLOR: '1',
            FAKE_PM_LOG: fake.log,
            PATH: `${fake.bin}${delimiter}${env.PATH ?? ''}`,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        encoding: 'utf-8',
    });

    return {
        status: result.status,
        output: `${result.stdout}${result.stderr}`,
        fake,
    };
};

afterEach(cleanupProjects);

describe('help and version (AC1)', () => {
    posixOnly('forge --help lists the add command', () => {
        const { status, output } = run(createProject(), ['--help']);

        expect(status).toBe(0);
        expect(output).toContain('add');
    });

    posixOnly('forge add --help lists prettier and the flags', () => {
        const { status, output } = run(createProject(), ['add', '--help']);

        expect(status).toBe(0);
        expect(output).toContain('prettier');
        expect(output).toContain('--yes');
        expect(output).toContain('--force');
    });

    posixOnly("forge --version prints Forge's version", () => {
        const { status, output } = run(createProject(), ['--version']);

        expect(status).toBe(0);
        expect(output.trim()).toBe(forgeVersion);
    });
});

describe('tool names (AC2)', () => {
    posixOnly('an unknown tool exits 1 and changes nothing', () => {
        const cwd = createProject();
        const before = snapshot(cwd);
        const { status, output, fake } = run(cwd, ['add', 'nope', '--yes']);

        expect(status).toBe(1);
        expect(output).toContain(
            'Unknown tool "nope". Available: prettier, oxlint, hola, primer, shield.',
        );
        expect(snapshot(cwd)).toEqual(before);
        expect(calls(fake)).toEqual([]);
    });

    posixOnly('an unknown tool after a known one runs nothing', () => {
        const cwd = createProject();
        const before = snapshot(cwd);
        const { status, fake } = run(cwd, ['add', 'prettier', 'nope', '--yes']);

        expect(status).toBe(1);
        expect(snapshot(cwd)).toEqual(before);
        expect(calls(fake)).toEqual([]);
    });

    posixOnly('a repeated tool runs once', () => {
        const cwd = createProject();
        const { status, fake } = run(cwd, [
            'add',
            'prettier',
            'prettier',
            '--yes',
        ]);

        expect(status).toBe(0);
        expect(calls(fake)).toHaveLength(1);
    });
});

describe('package.json problems (AC3)', () => {
    posixOnly('stops without package.json and creates nothing', () => {
        const cwd = tempDir();
        const { status, output, fake } = run(cwd, ['add', 'prettier', '--yes']);

        expect(status).toBe(1);
        expect(output).toContain(
            `No package.json in ${cwd}. Run Forge from the project root.`,
        );
        expect(snapshot(cwd)).toEqual({});
        expect(calls(fake)).toEqual([]);
    });

    posixOnly('stops on a package.json that is not an object', () => {
        const cwd = createProject({
            manifest: false,
            files: { 'package.json': '[]' },
        });
        const before = snapshot(cwd);
        const { status, output } = run(cwd, ['add', 'prettier', '--yes']);

        expect(status).toBe(1);
        expect(output).toContain('not a JSON object');
        expect(snapshot(cwd)).toEqual(before);
    });
});

describe('forge add prettier --yes', () => {
    posixOnly('sets up a fresh project (AC4)', () => {
        const cwd = createProject();
        const { status, output, fake } = run(cwd, ['add', 'prettier', '--yes']);

        expect(status).toBe(0);
        expect(calls(fake)).toEqual([
            [
                'add',
                '--save-dev',
                'prettier',
                '@jakezneal/prettier-config',
                'prettier-plugin-packagejson',
                '@ianvs/prettier-plugin-sort-imports',
            ],
        ]);
        expect(readText(cwd, 'prettier.config.mjs')).toContain(
            '...sharedConfig,',
        );
        expect(readText(cwd, '.prettierignore')).toContain('# Lockfiles');
        expect(readJson(cwd, 'package.json').scripts).toEqual({
            format: 'prettier --write .',
            'format:check': 'prettier --check .',
        });
        expect(output).toContain('Created prettier.config.mjs');
    });

    posixOnly('adds the Tailwind plugin last in a Tailwind project', () => {
        const cwd = createProject({
            manifest: { devDependencies: { tailwindcss: '^4' } },
        });
        const { status, fake } = run(cwd, ['add', 'prettier', '--yes']);

        expect(status).toBe(0);
        expect(calls(fake)).toEqual([
            [
                'add',
                '--save-dev',
                'prettier',
                '@jakezneal/prettier-config',
                'prettier-plugin-packagejson',
                '@ianvs/prettier-plugin-sort-imports',
                'prettier-plugin-tailwindcss',
            ],
        ]);
        expect(readText(cwd, 'prettier.config.mjs')).toContain(
            "        'prettier-plugin-tailwindcss',\n    ],\n",
        );
    });

    posixOnly('appends to an existing .prettierignore (AC9)', () => {
        const cwd = createProject({
            files: { '.prettierignore': 'yarn.lock\nbun.lock\nbun.lockb\n' },
        });
        const { status, output } = run(cwd, ['add', 'prettier', '--yes']);

        expect(status).toBe(0);
        expect(output).toContain(
            'Added to .prettierignore: package-lock.json, pnpm-lock.yaml',
        );
    });

    posixOnly('reports a second run as already set up (AC14)', () => {
        const cwd = createProject();

        run(cwd, ['add', 'prettier', '--yes']);

        const before = snapshot(cwd);
        const { status, output, fake } = run(cwd, ['add', 'prettier', '--yes']);

        expect(status).toBe(0);
        expect(output).toContain('Prettier is already set up');
        expect(calls(fake)).toEqual([]);
        expect(snapshot(cwd)).toEqual(before);
    });

    posixOnly('writes nothing when the install fails (AC16)', () => {
        const cwd = createProject();
        const before = snapshot(cwd);
        const { status, output } = run(cwd, ['add', 'prettier', '--yes'], {
            env: { FAKE_PM_EXIT: '1' },
        });

        expect(status).toBe(1);
        expect(output).toContain(
            'Install failed. Run it yourself, then re-run Forge: pnpm add --save-dev prettier @jakezneal/prettier-config prettier-plugin-packagejson @ianvs/prettier-plugin-sort-imports',
        );
        expect(snapshot(cwd)).toEqual(before);
    });

    posixOnly('needs --force to delete a migrated config (AC10)', () => {
        const cwd = createProject({
            files: { '.prettierrc.json': '{"semi": false}' },
        });
        const before = snapshot(cwd);
        const { status, output, fake } = run(cwd, ['add', 'prettier', '--yes']);

        expect(status).toBe(1);
        expect(output).toContain(
            'Deleting .prettierrc.json needs your OK. Re-run with --force to allow it.',
        );
        expect(snapshot(cwd)).toEqual(before);
        expect(calls(fake)).toEqual([]);
    });

    posixOnly('migrates with --yes --force (AC10)', () => {
        const cwd = createProject({
            files: { '.prettierrc.json': '{"semi": false}' },
        });
        const { status, output } = run(cwd, ['add', 'prettier', '-y', '-f']);

        expect(status).toBe(0);
        expect(output).toContain(
            'Kept these options from .prettierrc.json as overrides: semi.',
        );
        expect(existsSync(join(cwd, '.prettierrc.json'))).toBe(false);
    });
});

describe('without a terminal (AC17)', () => {
    posixOnly('exits 1, says to pass --yes and changes nothing', () => {
        const cwd = createProject();
        const before = snapshot(cwd);
        const { status, output, fake } = run(cwd, ['add', 'prettier']);

        expect(status).toBe(1);
        expect(output).toContain(
            'Forge needs a terminal to confirm changes. Pass --yes to apply them without asking.',
        );
        expect(snapshot(cwd)).toEqual(before);
        expect(calls(fake)).toEqual([]);
    });

    // AC17 applies only when there are changes to confirm (user decision on R1).
    posixOnly('exits 0 when there is nothing to confirm', () => {
        const cwd = createProject();

        run(cwd, ['add', 'prettier', '--yes']);

        const before = snapshot(cwd);
        const { status, output, fake } = run(cwd, ['add', 'prettier']);

        expect(status).toBe(0);
        expect(output).toContain('Prettier is already set up');
        expect(output).not.toContain('Forge needs a terminal');
        expect(snapshot(cwd)).toEqual(before);
        expect(calls(fake)).toEqual([]);
    });
});

describe('forge add oxlint', () => {
    const shared = '@jakezneal/oxlint-config';
    const esm = { type: 'module' };
    const oxlintInstall = [
        'add',
        '--save-dev',
        'oxlint@~1.97.0',
        `${shared}@^0.2.0`,
    ];
    const replaced = `Unknown tool "eslint". Available: prettier, oxlint, hola, primer, shield. Forge sets up oxlint instead of ESLint now.`;

    posixOnly('forge add --help lists oxlint and not eslint (AC1)', () => {
        const { status, output } = run(createProject(), ['add', '--help']);

        expect(status).toBe(0);
        expect(output).toContain('prettier, oxlint, hola, primer');
        expect(output).not.toContain('eslint');
    });

    posixOnly.each([[['eslint']], [['prettier', 'eslint']]])(
        'forge add %j says oxlint replaced ESLint (AC2)',
        (tools) => {
            const cwd = createProject({ manifest: esm });
            const before = snapshot(cwd);
            const { status, output, fake } = run(cwd, [
                'add',
                ...tools,
                '--yes',
            ]);

            expect(status).toBe(1);
            expect(output).toContain(replaced);
            expect(calls(fake)).toEqual([]);
            expect(snapshot(cwd)).toEqual(before);
        },
    );

    posixOnly(
        'runs Prettier before oxlint, whatever the order given (AC3)',
        () => {
            const cwd = createProject({ manifest: esm });
            const { status, fake } = run(cwd, [
                'add',
                'oxlint',
                'prettier',
                'oxlint',
                '--yes',
            ]);
            const logged = calls(fake);

            expect(status).toBe(0);
            expect(logged).toHaveLength(2);
            expect(logged[0]).toContain('prettier');
            expect(logged[1]).toEqual(oxlintInstall);
        },
    );

    posixOnly("doesn't run oxlint when Prettier stops (AC3)", () => {
        const cwd = createProject({
            manifest: { ...esm, devDependencies: { prettier: '^2.0.0' } },
        });
        const before = snapshot(cwd);
        const { status, output, fake } = run(cwd, [
            'add',
            'oxlint',
            'prettier',
            '--yes',
        ]);

        expect(status).toBe(1);
        expect(output).toContain('Prettier 2.0.0 is installed.');
        expect(calls(fake)).toEqual([]);
        expect(snapshot(cwd)).toEqual(before);
    });

    posixOnly('sets up a fresh project (AC4)', () => {
        const cwd = createProject({ manifest: esm });
        const { status, output, fake } = run(cwd, ['add', 'oxlint', '--yes']);

        expect(status).toBe(0);
        expect(calls(fake)).toEqual([oxlintInstall]);
        expect(readText(cwd, 'oxlint.config.ts')).toContain(
            '    extends: [config],\n',
        );
        expect(readJson(cwd, 'package.json').scripts).toEqual({
            lint: 'oxlint --deny-warnings',
            'lint:fix': 'oxlint --fix',
        });
        expect(output).toContain('Created oxlint.config.ts');
        expect(output).toContain('Added scripts: lint, lint:fix');
        expect(output).not.toContain('oxlint needs Node');
    });

    posixOnly('stops on oxlint 1.98 with nothing changed (AC8)', () => {
        const cwd = createProject({
            manifest: { ...esm, devDependencies: { oxlint: '^1.98.0' } },
        });
        const before = snapshot(cwd);
        const { status, output, fake } = run(cwd, ['add', 'oxlint', '--yes']);

        expect(status).toBe(1);
        expect(output).toContain(
            "oxlint 1.98.0 is installed. @jakezneal/oxlint-config supports oxlint 1.97 only, so Forge can't set it up here yet.",
        );
        expect(calls(fake)).toEqual([]);
        expect(snapshot(cwd)).toEqual(before);
    });

    posixOnly('without a terminal, exits 1 and changes nothing (AC15)', () => {
        const cwd = createProject({ manifest: esm });
        const before = snapshot(cwd);
        const { status, output, fake } = run(cwd, ['add', 'oxlint']);

        expect(status).toBe(1);
        expect(output).toContain(
            'Forge needs a terminal to confirm changes. Pass --yes to apply them without asking.',
        );
        expect(calls(fake)).toEqual([]);
        expect(snapshot(cwd)).toEqual(before);
    });

    posixOnly('reports a second run as already set up (AC13)', () => {
        const cwd = createProject({ manifest: esm });

        run(cwd, ['add', 'prettier', 'oxlint', '--yes']);

        const before = snapshot(cwd);
        const { status, output, fake } = run(cwd, ['add', 'oxlint']);

        expect(status).toBe(0);
        expect(output).toContain('oxlint is already set up');
        expect(calls(fake)).toEqual([]);
        expect(snapshot(cwd)).toEqual(before);
    });
});

describe('forge add hola', () => {
    const hola = '@jakezneal/hola@^1.11.0';
    const vue = { devDependencies: { vue: '^3.5.0' } };

    posixOnly('forge add --help lists hola (AC1)', () => {
        const { status, output } = run(createProject(), ['add', '--help']);

        expect(status).toBe(0);
        expect(output).toContain('prettier, oxlint, hola');
    });

    posixOnly(
        'runs Prettier before Hola, whatever the order given (AC2)',
        () => {
            const cwd = createProject({ manifest: vue });
            const { status, fake } = run(cwd, [
                'add',
                'hola',
                'prettier',
                '--yes',
            ]);
            const [prettier, holaCall, ...rest] = calls(fake);

            expect(status).toBe(0);
            expect(prettier?.slice(0, 3)).toEqual([
                'add',
                '--save-dev',
                'prettier',
            ]);
            expect(holaCall).toEqual(['add', '--save-dev', hola]);
            expect(rest).toEqual([]);
        },
    );

    posixOnly("doesn't run Hola when Prettier stops (AC2)", () => {
        const cwd = createProject({
            manifest: {
                devDependencies: { vue: '^3.5.0', prettier: '^2.0.0' },
            },
        });
        const before = snapshot(cwd);
        const { status, output, fake } = run(cwd, [
            'add',
            'hola',
            'prettier',
            '--yes',
        ]);

        expect(status).toBe(1);
        expect(output).toContain('Prettier 2.0.0 is installed.');
        expect(calls(fake)).toEqual([]);
        expect(snapshot(cwd)).toEqual(before);
    });

    posixOnly('sets up a fresh project (AC4)', () => {
        const cwd = createProject({ manifest: vue });
        const { status, output, fake } = run(cwd, ['add', 'hola', '--yes']);

        expect(status).toBe(0);
        expect(calls(fake)).toEqual([['add', '--save-dev', hola]]);
        expect(readText(cwd, '.hola.config.js')).toContain(
            "    framework: 'vue',\n};",
        );
        expect(readJson(cwd, 'package.json').scripts).toEqual({
            'make:component': 'hola make:component',
        });
        expect(output).toContain(`Installed with pnpm: ${hola}`);
        expect(output).toContain('Created .hola.config.js');
        expect(output).toContain('Added script: make:component');
        expect(output).toContain(
            'Make a component with: pnpm make:component ui/AppAlert',
        );
    });

    posixOnly('reports a second run as already set up (AC10)', () => {
        const cwd = createProject({ manifest: vue });

        run(cwd, ['add', 'hola', '--yes']);

        const before = snapshot(cwd);
        const { status, output, fake } = run(cwd, ['add', 'hola', '--yes']);

        expect(status).toBe(0);
        expect(output).toContain('Hola is already set up');
        expect(calls(fake)).toEqual([]);
        expect(snapshot(cwd)).toEqual(before);
    });

    posixOnly("stops when it can't tell the framework (AC6)", () => {
        const cwd = createProject({ manifest: {} });
        const before = snapshot(cwd);
        const { status, output, fake } = run(cwd, ['add', 'hola', '--yes']);

        expect(status).toBe(1);
        expect(output).toContain(
            "Forge couldn't tell whether this is a React or Vue project. Run forge add hola without --yes to choose.",
        );
        expect(calls(fake)).toEqual([]);
        expect(snapshot(cwd)).toEqual(before);
    });

    posixOnly('without a terminal, exits 1 before asking (AC11)', () => {
        const cwd = createProject({ manifest: vue });
        const before = snapshot(cwd);
        const { status, output, fake } = run(cwd, ['add', 'hola']);

        expect(status).toBe(1);
        expect(output).toContain(
            'Forge needs a terminal to ask how to set up Hola. Pass --yes to use the detected settings.',
        );
        expect(calls(fake)).toEqual([]);
        expect(snapshot(cwd)).toEqual(before);
    });

    posixOnly(
        'without a terminal and with a config, needs a terminal to confirm (AC11)',
        () => {
            const cwd = createProject({
                manifest: vue,
                files: { '.holarc': '' },
            });
            const before = snapshot(cwd);
            const { status, output, fake } = run(cwd, ['add', 'hola']);

            expect(status).toBe(1);
            expect(output).toContain(
                'Forge needs a terminal to confirm changes. Pass --yes to apply them without asking.',
            );
            expect(output).not.toContain('Forge needs a terminal to ask');
            expect(calls(fake)).toEqual([]);
            expect(snapshot(cwd)).toEqual(before);
        },
    );
});

describe('forge add primer', () => {
    const demo = {
        name: 'demo-lib',
        description: 'a tiny maths library',
        scripts: { test: 'vitest run', build: 'tsdown' },
        devDependencies: { typescript: '^5.9.0', vitest: '^4.0.0' },
    };

    /**
     * Runs Forge with a logging fake `claude` that exits 1 first on PATH, so
     * a test can check Claude Code was never started.
     */
    const runPrimer = (cwd: string, args: string[]) => {
        const fake = fakeBin();
        const claude = fakeClaude(fake.bin);
        const result = run(cwd, args, {
            fake,
            env: { FAKE_CLAUDE_LOG: claude.log, FAKE_CLAUDE_EXIT: '1' },
        });

        return { ...result, claudeCalls: claudeCalls(claude) };
    };

    posixOnly(
        'forge add --help lists primer, and --force is unchanged (AC1, AC3)',
        () => {
            const { status, output } = run(createProject(), ['add', '--help']);

            expect(status).toBe(0);
            expect(output).toContain('prettier, oxlint, hola, primer');
            expect(output).toContain(
                'With --yes, allow deleting an old config after moving its options',
            );
        },
    );

    posixOnly(
        'runs Primer after oxlint, so it sees the lint script (AC2)',
        () => {
            const cwd = createProject({ manifest: demo });
            const { status, output, fake, claudeCalls } = runPrimer(cwd, [
                'add',
                'primer',
                'oxlint',
                '--yes',
            ]);

            expect(status).toBe(0);
            expect(calls(fake)).toHaveLength(1);
            expect(output).toContain('Created oxlint.config.mts');
            expect(output).toContain('Created AGENTS.md');
            expect(output.indexOf('Created oxlint.config.mts')).toBeLessThan(
                output.indexOf('Created AGENTS.md'),
            );
            expect(readText(cwd, 'AGENTS.md')).toContain(
                '1. Capture a baseline before changing anything: `pnpm run lint`, `pnpm run test`.',
            );
            expect(claudeCalls).toEqual([]);
        },
    );

    posixOnly("doesn't run Primer when an earlier tool stops (AC2)", () => {
        const cwd = createProject({
            manifest: {
                ...demo,
                devDependencies: {
                    ...demo.devDependencies,
                    prettier: '^2.0.0',
                },
            },
        });
        const before = snapshot(cwd);
        const { status, output, fake, claudeCalls } = runPrimer(cwd, [
            'add',
            'primer',
            'prettier',
            '--yes',
        ]);

        expect(status).toBe(1);
        expect(output).toContain('Prettier 2.0.0 is installed.');
        expect(output).not.toContain('AGENTS.md');
        expect(calls(fake)).toEqual([]);
        expect(snapshot(cwd)).toEqual(before);
        expect(claudeCalls).toEqual([]);
    });

    posixOnly('sets up a fresh project (AC4)', () => {
        const cwd = createProject({ manifest: demo });
        const manifest = readText(cwd, 'package.json');
        const { status, output, fake, claudeCalls } = runPrimer(cwd, [
            'add',
            'primer',
            '--yes',
        ]);

        expect(status).toBe(0);
        expect(readText(cwd, 'AGENTS.md')).toContain(
            '\ndemo-lib is a tiny maths library: TypeScript, Vitest.',
        );
        expect(readText(cwd, 'CLAUDE.md')).toBe('@AGENTS.md\n');
        expect(readText(cwd, 'package.json')).toBe(manifest);
        expect(output).toContain('Created AGENTS.md');
        expect(output).toContain('Created CLAUDE.md');
        expect(output).not.toContain('skill');
        expect(existsSync(join(cwd, '.claude'))).toBe(false);
        expect(calls(fake)).toEqual([]);
        expect(claudeCalls).toEqual([]);
    });

    posixOnly(
        'after Hola on a React project, names the suggested skills and adds none (AC3, AC14)',
        () => {
            const cwd = createProject({
                manifest: {
                    name: 'demo-app',
                    description: 'a React app',
                    devDependencies: { react: '^19.0.0', typescript: '^5.9.0' },
                },
            });
            const { status, output, claudeCalls } = runPrimer(cwd, [
                'add',
                'hola',
                'primer',
                '--yes',
            ]);

            expect(status).toBe(0);
            expect(readText(cwd, 'AGENTS.md').split('\n')).toContain(
                '- Scaffold new components with Hola, never by hand: `pnpm run make:component <path>/<Name> --skip-confirmation`.',
            );
            expect(output).toContain(
                'Suggested skills for this project: component-tests-and-stories, make-component. Run forge add primer without --yes to add them to .claude/skills.',
            );
            expect(output.indexOf('Created AGENTS.md')).toBeLessThan(
                output.indexOf('Suggested skills for this project'),
            );
            expect(existsSync(join(cwd, '.claude'))).toBe(false);
            expect(claudeCalls).toEqual([]);

            const rerun = runPrimer(cwd, ['add', 'primer', '--yes']);

            expect(rerun.status).toBe(0);
            expect(rerun.output).toContain('Primer is already set up');
            expect(rerun.output).toContain(
                'Suggested skills for this project: component-tests-and-stories, make-component.',
            );
            expect(existsSync(join(cwd, '.claude'))).toBe(false);
        },
    );

    posixOnly('stops without a description (AC5)', () => {
        const cwd = createProject({
            manifest: { ...demo, description: undefined },
        });
        const before = snapshot(cwd);
        const { status, output, fake, claudeCalls } = runPrimer(cwd, [
            'add',
            'primer',
            '--yes',
        ]);

        expect(status).toBe(1);
        expect(output).toContain(
            "Forge couldn't detect what this project is for AGENTS.md (package.json has no usable description). Run forge add primer without --yes to describe it.",
        );
        expect(snapshot(cwd)).toEqual(before);
        expect(calls(fake)).toEqual([]);
        expect(claudeCalls).toEqual([]);
    });

    posixOnly('stops without a tech stack (AC5)', () => {
        const cwd = createProject({
            manifest: { description: 'a tiny maths library' },
        });
        const before = snapshot(cwd);
        const { status, output } = runPrimer(cwd, ['add', 'primer', '--yes']);

        expect(status).toBe(1);
        expect(output).toContain(
            "Forge couldn't detect this project's tech stack for AGENTS.md. Run forge add primer without --yes to describe it.",
        );
        expect(snapshot(cwd)).toEqual(before);
    });

    posixOnly(
        'keeps an existing AGENTS.md, even with --force (AC3, AC7)',
        () => {
            const cwd = createProject({
                manifest: demo,
                files: { 'AGENTS.md': '# Project notes\n' },
            });

            ageFile(cwd, 'AGENTS.md');

            const time = mtimeOf(cwd, 'AGENTS.md');
            const { status, output, claudeCalls } = runPrimer(cwd, [
                'add',
                'primer',
                '--yes',
                '--force',
            ]);

            expect(status).toBe(0);
            expect(readText(cwd, 'AGENTS.md')).toBe('# Project notes\n');
            expect(mtimeOf(cwd, 'AGENTS.md')).toBe(time);
            expect(output).toContain(
                "AGENTS.md already exists, so Forge left it alone. Run forge add primer without --yes to merge Primer's rules into it.",
            );
            expect(output).toContain('Created CLAUDE.md');
            expect(claudeCalls).toEqual([]);
        },
    );

    posixOnly('reports a second run as already set up (AC10)', () => {
        const cwd = createProject({ manifest: demo });

        runPrimer(cwd, ['add', 'primer', '--yes']);

        const before = snapshot(cwd);
        const { status, output, fake, claudeCalls } = runPrimer(cwd, [
            'add',
            'primer',
            '--yes',
        ]);

        expect(status).toBe(0);
        expect(output).toContain('Primer is already set up');
        expect(snapshot(cwd)).toEqual(before);
        expect(calls(fake)).toEqual([]);
        expect(claudeCalls).toEqual([]);
    });

    posixOnly('without a terminal, exits 1 before asking (AC18)', () => {
        const withoutTerminal =
            'Forge needs a terminal to ask how to set up Primer. Pass --yes to use the detected settings.';

        const cases: Record<string, string>[] = [
            {},
            { 'AGENTS.md': '# Project notes\n' },
        ];

        for (const files of cases) {
            const cwd = createProject({ manifest: demo, files });
            const before = snapshot(cwd);
            const { status, output, claudeCalls } = runPrimer(cwd, [
                'add',
                'primer',
            ]);

            expect(status).toBe(1);
            expect(output).toContain(withoutTerminal);
            expect(snapshot(cwd)).toEqual(before);
            expect(claudeCalls).toEqual([]);
        }
    });
});

describe('no tools named', () => {
    const pickWithoutTerminal =
        'Forge needs a terminal to pick tools. Name the tools and pass --yes instead, for example: forge add prettier oxlint --yes';
    const nameTools =
        'Name the tools to set up with --yes, for example: forge add prettier oxlint --yes';

    posixOnly(
        'without a terminal, forge add exits 1 and changes nothing (AC8)',
        () => {
            const cwd = createProject();
            const before = snapshot(cwd);
            const { status, output, fake } = run(cwd, ['add']);

            expect(status).toBe(1);
            expect(output).toContain(pickWithoutTerminal);
            expect(snapshot(cwd)).toEqual(before);
            expect(calls(fake)).toEqual([]);
        },
    );

    posixOnly('--yes without tools exits 1 and changes nothing (AC9)', () => {
        for (const args of [
            ['add', '--yes'],
            ['add', '-y', '-f'],
        ]) {
            const cwd = createProject();
            const before = snapshot(cwd);
            const { status, output, fake } = run(cwd, args);

            expect(status).toBe(1);
            expect(output).toContain(nameTools);
            expect(output).not.toContain('Which tools');
            expect(snapshot(cwd)).toEqual(before);
            expect(calls(fake)).toEqual([]);
        }
    });

    posixOnly('stops before the picker without package.json (AC10)', () => {
        const cwd = tempDir();
        const { status, output, fake } = run(cwd, ['add']);

        expect(status).toBe(1);
        expect(output).toContain(
            `No package.json in ${cwd}. Run Forge from the project root.`,
        );
        expect(output).not.toContain('Which tools');
        expect(output).not.toContain(pickWithoutTerminal);
        expect(snapshot(cwd)).toEqual({});
        expect(calls(fake)).toEqual([]);
    });

    posixOnly(
        'stops before the picker on an unusable package.json (AC10)',
        () => {
            const cwd = createProject({
                manifest: false,
                files: { 'package.json': '[]' },
            });
            const before = snapshot(cwd);
            const { status, output } = run(cwd, ['add']);

            expect(status).toBe(1);
            expect(output).toContain('not a JSON object');
            expect(output).not.toContain('Which tools');
            expect(snapshot(cwd)).toEqual(before);
        },
    );

    posixOnly('bare forge behaves like forge add (AC11)', () => {
        const cases: [string[], string][] = [
            [[], pickWithoutTerminal],
            [['--yes'], nameTools],
        ];

        for (const [args, message] of cases) {
            const cwd = createProject();
            const before = snapshot(cwd);
            const { status, output, fake } = run(cwd, args);

            expect(status).toBe(1);
            expect(output).toContain(message);
            expect(snapshot(cwd)).toEqual(before);
            expect(calls(fake)).toEqual([]);
        }
    });

    posixOnly('forge add --help shows the tools as optional (AC14)', () => {
        const { status, output } = run(createProject(), ['add', '--help']);

        expect(status).toBe(0);
        expect(output).toContain(
            'Tools to set up: prettier, oxlint, hola, primer, shield. Leave out to pick from a list',
        );
        expect(output).toContain('[TOOLS]');
    });
});

describe('forge add shield', () => {
    const next =
        'Next: commit the new files, start a new session in your agent tool, then run /shield-init ($shield-init in Codex).';
    const already =
        'shield is already set up (.agents/shield.manifest exists). To update it, run: forge update shield';
    const engineering = '# roles: architect developer reviewer tester';

    /** The manifest header lines shield wrote (`# tools:` and `# roles:`). */
    const manifestLines = (cwd: string): string[] =>
        readText(cwd, '.agents/shield.manifest').split('\n');

    /** A folder with only the given folders and files (no package.json). */
    const folder = (folders: string[] = []): string => {
        const cwd = tempDir();

        for (const name of folders) {
            mkdirSync(join(cwd, name), { recursive: true });
        }

        return cwd;
    };

    posixOnly('forge add --help lists shield (AC13)', () => {
        const { status, output } = run(createProject(), ['add', '--help']);

        expect(status).toBe(0);
        expect(output).toContain('prettier, oxlint, hola, primer, shield');
    });

    posixOnly(
        'installs engineering for the tools found, with --yes (AC1)',
        () => {
            const cwd = folder(['.claude']);
            const { status, output, fake } = run(cwd, [
                'add',
                'shield',
                '--yes',
            ]);

            expect(status).toBe(0);
            expect(manifestLines(cwd)).toContain('# tools: claude');
            expect(manifestLines(cwd)).toContain(engineering);
            expect(output).toContain(
                `Set up shield ${installedShieldVersion} (`,
            );
            expect(output).toContain(next);
            expect(calls(fake)).toEqual([]);
        },
    );

    posixOnly(
        'sets up all three tools in an empty folder, without package.json (AC11)',
        () => {
            const cwd = folder();
            const { status, output } = run(cwd, ['add', 'shield', '--yes']);

            expect(status).toBe(0);
            expect(manifestLines(cwd)).toContain(
                '# tools: claude codex cursor',
            );
            expect(manifestLines(cwd)).toContain(engineering);
            expect(output).toContain(`Set up shield ${installedShieldVersion}`);
        },
    );

    posixOnly(
        'leaves an existing installation alone, with and without --yes (AC5)',
        () => {
            const cwd = folder(['.claude']);

            expect(run(cwd, ['add', 'shield', '--yes']).status).toBe(0);

            const before = deepSnapshot(cwd);

            for (const args of [
                ['add', 'shield', '--yes'],
                ['add', 'shield'],
            ]) {
                const { status, output } = run(cwd, args);

                expect(status).toBe(0);
                expect(output).toContain(already);
                expect(output).not.toContain('Which shield roles');
                expect(deepSnapshot(cwd)).toEqual(before);
            }
        },
    );

    posixOnly(
        "stops with shield's message when a file is in the way (AC6)",
        () => {
            const cwd = folder(['.claude', '.agents']);

            writeFileSync(join(cwd, '.agents/README.md'), '# Mine\n');

            const before = deepSnapshot(cwd);
            const { status, output } = run(cwd, ['add', 'shield', '--yes']);

            expect(status).toBe(1);
            expect(output).toContain(
                'shield stopped, and nothing was changed:',
            );
            expect(output).toContain('.agents/README.md');
            expect(output).not.toContain('Set up shield');
            expect(deepSnapshot(cwd)).toEqual(before);
        },
    );

    posixOnly(
        'with --force, still never passes it and says how to run shield with it (R5)',
        () => {
            const cwd = folder(['.claude', '.agents']);

            writeFileSync(join(cwd, '.agents/README.md'), '# Mine\n');

            const before = deepSnapshot(cwd);
            const { status, output } = run(cwd, [
                'add',
                'shield',
                '--yes',
                '--force',
            ]);

            expect(status).toBe(1);
            expect(output).toContain('.agents/README.md');
            expect(output).toContain(
                'Forge never passes --force to shield. To let shield back up and replace them, run: npx @jakezneal/shield --here --force',
            );
            expect(deepSnapshot(cwd)).toEqual(before);
        },
    );

    posixOnly(
        'stops when .claude is a symlink, writing nothing anywhere (R1)',
        () => {
            const cwd = folder();
            const elsewhere = tempDir();

            symlinkSync(elsewhere, join(cwd, '.claude'));

            const before = deepSnapshot(cwd);
            const outside = deepSnapshot(elsewhere);
            const { status, output } = run(cwd, ['add', 'shield', '--yes']);

            expect(status).toBe(1);
            expect(output).toContain(
                "Forge won't set up shield through a symlink, and nothing was changed: .claude is a symlink",
            );
            expect(output).not.toContain('Set up shield');
            expect(deepSnapshot(cwd)).toEqual(before);
            expect(deepSnapshot(elsewhere)).toEqual(outside);
        },
    );

    posixOnly(
        'stops when .claude/skills points outside the project, writing nothing anywhere (R7)',
        () => {
            const cwd = folder(['.claude']);
            const elsewhere = tempDir();

            symlinkSync(elsewhere, join(cwd, '.claude/skills'));

            const before = deepSnapshot(cwd);
            const outside = deepSnapshot(elsewhere);
            const { status, output } = run(cwd, ['add', 'shield', '--yes']);

            expect(status).toBe(1);
            expect(output).toContain(
                "Forge won't set up shield through a symlink, and nothing was changed: .claude/skills is a symlink",
            );
            expect(output).not.toContain('Set up shield');
            expect(deepSnapshot(cwd)).toEqual(before);
            expect(deepSnapshot(elsewhere)).toEqual(outside);
        },
    );

    posixOnly(
        'stops when .agents/skills points at .claude/skills, writing nothing (R7)',
        () => {
            const cwd = folder(['.claude/skills', '.codex', '.agents']);

            symlinkSync('../.claude/skills', join(cwd, '.agents/skills'));

            const before = deepSnapshot(cwd);
            const { status, output } = run(cwd, ['add', 'shield', '--yes']);

            expect(status).toBe(1);
            expect(output).toContain(
                "Forge won't set up shield through a symlink, and nothing was changed: .agents/skills is a symlink",
            );
            expect(output).not.toContain('Set up shield');
            expect(deepSnapshot(cwd)).toEqual(before);
        },
    );

    posixOnly('names symlinked shared and tool folders in one run (R8)', () => {
        const cwd = folder(['elsewhere']);

        symlinkSync('elsewhere', join(cwd, '.memory'));
        symlinkSync('elsewhere', join(cwd, '.claude'));

        const { status, output } = run(cwd, ['add', 'shield', '--yes']);

        expect(status).toBe(1);
        expect(output).toContain(
            "Forge won't set up shield through a symlink, and nothing was changed: .memory and .claude are symlinks",
        );
    });

    posixOnly(
        "stops with the symlink refusal, not shield's --force advice, when shield refuses a file behind a symlink (R10)",
        () => {
            const cwd = folder(['.claude']);
            const shared = tempDir();

            mkdirSync(join(shared, 'shield'));
            writeFileSync(join(shared, 'shield/SKILL.md'), 'different\n');
            symlinkSync(shared, join(cwd, '.claude/skills'));

            const before = deepSnapshot(cwd);
            const outside = deepSnapshot(shared);
            const { status, output } = run(cwd, ['add', 'shield', '--yes']);

            expect(status).toBe(1);
            expect(output).toContain(
                "Forge won't set up shield through a symlink, and nothing was changed: .claude/skills is a symlink",
            );
            expect(output).not.toContain('--force');
            expect(output).not.toContain('Set up shield');
            expect(deepSnapshot(cwd)).toEqual(before);
            expect(deepSnapshot(shared)).toEqual(outside);
        },
    );

    describe('stops when shield needs a folder but finds a file (T1)', () => {
        const cases: [string, string[], string][] = [
            ['.codex in an otherwise empty project', [], '.codex'],
            ['.claude', [], '.claude'],
            ['.memory, with a .claude folder', ['.claude'], '.memory'],
        ];

        for (const [name, folders, file] of cases) {
            posixOnly(name, () => {
                const cwd = folder(folders);

                writeFileSync(join(cwd, file), 'x\n');

                const before = deepSnapshot(cwd);
                const { status, output } = run(cwd, ['add', 'shield', '--yes']);

                expect(status).toBe(1);
                expect(output).toContain(
                    `Forge can't set up shield, and nothing was changed: ${file} should be a folder, but it isn't`,
                );
                expect(output).not.toContain('Set up shield');
                expect(deepSnapshot(cwd)).toEqual(before);
            });
        }
    });

    posixOnly("reports shield's warnings on a run that succeeds (R3)", () => {
        const cwd = folder(['.claude']);

        writeFileSync(
            join(cwd, 'AGENTS.md'),
            '# Agents\n\n<!-- shield:start -->\nold\n',
        );

        const { status, output } = run(cwd, ['add', 'shield', '--yes']);

        expect(status).toBe(0);
        expect(output).toContain(`Set up shield ${installedShieldVersion}`);
        expect(output).toContain(
            'AGENTS.md has a shield start marker but no end marker, so it was left alone. Fix the markers and rerun.',
        );
    });

    posixOnly(
        'without a terminal, asks for nothing and changes nothing (AC3)',
        () => {
            const cwd = folder(['.claude']);
            const before = deepSnapshot(cwd);
            const { status, output } = run(cwd, ['add', 'shield']);

            expect(status).toBe(1);
            expect(output).toContain(
                'Forge needs a terminal to ask which shield roles to install. Pass --yes to install the engineering roles.',
            );
            expect(deepSnapshot(cwd)).toEqual(before);
        },
    );

    posixOnly(
        "runs Primer first, then adds shield's section to its AGENTS.md (AC12)",
        () => {
            const demo = {
                name: 'demo-lib',
                description: 'a tiny maths library',
                scripts: { test: 'vitest run', build: 'tsdown' },
                devDependencies: { typescript: '^5.9.0', vitest: '^4.0.0' },
            };
            const fake = fakeBin();
            const claude = fakeClaude(fake.bin);
            const env = { FAKE_CLAUDE_LOG: claude.log, FAKE_CLAUDE_EXIT: '1' };
            const primerOnly = createProject({ manifest: demo });
            const cwd = createProject({ manifest: demo });

            expect(
                run(primerOnly, ['add', 'primer', '--yes'], { fake, env })
                    .status,
            ).toBe(0);

            const { status, output } = run(
                cwd,
                ['add', 'shield', 'primer', '--yes'],
                { fake, env },
            );
            const agents = readText(cwd, 'AGENTS.md');

            expect(status).toBe(0);
            expect(output.indexOf('Created AGENTS.md')).toBeGreaterThan(-1);
            expect(output.indexOf('Created AGENTS.md')).toBeLessThan(
                output.indexOf('Set up shield'),
            );
            expect(agents.startsWith(readText(primerOnly, 'AGENTS.md'))).toBe(
                true,
            );
            expect(agents.split('<!-- shield:start')).toHaveLength(2);
            expect(manifestLines(cwd)).toContain(
                '# tools: claude codex cursor',
            );
            expect(
                readText(cwd, 'CLAUDE.md')
                    .split('\n')
                    .filter((line) => line === '@AGENTS.md'),
            ).toHaveLength(1);
            expect(claudeCalls(claude)).toEqual([]);
        },
    );
});

describe('forge update', () => {
    const update = (cwd: string, args: string[]) =>
        run(cwd, ['update', ...args]);

    /** A folder with only the given folders (no package.json). */
    const folder = (folders: string[] = []): string => {
        const cwd = tempDir();

        for (const name of folders) {
            mkdirSync(join(cwd, name), { recursive: true });
        }

        return cwd;
    };

    /** A folder with shield installed by `forge add shield --yes`. */
    const installedFolder = (): string => {
        const cwd = folder(['.claude']);

        expect(run(cwd, ['add', 'shield', '--yes']).status).toBe(0);

        return cwd;
    };

    /** Sets the version on the manifest's first line. */
    const recordVersion = (cwd: string, version: string): void => {
        const path = join(cwd, '.agents/shield.manifest');
        const [, ...rest] = readFileSync(path, 'utf-8').split('\n');

        writeFileSync(path, [`# shield ${version}`, ...rest].join('\n'));
    };

    posixOnly('forge --help lists the update command (AC1)', () => {
        const { status, output } = run(tempDir(), ['--help']);

        expect(status).toBe(0);
        expect(output).toContain('update');
        expect(output).toContain(
            'Update tools Forge set up earlier to the versions this Forge includes',
        );
    });

    posixOnly('forge update --help lists --yes and no --force (AC1)', () => {
        const { status, output } = update(tempDir(), ['--help']);

        expect(status).toBe(0);
        expect(output).toContain('--yes');
        expect(output).not.toContain('--force');
    });

    posixOnly('an unknown tool exits 1 (AC2)', () => {
        const cwd = tempDir();
        const { status, output } = update(cwd, ['nope']);

        expect(status).toBe(1);
        expect(output).toContain(
            'Unknown tool "nope". Available: prettier, oxlint, hola, primer, shield.',
        );
        expect(deepSnapshot(cwd)).toEqual({});
    });

    posixOnly('a tool Forge cannot update exits 1 (AC2)', () => {
        const cwd = tempDir();
        const { status, output } = update(cwd, ['prettier', '--yes']);

        expect(status).toBe(1);
        expect(output).toContain(
            "Forge can't update prettier yet. Tools Forge can update: shield.",
        );
        expect(deepSnapshot(cwd)).toEqual({});
    });

    posixOnly('shield not set up exits 1 and changes nothing (AC4)', () => {
        const cwd = tempDir();
        const { status, output } = update(cwd, ['shield', '--yes']);

        expect(status).toBe(1);
        expect(output).toContain(
            "shield isn't set up here, so there's nothing to update. To set it up, run: forge add shield",
        );
        expect(deepSnapshot(cwd)).toEqual({});
    });

    posixOnly('no names and nothing set up exits 0 (AC3)', () => {
        const cwd = tempDir();

        for (const args of [[], ['--yes']]) {
            const { status, output } = update(cwd, args);

            expect(status).toBe(0);
            expect(output).toContain(
                "Nothing to update: Forge can update shield, and it isn't set up here.",
            );
        }

        expect(deepSnapshot(cwd)).toEqual({});
    });

    posixOnly(
        'a newer shield in the project exits 1 and changes nothing (AC7)',
        () => {
            const cwd = installedFolder();

            recordVersion(cwd, '99.0.0');

            const before = deepSnapshot(cwd);
            const { status, output } = update(cwd, ['shield', '--yes']);

            expect(status).toBe(1);
            expect(output).toContain(
                `This project has shield 99.0.0, newer than the shield ${installedShieldVersion} this Forge includes, so nothing was changed. Update Forge, then rerun: npx @jakezneal/forge@latest update shield`,
            );
            expect(deepSnapshot(cwd)).toEqual(before);
        },
    );

    posixOnly(
        'updates an older install with --yes, then says it is up to date (AC9, AC12)',
        () => {
            const cwd = installedFolder();

            recordVersion(cwd, '0.0.1');

            const first = update(cwd, ['shield', '--yes']);

            expect(first.status).toBe(0);
            expect(first.output).toContain(
                `Updated shield 0.0.1 to ${installedShieldVersion} (1 change)`,
            );
            expect(first.output).toContain(
                'Next: review and commit the changes, then start a new session in your agent tool.',
            );
            expect(
                readText(cwd, '.agents/shield.manifest').split('\n')[0],
            ).toBe(`# shield ${installedShieldVersion}`);

            const before = deepSnapshot(cwd);
            const second = update(cwd, []);

            expect(second.status).toBe(0);
            expect(second.output).toContain(
                `shield ${installedShieldVersion} is already up to date`,
            );
            expect(second.output).not.toContain('Next:');
            expect(deepSnapshot(cwd)).toEqual(before);
        },
    );

    posixOnly(
        'without --yes and without a terminal, exits 1 at the confirm and changes nothing',
        () => {
            const cwd = installedFolder();

            recordVersion(cwd, '0.0.1');

            const before = deepSnapshot(cwd);
            const { status, output } = update(cwd, ['shield']);

            expect(status).toBe(1);
            expect(output).toContain(
                'Forge needs a terminal to confirm changes. Pass --yes to apply them without asking.',
            );
            expect(deepSnapshot(cwd)).toEqual(before);
        },
    );

    posixOnly(
        'with --yes, reports older memory logs but never moves them (AC27)',
        () => {
            const cwd = installedFolder();
            const log =
                '# Decisions\n\n### 01/12/2026: First choice\n\n- **Decision**: use the first\n\n### 02/12/2026: Second choice\n\n- **Decision**: use the second\n';

            writeFileSync(join(cwd, '.memory/decisions.md'), log);

            const before = deepSnapshot(cwd);
            const { status, output } = update(cwd, ['shield', '--yes']);

            expect(status).toBe(0);
            expect(output).toContain(
                `shield ${installedShieldVersion} is already up to date`,
            );
            expect(output).toContain(
                "shield's older memory logs have 2 entries to move into .memory/records/. Forge moves them only after you confirm: rerun forge update shield without --yes.",
            );
            expect(readText(cwd, '.memory/decisions.md')).toBe(log);
            expect(deepSnapshot(cwd)).toEqual(before);
        },
    );

    posixOnly(
        'forge add shield on an install points to forge update (AC5)',
        () => {
            const cwd = installedFolder();
            const { status, output } = run(cwd, ['add', 'shield', '--yes']);

            expect(status).toBe(0);
            expect(output).toContain(
                'shield is already set up (.agents/shield.manifest exists). To update it, run: forge update shield',
            );
        },
    );
});
