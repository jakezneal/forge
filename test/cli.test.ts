import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test } from 'vitest';
import {
    cleanupProjects,
    createProject,
    readJson,
    readText,
    snapshot,
    tempDir,
} from './helpers/project';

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
            'Unknown tool "nope". Available: prettier, eslint, hola.',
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

    posixOnly('no tool prints the add usage and exits 1', () => {
        const cwd = createProject();
        const before = snapshot(cwd);
        const { status, output } = run(cwd, ['add']);

        expect(status).toBe(1);
        expect(output).toContain('forge add');
        expect(output).toContain('prettier');
        expect(snapshot(cwd)).toEqual(before);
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
            ['add', '--save-dev', 'prettier', '@jakezneal/prettier-config'],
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
            'Install failed. Run it yourself, then re-run Forge: pnpm add --save-dev prettier @jakezneal/prettier-config',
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

describe('forge add eslint', () => {
    const basic = '@jakezneal/eslint-config-basic';
    const typescript = { devDependencies: { typescript: '^5' } };

    posixOnly('forge add --help lists eslint (AC1)', () => {
        const { status, output } = run(createProject(), ['add', '--help']);

        expect(status).toBe(0);
        expect(output).toContain('prettier, eslint');
    });

    posixOnly(
        'runs Prettier before ESLint, whatever the order given (AC2)',
        () => {
            const cwd = createProject({ manifest: typescript });
            const { status, fake } = run(cwd, [
                'add',
                'eslint',
                'prettier',
                'eslint',
                '--yes',
            ]);

            expect(status).toBe(0);
            expect(calls(fake)).toEqual([
                [
                    'add',
                    '--save-dev',
                    'prettier',
                    '@jakezneal/prettier-config',
                    'prettier-plugin-organize-imports',
                ],
                [
                    'add',
                    '--save-dev',
                    'eslint@^9.30.1',
                    'typescript-eslint@^8.74.0',
                    `${basic}@^0.2.0`,
                    'eslint-config-prettier@^10.1.1',
                ],
            ]);
            expect(readText(cwd, 'eslint.config.mjs')).toContain(
                'eslint-config-prettier/flat',
            );
        },
    );

    posixOnly("doesn't run ESLint when Prettier stops (AC2)", () => {
        const cwd = createProject({
            manifest: {
                devDependencies: { typescript: '^5', prettier: '^2.0.0' },
            },
        });
        const before = snapshot(cwd);
        const { status, output, fake } = run(cwd, [
            'add',
            'eslint',
            'prettier',
            '--yes',
        ]);

        expect(status).toBe(1);
        expect(output).toContain('Prettier 2.0.0 is installed.');
        expect(calls(fake)).toEqual([]);
        expect(snapshot(cwd)).toEqual(before);
    });

    posixOnly('sets up a fresh project (AC3)', () => {
        const cwd = createProject({ manifest: typescript });
        const { status, output, fake } = run(cwd, ['add', 'eslint', '--yes']);

        expect(status).toBe(0);
        expect(calls(fake)).toEqual([
            [
                'add',
                '--save-dev',
                'eslint@^9.30.1',
                'typescript-eslint@^8.74.0',
                `${basic}@^0.2.0`,
            ],
        ]);
        expect(readText(cwd, 'eslint.config.mjs')).toContain('...basic];');
        expect(readJson(cwd, 'package.json').scripts).toEqual({
            lint: 'eslint . --max-warnings 0',
            'lint:fix': 'eslint . --fix',
        });
        expect(output).toContain('Created eslint.config.mjs');
        expect(output).toContain('Added scripts: lint, lint:fix');
    });

    posixOnly('stops on ESLint 8 with nothing changed (AC8)', () => {
        const cwd = createProject({
            manifest: {
                devDependencies: { typescript: '^5', eslint: '^8.0.0' },
            },
        });
        const before = snapshot(cwd);
        const { status, output, fake } = run(cwd, ['add', 'eslint', '--yes']);

        expect(status).toBe(1);
        expect(output).toContain(
            'ESLint 8.0.0 is installed. Forge needs ESLint 9, so upgrade ESLint and move to a flat config (eslint.config.*) first: https://eslint.org/docs/latest/use/configure/migration-guide',
        );
        expect(calls(fake)).toEqual([]);
        expect(snapshot(cwd)).toEqual(before);
    });

    posixOnly('without a terminal, exits 1 and changes nothing (AC15)', () => {
        const cwd = createProject({ manifest: typescript });
        const before = snapshot(cwd);
        const { status, output, fake } = run(cwd, ['add', 'eslint']);

        expect(status).toBe(1);
        expect(output).toContain(
            'Forge needs a terminal to confirm changes. Pass --yes to apply them without asking.',
        );
        expect(calls(fake)).toEqual([]);
        expect(snapshot(cwd)).toEqual(before);
    });

    posixOnly('reports a second run as already set up (AC13)', () => {
        const cwd = createProject({ manifest: typescript });

        run(cwd, ['add', 'prettier', 'eslint', '--yes']);

        const before = snapshot(cwd);
        const { status, output, fake } = run(cwd, ['add', 'eslint']);

        expect(status).toBe(0);
        expect(output).toContain('ESLint is already set up');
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
        expect(output).toContain('prettier, eslint, hola');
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
