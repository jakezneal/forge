import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tempDir } from './project';

/**
 * A stand-in for Claude Code. It reads stdin to the end, appends
 * `{ args, stdin, cwd }` to FAKE_CLAUDE_LOG, waits FAKE_CLAUDE_SLEEP_MS,
 * writes FAKE_CLAUDE_STDERR to stderr and the file at FAKE_CLAUDE_REPLY to
 * stdout, then exits with FAKE_CLAUDE_EXIT (0 by default).
 *
 * With FAKE_CLAUDE_SIGNALS set, it appends `ready <pid>` to that file when it
 * starts, and the name of every SIGTERM, SIGINT or SIGHUP it gets, then exits
 * (or carries on, with FAKE_CLAUDE_IGNORE_TERM). With FAKE_CLAUDE_HANG, it
 * never exits by itself after replying.
 */
const script = `#!/usr/bin/env node
const { appendFileSync, readFileSync } = require('node:fs');
const env = process.env;
if (env.FAKE_CLAUDE_SIGNALS) {
    for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
        process.on(signal, () => {
            appendFileSync(env.FAKE_CLAUDE_SIGNALS, signal + '\\n');
            if (!env.FAKE_CLAUDE_IGNORE_TERM) process.exit(143);
        });
    }
    appendFileSync(env.FAKE_CLAUDE_SIGNALS, 'ready ' + process.pid + '\\n');
}
const chunks = [];
process.stdin.on('data', (chunk) => chunks.push(chunk));
process.stdin.on('end', () => {
    if (env.FAKE_CLAUDE_LOG) {
        appendFileSync(
            env.FAKE_CLAUDE_LOG,
            JSON.stringify({
                args: process.argv.slice(2),
                stdin: Buffer.concat(chunks).toString('utf-8'),
                cwd: process.cwd(),
            }) + '\\n',
        );
    }
    setTimeout(() => {
        if (env.FAKE_CLAUDE_STDERR) process.stderr.write(env.FAKE_CLAUDE_STDERR);
        if (env.FAKE_CLAUDE_REPLY) process.stdout.write(readFileSync(env.FAKE_CLAUDE_REPLY));
        process.exitCode = Number(env.FAKE_CLAUDE_EXIT || 0);
        if (env.FAKE_CLAUDE_HANG) setInterval(() => undefined, 1000);
    }, Number(env.FAKE_CLAUDE_SLEEP_MS || 0));
});
`;

export interface FakeClaude {
    /** The folder holding the fake, to put first on `PATH`. */
    bin: string;
    /** The fake's full path. */
    path: string;
    /** Where the fake logs its calls. */
    log: string;
}

export interface ClaudeCall {
    args: string[];
    stdin: string;
    cwd: string;
}

/** Writes an executable fake `claude` into `bin` (a new temp folder by default). */
export const fakeClaude = (bin = tempDir('forge-claude-')): FakeClaude => {
    const path = join(bin, 'claude');

    writeFileSync(path, script);
    chmodSync(path, 0o755);

    return { bin, path, log: join(bin, 'claude-calls.log') };
};

/** The calls the fake logged, oldest first. */
export const claudeCalls = (fake: FakeClaude): ClaudeCall[] =>
    existsSync(fake.log)
        ? readFileSync(fake.log, 'utf-8')
              .trim()
              .split('\n')
              .map((line) => JSON.parse(line) as ClaudeCall)
        : [];

/** Writes `contents` to a reply file beside the fake and returns its path. */
export const replyFile = (fake: FakeClaude, contents: string): string => {
    const path = join(fake.bin, 'reply.json');

    writeFileSync(path, contents);

    return path;
};

/** A successful `claude -p --output-format json` result. */
export const resultJson = (structured: unknown): string =>
    JSON.stringify({
        type: 'result',
        subtype: 'success',
        is_error: false,
        num_turns: 3,
        result: '',
        structured_output: structured,
    });

/** A failed `claude -p --output-format json` result, as Claude Code prints it. */
export const errorJson = (subtype: string): string =>
    JSON.stringify({
        type: 'result',
        subtype,
        is_error: true,
        num_turns: 40,
    });

/** What the fake logged to FAKE_CLAUDE_SIGNALS: its pid and the signals it got. */
export const fakeSignals = (
    path: string,
): { pid: number | undefined; signals: string[] } => {
    const lines = existsSync(path)
        ? readFileSync(path, 'utf-8').trim().split('\n')
        : [];
    const ready = lines.find((line) => line.startsWith('ready '));

    return {
        pid: ready === undefined ? undefined : Number(ready.slice(6)),
        signals: lines.filter((line) => line.startsWith('SIG')),
    };
};

/** True while a process with this pid exists. */
export const isRunning = (pid: number): boolean => {
    try {
        process.kill(pid, 0);

        return true;
    } catch {
        return false;
    }
};

/** Polls `check` every 20 ms until it's true or `ms` have passed. */
export const waitUntil = async (
    check: () => boolean,
    ms: number,
): Promise<boolean> => {
    const end = Date.now() + ms;

    while (!check()) {
        if (Date.now() > end) {
            return false;
        }

        await new Promise((resolve) => setTimeout(resolve, 20));
    }

    return true;
};
