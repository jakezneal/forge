import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ShieldRunner } from '../../src/tools/shield';
import { tempDir } from './project';
import type { RunnerResult } from './shield';

/** The shield version the update tests pretend Forge bundles. */
export const BUNDLED = '0.31.1';

// shield 0.31.1's `--update --dry-run` stdout for a 0.28.0 installation,
// shaped like the output captured on 12/12/2026 (folder path changed, some
// lines left out).
export const updateDryRun = `Dry run: nothing will be changed.
Updating shield 0.28.0 to 0.31.1 in /tmp/demo for: claude (roles: architect developer reviewer tester)
  updated   .agents/README.md
  restored  .agents/dispatcher.md
  kept      .agents/handoffs.md (you edited it; new version in .agents/handoffs.md.shield-new)
  added     .agents/scripts/shield-memory.mjs
  updated   AGENTS.md
  written   .agents/shield.manifest

Dry run complete: 6 change(s) would be made.
`;

// The same, with a file shield no longer ships, which it removes.
export const removingDryRun = updateDryRun
    .replace(
        '  written ',
        '  removed   .agents/retired.md (no longer part of shield for these tools and roles)\n  written ',
    )
    .replace('6 change(s)', '7 change(s)');

export const upToDateUpdate = `Dry run: nothing will be changed.
Updating shield 0.31.1 to 0.31.1 in /tmp/demo for: claude (roles: architect developer reviewer tester)

Already up to date.
`;

export const MEMORY_HEADER =
    'Dry run: nothing written. Add --write to move these entries.';

// `shield-memory.mjs migrate` for a decisions log with two dated entries.
export const memoryPlan = `${MEMORY_HEADER}
.memory/decisions.md: 2 to move
  move .memory/records/one.md, 2026-12-01: One
    summary: first
  move .memory/records/two.md, 2026-12-02: Two
    summary: second
  afterwards: the log is deleted
`;

export const memoryWritten = `Wrote 2 records.
.memory/decisions.md: 2 moved
  moved .memory/records/one.md, 2026-12-01: One
    summary: first
  moved .memory/records/two.md, 2026-12-02: Two
    summary: second
  done: the log is deleted
`;

export interface FakeRunner {
    run: ShieldRunner;
    calls: { args: string[]; cwd: string }[];
}

/**
 * A stand-in for a shield process. Records every call and answers with
 * `whenFlag` when the arguments include `flag`, otherwise with `otherwise`.
 */
const fakeRunner = (
    flag: string,
    whenFlag: RunnerResult,
    otherwise: RunnerResult,
): FakeRunner => {
    const calls: FakeRunner['calls'] = [];

    return {
        calls,
        run: async (args, cwd) => {
            calls.push({ args: [...args], cwd });

            return args.includes(flag) ? whenFlag : otherwise;
        },
    };
};

/** shield's installer for `--update`: a dry run, then the real run. */
export const fakeUpdater = ({
    dryRun = { code: 0, stdout: updateDryRun, stderr: '' },
    update = { code: 0, stdout: 'Updated shield to 0.31.1.\n', stderr: '' },
}: { dryRun?: RunnerResult; update?: RunnerResult } = {}): FakeRunner =>
    fakeRunner('--dry-run', dryRun, update);

/**
 * shield's memory script: `migrate`, then `migrate --write`. `onWrite` runs
 * in the project folder when `--write` is called, to change files as the
 * real script would. By default it deletes `.memory/decisions.md`, as
 * `memoryWritten` says.
 */
export const fakeMemory = ({
    dryRun = { code: 0, stdout: memoryPlan, stderr: '' },
    write = { code: 0, stdout: memoryWritten, stderr: '' },
    onWrite = (cwd) => {
        rmSync(join(cwd, '.memory/decisions.md'), { force: true });
    },
}: {
    dryRun?: RunnerResult;
    write?: RunnerResult;
    onWrite?: (cwd: string) => void;
} = {}): FakeRunner => {
    const fake = fakeRunner('--write', write, dryRun);

    return {
        calls: fake.calls,
        run: async (args, cwd) => {
            if (args.includes('--write')) {
                onWrite(cwd);
            }

            return fake.run(args, cwd);
        },
    };
};

/** Adds the project's copy of shield's memory script and an older log. */
export const addMemory = (cwd: string): void => {
    mkdirSync(join(cwd, '.agents/scripts'), { recursive: true });
    writeFileSync(
        join(cwd, '.agents/scripts/shield-memory.mjs'),
        '// the project copy\n',
    );
    mkdirSync(join(cwd, '.memory'), { recursive: true });
    writeFileSync(
        join(cwd, '.memory/decisions.md'),
        '# Decisions\n\n### 01/12/2026: One\n\n- **Decision**: first\n',
    );
};

export interface InstalledOptions {
    /** The manifest's first line, or false for none. */
    first?: string | false;
    tools?: string | false;
    roles?: string | false;
    folders?: string[];
    /** Adds the project's memory script and a `.memory/decisions.md`. */
    memory?: boolean;
}

/** A folder where shield looks installed, with only its manifest header. */
export const installed = ({
    first = '# shield 0.28.0',
    tools = 'claude',
    roles = 'architect developer reviewer tester',
    folders = ['.claude'],
    memory = false,
}: InstalledOptions = {}): string => {
    const cwd = tempDir();

    mkdirSync(join(cwd, '.agents'));
    writeFileSync(
        join(cwd, '.agents/shield.manifest'),
        [
            ...(first === false ? [] : [first]),
            ...(tools === false ? [] : [`# tools: ${tools}`]),
            ...(roles === false ? [] : [`# roles: ${roles}`]),
            '',
        ].join('\n'),
    );

    for (const folder of folders) {
        mkdirSync(join(cwd, folder), { recursive: true });
    }

    if (memory) {
        addMemory(cwd);
    }

    return cwd;
};
