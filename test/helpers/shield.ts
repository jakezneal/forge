import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { ShieldGroup, ShieldRunner } from '../../src/tools/shield';

/** The installed `@jakezneal/shield` version, read from its package.json. */
export const installedShieldVersion = (
    JSON.parse(
        readFileSync(
            createRequire(import.meta.url).resolve(
                '@jakezneal/shield/package.json',
            ),
            'utf-8',
        ),
    ) as { version: string }
).version;

/**
 * Every entry under `dir`, at any depth, with its bytes (or a link or folder
 * marker), so a test can check shield changed nothing anywhere.
 */
export const deepSnapshot = (
    dir: string,
    prefix = '',
): Record<string, string> => {
    const entries: Record<string, string> = {};

    for (const name of readdirSync(join(dir, prefix)).sort()) {
        const path = prefix === '' ? name : `${prefix}/${name}`;
        const stats = lstatSync(join(dir, path));

        if (stats.isSymbolicLink()) {
            entries[path] = '<symlink>';
        } else if (stats.isDirectory()) {
            entries[path] = '<dir>';
            Object.assign(entries, deepSnapshot(dir, path));
        } else {
            entries[path] = readFileSync(join(dir, path)).toString('base64');
        }
    }

    return entries;
};

// shield 0.28.0's `--dry-run` stdout for a fresh folder, with
// `--roles engineering --tools claude` (only the folder path changed). The
// fixtures here were captured from 0.26.0 and checked against 0.28.0 on
// 10/12/2026: only the version changed.
export const freshDryRun = `Dry run: nothing will be changed.
Installing shield 0.28.0 into /tmp/demo for: claude (roles: architect developer reviewer tester)
  note      this isn't a git repository; shield's branch and review steps work best with git
  added     .agents/README.md
  added     .agents/dispatcher.md
  added     .agents/handoffs.md
  added     .agents/models.md
  added     .agents/roles.md
  added     .agents/templates/queue.md
  added     .agents/templates/ticket.md
  added     .agents/tickets.md
  added     .claude/agents/shield-architect.md
  added     .claude/agents/shield-developer.md
  added     .claude/agents/shield-reviewer.md
  added     .claude/agents/shield-tester.md
  added     .claude/hooks/shield-save-report.mjs
  added     .claude/skills/shield-init/SKILL.md
  added     .claude/skills/shield-plan/SKILL.md
  added     .claude/skills/shield-review/SKILL.md
  added     .claude/skills/shield-ticket/SKILL.md
  added     .claude/skills/shield/SKILL.md
  added     .memory/README.md
  added     .skills/principles.md
  added     .skills/registry.md
  created   .skills/local.md
  created   .skills/tools.md
  created   .memory/project.md
  created   .memory/commands.md
  created   .memory/decisions.md
  created   .memory/pitfalls.md
  created   .memory/product.md
  created   .memory/workflow.md
  created   AGENTS.md
  created   CLAUDE.md
  created   .gitignore
  written   .agents/shield.manifest

Dry run complete: 33 change(s) would be made.
`;

// The same run in a folder that already has an AGENTS.md (the `added` lines
// are left out here; they are the same as above).
export const existingAgentsDryRun = `Dry run: nothing will be changed.
Installing shield 0.28.0 into /tmp/demo for: claude (roles: architect developer reviewer tester)
  note      this isn't a git repository; shield's branch and review steps work best with git
  created   .memory/workflow.md
  updated   AGENTS.md
  created   CLAUDE.md
  created   .gitignore
  written   .agents/shield.manifest

Dry run complete: 33 change(s) would be made.
`;

// `--update --dry-run` on a current installation.
export const upToDateDryRun = `Dry run: nothing will be changed.
Updating shield 0.28.0 to 0.28.0 in /tmp/demo for: claude (roles: architect developer reviewer tester)

Already up to date.
`;

// shield 0.28.0's stderr when an unmanaged .agents/README.md is in the way.
export const clashStderr = `These files already exist and were not installed by shield:
  .agents/README.md
error: nothing was changed. Move them aside, or rerun with --force to back them up and replace them.
`;

// shield 0.28.0's stderr for `--roles design`.
export const missingRolesStderr =
    'error: Missing roles: designer needs architect. Choose from roles (architect designer information-architect ux-designer developer reviewer tester product-owner product-manager market-researcher evidence-reviewer venture-planner job-scout job-matcher marketing-strategist lead-researcher outreach-writer solutions-consultant proposal-writer technical-auditor), groups (engineering, design, product, venture, career, marketing, sales) or all.\n';

/** Forge's reading of shield 0.28.0's catalogue, cut down. */
export const fakeGroups: ShieldGroup[] = [
    {
        id: 'engineering',
        name: 'Engineering',
        roles: ['Architect', 'Developer', 'Reviewer', 'Tester'],
    },
    {
        id: 'design',
        name: 'Design',
        roles: ['Designer', 'Information Architect', 'UX Designer'],
    },
    { id: 'career', name: 'Career', roles: ['Job Scout', 'Job Matcher'] },
];

export interface RunnerResult {
    code: number;
    stdout: string;
    stderr: string;
}

export interface FakeShield {
    run: ShieldRunner;
    calls: { args: string[]; cwd: string }[];
}

/**
 * A stand-in for shield's installer. Records every call and answers the dry
 * run and the real run with the results given (by default, a fresh install
 * that succeeds).
 */
export const fakeShield = ({
    dryRun = { code: 0, stdout: freshDryRun, stderr: '' },
    install = { code: 0, stdout: 'Installed.\n', stderr: '' },
}: { dryRun?: RunnerResult; install?: RunnerResult } = {}): FakeShield => {
    const calls: FakeShield['calls'] = [];

    return {
        calls,
        run: async (args, cwd) => {
            calls.push({ args: [...args], cwd });

            return args.includes('--dry-run') ? dryRun : install;
        },
    };
};
