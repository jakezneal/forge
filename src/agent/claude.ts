import { spawn } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';

/** Why Claude Code couldn't give an answer, as a short phrase for the user. */
export class AgentError extends Error {
    override name = 'AgentError';
    readonly reason: string;

    constructor(reason: string) {
        super(reason);
        this.reason = reason;
    }
}

export type ClaudeTools = 'read' | 'none';

export interface ClaudeArgsOptions {
    schema: Record<string, unknown>;
    /** `read` allows Read, Glob and Grep only; `none` allows no tools. */
    tools: ClaudeTools;
    maxTurns: number;
}

export interface ClaudeRequest extends ClaudeArgsOptions {
    /** Where Claude Code runs: the project root. */
    cwd: string;
    /** Sent on stdin, never on the command line, so it can't show up in `ps`. */
    prompt: string;
}

export interface RunClaudeOptions {
    /** The executable to start. Defaults to `claude` on `PATH`. */
    command?: string;
    timeoutMs?: number;
    /** The most stdout Forge reads, in bytes. */
    maxOutput?: number;
    /** How long Forge waits after SIGTERM before it sends SIGKILL. */
    killGraceMs?: number;
    /** Stops the run like a timeout does. Already aborted: nothing starts. */
    signal?: AbortSignal;
}

/** Runs Claude Code once and resolves its `structured_output`. */
export type ClaudeRunner = (
    request: ClaudeRequest,
    options?: RunClaudeOptions,
) => Promise<unknown>;

const READ_TOOLS = 'Read,Glob,Grep';

/** Files that commonly hold secrets. Claude Code may not read them. */
const SECRET_FILES = ['.env', '.env.*', '.npmrc', '.netrc', '*.pem', '*.key'];

const DENY_RULES = SECRET_FILES.flatMap((pattern) => [
    `Read(./${pattern})`,
    `Read(./**/${pattern})`,
]);

const TIMEOUT_MS = 300_000;
const MAX_OUTPUT = 1_048_576;
const MAX_STDERR = 65_536;
const KILL_GRACE_MS = 2_000;

const NOT_INSTALLED = "claude isn't installed";
const TIMED_OUT = 'it took longer than 5 minutes';
const TOO_LARGE = 'its output was larger than 1 MB';
const TOO_OLD =
    'this Claude Code is too old (Forge needs 2.1.248 or later; run claude update)';
const UNEXPECTED = "its output wasn't the JSON Forge expected";
const CANCELLED = 'it was cancelled';
/** Claude Code reports API and login errors as a `success` with `is_error`. */
const REPORTED_ERROR = 'it reported an error (check that claude is logged in)';

/** Only a plain identifier is shown, so Claude Code's output never reaches the terminal. */
const SUBTYPE = /^[a-z][a-z0-9_]{0,39}$/;

const isExecutableFile = (path: string): boolean => {
    try {
        if (!statSync(path).isFile()) {
            return false;
        }

        accessSync(path, constants.X_OK);

        return true;
    } catch {
        return false;
    }
};

/**
 * The full path of the first executable regular file named `claude` in a
 * `PATH` folder, or undefined. Relative `PATH` folders are skipped: they would
 * resolve inside the project Forge is working on.
 */
export const findClaude = (
    env: NodeJS.ProcessEnv = process.env,
): string | undefined =>
    (env.PATH ?? '')
        .split(delimiter)
        .filter((folder) => folder !== '' && isAbsolute(folder))
        .map((folder) => join(folder, 'claude'))
        .find(isExecutableFile);

/** The arguments for one `claude -p` run. Never grants a tool that writes or runs commands. */
export const claudeArgs = ({
    schema,
    tools,
    maxTurns,
}: ClaudeArgsOptions): string[] => [
    '-p',
    '--output-format',
    'json',
    '--json-schema',
    JSON.stringify(schema),
    ...(tools === 'read'
        ? [
              '--tools',
              READ_TOOLS,
              '--allowedTools',
              READ_TOOLS,
              '--disallowedTools',
              ...DENY_RULES,
          ]
        : ['--tools', '']),
    '--permission-mode',
    'dontAsk',
    '--restricted',
    '--strict-mcp-config',
    '--no-session-persistence',
    '--max-turns',
    String(maxTurns),
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const parseJson = (text: string): unknown => {
    try {
        return JSON.parse(text) as unknown;
    } catch {
        return undefined;
    }
};

/**
 * Works out the answer from a finished run. Claude Code prints a JSON result
 * even when it fails, so stdout is read whatever the exit code.
 */
const outcome = (
    code: number | null,
    signal: NodeJS.Signals | null,
    stdout: string,
    stderr: string,
): { value: unknown } | { reason: string } => {
    if (code !== 0 && stderr.includes('unknown option')) {
        return { reason: TOO_OLD };
    }

    const result = parseJson(stdout);

    if (isRecord(result) && result.type === 'result') {
        if (result.is_error === true || result.subtype !== 'success') {
            if (result.subtype === 'success') {
                return { reason: REPORTED_ERROR };
            }

            return typeof result.subtype === 'string' &&
                SUBTYPE.test(result.subtype)
                ? { reason: `it stopped (${result.subtype})` }
                : { reason: UNEXPECTED };
        }

        return 'structured_output' in result &&
            result.structured_output !== undefined
            ? { value: result.structured_output }
            : { reason: UNEXPECTED };
    }

    if (code === 0) {
        return { reason: UNEXPECTED };
    }

    return {
        reason:
            code === null
                ? `it was stopped by ${signal ?? 'a signal'}`
                : `it exited with code ${code}`,
    };
};

/**
 * Runs `claude -p` in the project root, without a shell, with the prompt on
 * stdin. Resolves the run's `structured_output`, or rejects with `AgentError`.
 * Never prints anything: Claude Code's stderr and text stay inside Forge.
 *
 * A timeout, too much output or an abort through `signal` sends SIGTERM,
 * then SIGKILL if Claude Code is still running after the grace period. If
 * Forge exits first (clack calls `process.exit` on Ctrl+C at a spinner),
 * Claude Code gets SIGTERM; an exit hook can't wait, so there's no SIGKILL
 * then.
 */
export const runClaude: ClaudeRunner = (
    request,
    {
        command = 'claude',
        timeoutMs = TIMEOUT_MS,
        maxOutput = MAX_OUTPUT,
        killGraceMs = KILL_GRACE_MS,
        signal,
    } = {},
) =>
    new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(new AgentError(CANCELLED));

            return;
        }

        const stdout: Buffer[] = [];
        const stderr: Buffer[] = [];
        let stdoutBytes = 0;
        let stderrBytes = 0;
        let settled = false;
        let killTimer: NodeJS.Timeout | undefined;

        const child = spawn(command, claudeArgs(request), {
            cwd: request.cwd,
            stdio: ['pipe', 'pipe', 'pipe'],
            shell: false,
        });

        const running = (): boolean =>
            child.exitCode === null && child.signalCode === null;

        const onForgeExit = () => {
            child.kill('SIGTERM');
        };

        process.once('exit', onForgeExit);

        const settle = (result: { value: unknown } | { reason: string }) => {
            if (settled) {
                return;
            }

            settled = true;
            // oxlint-disable-next-line no-use-before-define -- settle only runs after the executor has finished
            clearTimeout(timer);
            process.removeListener('exit', onForgeExit);
            // oxlint-disable-next-line no-use-before-define -- settle only runs after the executor has finished
            signal?.removeEventListener('abort', onAbort);

            if ('reason' in result) {
                reject(new AgentError(result.reason));
            } else {
                resolve(result.value);
            }
        };

        const stop = (reason: string) => {
            if (settled) {
                return;
            }

            settle({ reason });

            if (running()) {
                child.kill('SIGTERM');
                killTimer = setTimeout(
                    () => child.kill('SIGKILL'),
                    killGraceMs,
                );
            }
        };

        const timer = setTimeout(() => stop(TIMED_OUT), timeoutMs);
        const onAbort = () => stop(CANCELLED);

        signal?.addEventListener('abort', onAbort, { once: true });

        child.on('error', () => settle({ reason: NOT_INSTALLED }));
        child.on('exit', () => clearTimeout(killTimer));

        // Claude Code may exit before reading the whole prompt; the exit and
        // stdout decide the outcome, so a broken pipe here is not a failure.
        child.stdin.on('error', () => undefined);

        child.stdout.on('data', (chunk: Buffer) => {
            stdoutBytes += chunk.length;

            if (stdoutBytes > maxOutput) {
                stop(TOO_LARGE);

                return;
            }

            stdout.push(chunk);
        });

        child.stderr.on('data', (chunk: Buffer) => {
            if (stderrBytes < MAX_STDERR) {
                const kept = chunk.subarray(0, MAX_STDERR - stderrBytes);

                stderr.push(kept);
                stderrBytes += kept.length;
            }
        });

        child.on('close', (code, signal) =>
            settle(
                outcome(
                    code,
                    signal,
                    Buffer.concat(stdout).toString('utf-8'),
                    Buffer.concat(stderr).toString('utf-8'),
                ),
            ),
        );

        child.stdin.end(request.prompt);
    });
