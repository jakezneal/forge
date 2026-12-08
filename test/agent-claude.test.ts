import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
    AgentError,
    claudeArgs,
    findClaude,
    runClaude,
    type ClaudeRequest,
} from '../src/agent/claude';
import {
    claudeCalls,
    errorJson,
    fakeClaude,
    fakeSignals,
    isRunning,
    replyFile,
    resultJson,
    waitUntil,
    type FakeClaude,
} from './helpers/claude';
import { cleanupProjects, tempDir } from './helpers/project';

const posixOnly = test.skipIf(process.platform === 'win32');

const jitiCli = join(
    dirname(createRequire(import.meta.url).resolve('jiti/package.json')),
    'lib',
    'jiti-cli.mjs',
);

const claudeSource = fileURLToPath(
    new URL('../src/agent/claude.ts', import.meta.url),
);

const askSource = fileURLToPath(
    new URL('../src/tools/primer/ask.ts', import.meta.url),
);

afterEach(() => {
    vi.unstubAllEnvs();
    cleanupProjects();
});

const schema = {
    type: 'object',
    additionalProperties: false,
    required: ['description'],
    properties: { description: { type: 'string' } },
};

const denyRules = [
    'Read(./.env)',
    'Read(./**/.env)',
    'Read(./.env.*)',
    'Read(./**/.env.*)',
    'Read(./.npmrc)',
    'Read(./**/.npmrc)',
    'Read(./.netrc)',
    'Read(./**/.netrc)',
    'Read(./*.pem)',
    'Read(./**/*.pem)',
    'Read(./*.key)',
    'Read(./**/*.key)',
];

const FORBIDDEN = [
    'Write',
    'Edit',
    'Bash',
    '--dangerously-skip-permissions',
    'bypassPermissions',
];

describe('findClaude (AC13)', () => {
    posixOnly('finds an executable regular file named claude', () => {
        const fake = fakeClaude();

        expect(findClaude({ PATH: fake.bin })).toBe(fake.path);
    });

    posixOnly('searches the PATH folders in order', () => {
        const empty = tempDir('forge-empty-');
        const fake = fakeClaude();
        const later = fakeClaude();

        expect(
            findClaude({ PATH: [empty, fake.bin, later.bin].join(':') }),
        ).toBe(fake.path);
    });

    posixOnly('skips a claude that is not executable', () => {
        const bin = tempDir('forge-bin-');

        writeFileSync(join(bin, 'claude'), '#!/bin/sh\n');
        chmodSync(join(bin, 'claude'), 0o644);

        expect(findClaude({ PATH: bin })).toBeUndefined();
    });

    posixOnly('skips a folder named claude', () => {
        const bin = tempDir('forge-bin-');

        mkdirSync(join(bin, 'claude'));

        expect(findClaude({ PATH: bin })).toBeUndefined();
    });

    test('skips a missing folder and an empty PATH', () => {
        expect(
            findClaude({ PATH: join(tempDir(), 'missing') }),
        ).toBeUndefined();
        expect(findClaude({ PATH: '' })).toBeUndefined();
        expect(findClaude({})).toBeUndefined();
    });

    posixOnly('skips relative PATH folders', () => {
        const fake = fakeClaude();
        const cwd = process.cwd();

        try {
            process.chdir(fake.bin);
            expect(findClaude({ PATH: '.' })).toBeUndefined();
        } finally {
            process.chdir(cwd);
        }
    });
});

describe('claudeArgs (AC13)', () => {
    test('gathering uses read-only tools and the deny rules', () => {
        expect(claudeArgs({ schema, tools: 'read', maxTurns: 40 })).toEqual([
            '-p',
            '--output-format',
            'json',
            '--json-schema',
            JSON.stringify(schema),
            '--tools',
            'Read,Glob,Grep',
            '--allowedTools',
            'Read,Glob,Grep',
            '--disallowedTools',
            ...denyRules,
            '--permission-mode',
            'dontAsk',
            '--restricted',
            '--strict-mcp-config',
            '--no-session-persistence',
            '--max-turns',
            '40',
        ]);
    });

    test('merging uses no tools', () => {
        expect(claudeArgs({ schema, tools: 'none', maxTurns: 10 })).toEqual([
            '-p',
            '--output-format',
            'json',
            '--json-schema',
            JSON.stringify(schema),
            '--tools',
            '',
            '--permission-mode',
            'dontAsk',
            '--restricted',
            '--strict-mcp-config',
            '--no-session-persistence',
            '--max-turns',
            '10',
        ]);
    });

    test('never passes a writing tool or a permission bypass', () => {
        for (const tools of ['read', 'none'] as const) {
            const args = claudeArgs({ schema, tools, maxTurns: 1 });

            for (const arg of args.slice(5)) {
                for (const forbidden of FORBIDDEN) {
                    expect(arg).not.toContain(forbidden);
                }
            }
        }
    });
});

describe('runClaude (AC13)', () => {
    const request = (cwd: string): ClaudeRequest => ({
        cwd,
        prompt: 'Describe this project.\nSecond line.',
        schema,
        tools: 'read',
        maxTurns: 40,
    });

    const stub = (
        fake: FakeClaude,
        {
            reply,
            exit,
            stderr,
            sleep,
            signals,
            ignoreTerm,
            hang,
        }: {
            reply?: string;
            exit?: number;
            stderr?: string;
            sleep?: number;
            /** Where the fake logs its pid and the signals it gets. */
            signals?: string;
            ignoreTerm?: boolean;
            hang?: boolean;
        },
    ): void => {
        vi.stubEnv('FAKE_CLAUDE_SIGNALS', signals ?? '');
        vi.stubEnv('FAKE_CLAUDE_IGNORE_TERM', ignoreTerm ? '1' : '');
        vi.stubEnv('FAKE_CLAUDE_HANG', hang ? '1' : '');
        vi.stubEnv('FAKE_CLAUDE_LOG', fake.log);
        vi.stubEnv(
            'FAKE_CLAUDE_REPLY',
            reply === undefined ? '' : replyFile(fake, reply),
        );
        vi.stubEnv('FAKE_CLAUDE_EXIT', exit === undefined ? '' : String(exit));
        vi.stubEnv('FAKE_CLAUDE_STDERR', stderr ?? '');
        vi.stubEnv(
            'FAKE_CLAUDE_SLEEP_MS',
            sleep === undefined ? '' : String(sleep),
        );
    };

    posixOnly(
        'resolves structured_output, with the prompt on stdin',
        async () => {
            const fake = fakeClaude();
            const cwd = tempDir();

            stub(fake, { reply: resultJson({ description: 'a library' }) });

            await expect(
                runClaude(request(cwd), { command: fake.path }),
            ).resolves.toEqual({ description: 'a library' });
            expect(claudeCalls(fake)).toEqual([
                {
                    args: claudeArgs({ schema, tools: 'read', maxTurns: 40 }),
                    stdin: 'Describe this project.\nSecond line.',
                    cwd,
                },
            ]);
        },
    );

    posixOnly('never puts the prompt in the arguments', async () => {
        const fake = fakeClaude();

        stub(fake, { reply: resultJson({ description: 'a library' }) });

        await runClaude(request(tempDir()), { command: fake.path });

        const [call] = claudeCalls(fake);

        expect(call?.args.join(' ')).not.toContain('Describe this project');
    });

    const rejects = async (
        promise: Promise<unknown>,
        reason: string,
    ): Promise<void> => {
        const error = await promise.then(
            () => undefined,
            (caught: unknown) => caught,
        );

        expect(error).toBeInstanceOf(AgentError);
        expect(error).toMatchObject({ name: 'AgentError', reason });
    };

    test("a missing command: claude isn't installed", async () => {
        await rejects(
            runClaude(request(tempDir()), {
                command: join(tempDir(), 'claude'),
            }),
            "claude isn't installed",
        );
    });

    /** Waits for the fake to log a signal, then returns what it logged. */
    const signalsAfter = async (path: string): Promise<string[]> => {
        await waitUntil(() => fakeSignals(path).signals.length > 0, 3_000);

        return fakeSignals(path).signals;
    };

    /** SIGKILLs the fake if a test left it running. */
    const killLeftover = (path: string): void => {
        const { pid } = fakeSignals(path);

        if (pid !== undefined && isRunning(pid)) {
            process.kill(pid, 'SIGKILL');
        }
    };

    posixOnly('a timeout sends SIGTERM', async () => {
        const fake = fakeClaude();
        const signals = join(fake.bin, 'signals.log');

        stub(fake, { reply: resultJson({}), sleep: 10_000, signals });

        const started = Date.now();

        try {
            await rejects(
                runClaude(request(tempDir()), {
                    command: fake.path,
                    timeoutMs: 1_000,
                }),
                'it took longer than 5 minutes',
            );
            expect(Date.now() - started).toBeLessThan(4_000);
            expect(await signalsAfter(signals)).toEqual(['SIGTERM']);
        } finally {
            killLeftover(signals);
        }
    });

    posixOnly('too much output sends SIGTERM', async () => {
        const fake = fakeClaude();
        const signals = join(fake.bin, 'signals.log');

        stub(fake, {
            reply: resultJson({ description: 'x'.repeat(500) }),
            signals,
            hang: true,
        });

        try {
            await rejects(
                runClaude(request(tempDir()), {
                    command: fake.path,
                    maxOutput: 100,
                }),
                'its output was larger than 1 MB',
            );
            expect(await signalsAfter(signals)).toEqual(['SIGTERM']);
        } finally {
            killLeftover(signals);
        }
    });

    posixOnly(
        'a child that ignores SIGTERM gets SIGKILL after the grace period',
        async () => {
            const fake = fakeClaude();
            const signals = join(fake.bin, 'signals.log');

            stub(fake, { signals, ignoreTerm: true, hang: true });

            try {
                await rejects(
                    runClaude(request(tempDir()), {
                        command: fake.path,
                        timeoutMs: 1_000,
                        killGraceMs: 200,
                    }),
                    'it took longer than 5 minutes',
                );
                expect(await signalsAfter(signals)).toEqual(['SIGTERM']);

                const { pid } = fakeSignals(signals);

                expect(pid).toBeTypeOf('number');
                expect(
                    await waitUntil(() => !isRunning(pid as number), 3_000),
                ).toBe(true);
            } finally {
                killLeftover(signals);
            }
        },
    );

    posixOnly(
        'when Forge exits (as clack does on Ctrl+C), Claude Code gets SIGTERM',
        async () => {
            const fake = fakeClaude();
            const signals = join(fake.bin, 'signals.log');
            const driver = join(fake.bin, 'driver.ts');

            stub(fake, { reply: resultJson({}), sleep: 10_000, signals });
            writeFileSync(
                driver,
                [
                    "import { existsSync, readFileSync } from 'node:fs';",
                    `import { runClaude } from ${JSON.stringify(claudeSource)};`,
                    '',
                    `const signals = ${JSON.stringify(signals)};`,
                    '',
                    'void runClaude(',
                    `    { cwd: ${JSON.stringify(tempDir())}, prompt: 'Describe', schema: {}, tools: 'read', maxTurns: 1 },`,
                    `    { command: ${JSON.stringify(fake.path)} },`,
                    ').catch(() => undefined);',
                    '',
                    'setInterval(() => {',
                    "    if (existsSync(signals) && readFileSync(signals, 'utf-8').includes('ready')) {",
                    '        process.exit(0);',
                    '    }',
                    '}, 20);',
                    '',
                ].join('\n'),
            );

            try {
                const result = spawnSync(process.execPath, [jitiCli, driver], {
                    env: { ...process.env, JITI_FS_CACHE: 'false' },
                    stdio: ['ignore', 'pipe', 'pipe'],
                    encoding: 'utf-8',
                    timeout: 10_000,
                });

                expect(result.stderr).toBe('');
                expect(result.status).toBe(0);
                expect(await signalsAfter(signals)).toEqual(['SIGTERM']);

                const { pid } = fakeSignals(signals);

                expect(
                    await waitUntil(() => !isRunning(pid as number), 3_000),
                ).toBe(true);
            } finally {
                killLeftover(signals);
            }
        },
    );

    posixOnly('an abort sends SIGTERM (R5)', async () => {
        const fake = fakeClaude();
        const signals = join(fake.bin, 'signals.log');
        const controller = new AbortController();

        stub(fake, { reply: resultJson({}), sleep: 10_000, signals });

        try {
            const run = runClaude(request(tempDir()), {
                command: fake.path,
                timeoutMs: 4_000,
                signal: controller.signal,
            });

            await waitUntil(
                () => fakeSignals(signals).pid !== undefined,
                3_000,
            );
            controller.abort();
            await rejects(run, 'it was cancelled');
            expect(await signalsAfter(signals)).toEqual(['SIGTERM']);

            const { pid } = fakeSignals(signals);

            expect(
                await waitUntil(() => !isRunning(pid as number), 3_000),
            ).toBe(true);
        } finally {
            killLeftover(signals);
        }
    });

    posixOnly(
        'after an abort, a child that ignores SIGTERM gets SIGKILL (R5)',
        async () => {
            const fake = fakeClaude();
            const signals = join(fake.bin, 'signals.log');
            const controller = new AbortController();

            stub(fake, { signals, ignoreTerm: true, hang: true });

            try {
                const run = runClaude(request(tempDir()), {
                    command: fake.path,
                    timeoutMs: 4_000,
                    killGraceMs: 200,
                    signal: controller.signal,
                });

                await waitUntil(
                    () => fakeSignals(signals).pid !== undefined,
                    3_000,
                );
                controller.abort();
                await rejects(run, 'it was cancelled');
                expect(await signalsAfter(signals)).toEqual(['SIGTERM']);

                const { pid } = fakeSignals(signals);

                expect(
                    await waitUntil(() => !isRunning(pid as number), 3_000),
                ).toBe(true);
            } finally {
                killLeftover(signals);
            }
        },
    );

    posixOnly('an aborted signal never starts Claude Code (R5)', async () => {
        const fake = fakeClaude();
        const signals = join(fake.bin, 'signals.log');

        stub(fake, { reply: resultJson({}), signals });

        try {
            await rejects(
                runClaude(request(tempDir()), {
                    command: fake.path,
                    signal: AbortSignal.abort(),
                }),
                'it was cancelled',
            );
            await new Promise((resolve) => setTimeout(resolve, 300));
            expect(fakeSignals(signals).pid).toBeUndefined();
            expect(claudeCalls(fake)).toEqual([]);
        } finally {
            killLeftover(signals);
        }
    });

    posixOnly(
        'a signal to Forge during a spinner stops Claude Code (R5)',
        async () => {
            const fake = fakeClaude();
            const signals = join(fake.bin, 'signals.log');
            const driver = join(fake.bin, 'driver.ts');

            stub(fake, { reply: resultJson({}), sleep: 10_000, signals });
            writeFileSync(
                driver,
                [
                    "import { existsSync, readFileSync } from 'node:fs';",
                    `import { primerPrompts } from ${JSON.stringify(askSource)};`,
                    '',
                    `const signals = ${JSON.stringify(signals)};`,
                    '',
                    'const { merge } = primerPrompts({',
                    `    cwd: ${JSON.stringify(tempDir())},`,
                    `    find: () => ${JSON.stringify(fake.path)},`,
                    '});',
                    '',
                    "merge({ existing: '# Notes\\n', primer: '## demo rules\\n' }).then(",
                    "    () => console.log('resolved'),",
                    "    (error: Error) => console.log('rejected ' + error.name),",
                    ');',
                    '',
                    'const wait = setInterval(() => {',
                    "    if (existsSync(signals) && readFileSync(signals, 'utf-8').includes('ready')) {",
                    '        clearInterval(wait);',
                    "        process.kill(process.pid, 'SIGTERM');",
                    '    }',
                    '}, 20);',
                    '',
                ].join('\n'),
            );

            try {
                const result = spawnSync(process.execPath, [jitiCli, driver], {
                    env: { ...process.env, JITI_FS_CACHE: 'false' },
                    stdio: ['ignore', 'pipe', 'pipe'],
                    encoding: 'utf-8',
                    timeout: 8_000,
                    killSignal: 'SIGKILL',
                });

                expect(result.stdout).toContain('rejected PROMPT_CANCELLED');
                expect(result.stderr).toBe('');
                expect(result.status).toBe(0);
                expect(await signalsAfter(signals)).toEqual(['SIGTERM']);

                const { pid } = fakeSignals(signals);

                expect(
                    await waitUntil(() => !isRunning(pid as number), 3_000),
                ).toBe(true);
            } finally {
                killLeftover(signals);
            }
        },
    );

    posixOnly('an unknown option: this Claude Code is too old', async () => {
        const fake = fakeClaude();

        stub(fake, {
            exit: 1,
            stderr: "error: unknown option '--restricted'\n",
        });

        await rejects(
            runClaude(request(tempDir()), { command: fake.path }),
            'this Claude Code is too old (Forge needs 2.1.248 or later; run claude update)',
        );
    });

    posixOnly('an error result: it stopped (<subtype>)', async () => {
        const fake = fakeClaude();

        stub(fake, { reply: errorJson('error_max_turns'), exit: 1 });

        await rejects(
            runClaude(request(tempDir()), { command: fake.path }),
            'it stopped (error_max_turns)',
        );
    });

    posixOnly(
        'a result with is_error but a success subtype: it reported an error',
        async () => {
            const fake = fakeClaude();

            stub(fake, {
                reply: JSON.stringify({
                    type: 'result',
                    subtype: 'success',
                    is_error: true,
                }),
            });

            await rejects(
                runClaude(request(tempDir()), { command: fake.path }),
                'it reported an error (check that claude is logged in)',
            );
        },
    );

    posixOnly('an odd subtype is never printed', async () => {
        const fake = fakeClaude();

        stub(fake, {
            reply: JSON.stringify({
                type: 'result',
                subtype: '\u001b[31mred',
                is_error: true,
            }),
        });

        await rejects(
            runClaude(request(tempDir()), { command: fake.path }),
            "its output wasn't the JSON Forge expected",
        );
    });

    posixOnly('output that is not JSON', async () => {
        const fake = fakeClaude();

        stub(fake, { reply: 'Here is the context you asked for.' });

        await rejects(
            runClaude(request(tempDir()), { command: fake.path }),
            "its output wasn't the JSON Forge expected",
        );
    });

    posixOnly('JSON that is not a result', async () => {
        const fake = fakeClaude();

        stub(fake, { reply: JSON.stringify([resultJson({})]) });

        await rejects(
            runClaude(request(tempDir()), { command: fake.path }),
            "its output wasn't the JSON Forge expected",
        );
    });

    posixOnly('a result without structured_output', async () => {
        const fake = fakeClaude();

        stub(fake, {
            reply: JSON.stringify({
                type: 'result',
                subtype: 'success',
                is_error: false,
                result: 'done',
            }),
        });

        await rejects(
            runClaude(request(tempDir()), { command: fake.path }),
            "its output wasn't the JSON Forge expected",
        );
    });

    posixOnly('another non-zero exit: it exited with code <n>', async () => {
        const fake = fakeClaude();

        stub(fake, { exit: 3, stderr: 'secret details\n' });

        const error = await runClaude(request(tempDir()), {
            command: fake.path,
        }).catch((caught: unknown) => caught);

        expect(error).toMatchObject({ reason: 'it exited with code 3' });
        expect(String((error as Error).message)).not.toContain('secret');
    });
});
