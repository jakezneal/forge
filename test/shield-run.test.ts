import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ForgeError } from '../src/errors';
import { spawnMemory } from '../src/tools/shield/memory';
import { readShieldPackage, spawnShield } from '../src/tools/shield/run';
import { cleanupProjects, createProject, tempDir } from './helpers/project';

afterEach(() => {
    cleanupProjects();
    vi.unstubAllEnvs();
});

const posixOnly = test.skipIf(process.platform === 'win32');

/**
 * A stand-in for shield's bin. Reads stdin to the end, then prints
 * `{ argv0, args, cwd, interactive, maxBytes, passed, stdin }` as JSON on
 * stdout.
 * `--stderr <text>` writes text to stderr; `--big <bytes>` writes that many
 * bytes to both streams instead; `--exit <code>` sets the exit code.
 */
const script = `import { readFileSync } from 'node:fs';
const args = process.argv.slice(2);
const option = (name) => {
    const index = args.indexOf(name);
    return index === -1 ? undefined : args[index + 1];
};
const stdin = readFileSync(0, 'utf-8');
const big = option('--big');
if (big) {
    process.stdout.write('o'.repeat(Number(big)));
    process.stderr.write('e'.repeat(Number(big)));
} else {
    process.stdout.write(JSON.stringify({
        argv0: process.argv[0],
        args,
        cwd: process.cwd(),
        interactive: process.env.SHIELD_INTERACTIVE ?? null,
        maxBytes: process.env.SHIELD_MEMORY_MAX_BYTES ?? null,
        passed: process.env.FORGE_SHIELD_TEST ?? null,
        stdin,
    }));
    const stderr = option('--stderr');
    if (stderr) process.stderr.write(stderr);
}
process.exitCode = Number(option('--exit') ?? 0);
`;

const fakeBin = (): string => {
    const path = join(tempDir('forge-shield-bin-'), 'shield.mjs');

    writeFileSync(path, script);

    return path;
};

interface Echo {
    argv0: string;
    args: string[];
    cwd: string;
    interactive: string | null;
    maxBytes: string | null;
    passed: string | null;
    stdin: string;
}

describe('spawnShield (AC10)', () => {
    posixOnly(
        "runs the bin with Forge's Node in the project, without a shell",
        async () => {
            const cwd = createProject();
            const args = [
                '--project',
                cwd,
                '--roles',
                '$(touch pwned);x',
                '"a b"',
            ];

            const result = await spawnShield(fakeBin(), args, cwd);
            const echo = JSON.parse(result.stdout) as Echo;

            expect(result.code).toBe(0);
            expect(echo.argv0).toBe(process.execPath);
            expect(echo.args).toEqual(args);
            expect(echo.cwd).toBe(cwd);
            expect(existsSync(join(cwd, 'pwned'))).toBe(false);
        },
    );

    posixOnly('gives the child no stdin', async () => {
        const cwd = createProject();

        const result = await spawnShield(fakeBin(), [], cwd);

        expect((JSON.parse(result.stdout) as Echo).stdin).toBe('');
    });

    posixOnly(
        'removes SHIELD_INTERACTIVE and passes the rest of the environment',
        async () => {
            vi.stubEnv('SHIELD_INTERACTIVE', '1');
            vi.stubEnv('FORGE_SHIELD_TEST', 'kept');

            const result = await spawnShield(fakeBin(), [], createProject());
            const echo = JSON.parse(result.stdout) as Echo;

            expect(echo.interactive).toBeNull();
            expect(echo.passed).toBe('kept');
            expect(process.env.SHIELD_INTERACTIVE).toBe('1');
        },
    );

    posixOnly(
        "removes SHIELD_MEMORY_MAX_BYTES, which changes the memory script's output",
        async () => {
            vi.stubEnv('SHIELD_MEMORY_MAX_BYTES', '200');

            const result = await spawnShield(fakeBin(), [], createProject());

            expect((JSON.parse(result.stdout) as Echo).maxBytes).toBeNull();
            expect(process.env.SHIELD_MEMORY_MAX_BYTES).toBe('200');
        },
    );

    posixOnly(
        "sets the variables it is given, over the user's own",
        async () => {
            vi.stubEnv('SHIELD_MEMORY_MAX_BYTES', '200');

            const result = await spawnShield(fakeBin(), [], createProject(), {
                SHIELD_MEMORY_MAX_BYTES: '5000',
            });

            expect((JSON.parse(result.stdout) as Echo).maxBytes).toBe('5000');
            expect(process.env.SHIELD_MEMORY_MAX_BYTES).toBe('200');
        },
    );

    posixOnly(
        "spawnMemory raises the memory script's output cap to 1,000,000 bytes, below Forge's 1 MiB",
        async () => {
            vi.stubEnv('SHIELD_MEMORY_MAX_BYTES', '200');
            vi.stubEnv('SHIELD_INTERACTIVE', '1');

            const result = await spawnMemory(fakeBin(), [], createProject());
            const echo = JSON.parse(result.stdout) as Echo;

            expect(echo.maxBytes).toBe('1000000');
            expect(Number(echo.maxBytes)).toBeLessThan(1024 * 1024);
            expect(echo.interactive).toBeNull();
        },
    );

    posixOnly(
        'returns a non-zero exit code and stderr without throwing',
        async () => {
            const result = await spawnShield(
                fakeBin(),
                ['--exit', '3', '--stderr', 'error: nope\n'],
                createProject(),
            );

            expect(result.code).toBe(3);
            expect(result.stderr).toBe('error: nope\n');
        },
    );

    posixOnly(
        'keeps at most 1 MiB of each stream and lets the child finish',
        async () => {
            const result = await spawnShield(
                fakeBin(),
                ['--big', String(3 * 1024 * 1024)],
                createProject(),
            );

            expect(result.code).toBe(0);
            expect(result.stdout).toHaveLength(1024 * 1024);
            expect(result.stderr).toHaveLength(1024 * 1024);
            expect(result.stdout).toMatch(/^o+$/);
            expect(result.stderr).toMatch(/^e+$/);
        },
    );

    posixOnly('a child stopped by a signal counts as a failure', async () => {
        const path = join(tempDir('forge-shield-bin-'), 'kill.mjs');

        writeFileSync(path, "process.kill(process.pid, 'SIGTERM');\n");

        const result = await spawnShield(path, [], createProject());

        expect(result.code).not.toBe(0);
    });

    posixOnly(
        'a project folder that does not exist rejects with a ForgeError',
        async () => {
            await expect(
                spawnShield(fakeBin(), [], join(tempDir(), 'missing')),
            ).rejects.toThrow(ForgeError);
        },
    );
});

describe('readShieldPackage', () => {
    const write = (manifest: unknown): string => {
        const root = tempDir('forge-shield-pkg-');

        writeFileSync(join(root, 'package.json'), JSON.stringify(manifest));

        return join(root, 'package.json');
    };

    test('reads a string bin and the version', () => {
        const path = write({ version: '0.27.0', bin: 'dist/cli.mjs' });

        expect(readShieldPackage(path)).toEqual({
            bin: join(path, '..', 'dist/cli.mjs'),
            version: '0.27.0',
        });
    });

    test('reads bin.shield', () => {
        const path = write({
            version: '1.2.3-beta.1',
            bin: { shield: './dist/cli.js', other: 'x.js' },
        });

        expect(readShieldPackage(path)).toEqual({
            bin: join(path, '..', 'dist/cli.js'),
            version: '1.2.3-beta.1',
        });
    });

    const broken =
        "Forge couldn't find shield's installer (@jakezneal/shield). Reinstall or update Forge.";

    test.each([
        ['no bin', { version: '0.27.0' }],
        ['a bin without shield', { version: '0.27.0', bin: { other: 'x.js' } }],
        ['an empty bin', { version: '0.27.0', bin: '' }],
        ['a bin outside the package', { version: '0.27.0', bin: '../x.mjs' }],
        ['an absolute bin', { version: '0.27.0', bin: '/usr/bin/env' }],
        ['no version', { bin: 'cli.mjs' }],
        ['a version that is not semver', { version: '1.0', bin: 'cli.mjs' }],
        [
            'a version with a control character',
            { version: '1.0.0\u001b[31m', bin: 'cli.mjs' },
        ],
        ['a manifest that is not an object', []],
    ])('throws for %s', (_name, manifest) => {
        const path = write(manifest);

        expect(() => readShieldPackage(path)).toThrow(new ForgeError(broken));
    });

    test('throws for a manifest that is not JSON', () => {
        const root = tempDir('forge-shield-pkg-');

        mkdirSync(join(root, 'dist'));
        writeFileSync(join(root, 'package.json'), '{');

        expect(() => readShieldPackage(join(root, 'package.json'))).toThrow(
            new ForgeError(broken),
        );
    });

    test('throws for a missing manifest', () => {
        expect(() =>
            readShieldPackage(join(tempDir(), 'package.json')),
        ).toThrow(new ForgeError(broken));
    });
});
