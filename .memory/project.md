# Project

## Purpose

`forge` is a CLI and library that sets up the maintainer's frequently used tools and configs in any codebase, such as agent instructions (AGENTS.md), skills and tool configuration. It is published to npm as a public scoped package with a `forge` binary. Its users are the maintainer and anyone who installs the package to scaffold their own projects.

Status (12/12/2026): runs 1 to 4 (Prettier, ESLint, Hola, Primer), the Prettier plugin multi-select (with the Tailwind plugin when detected), oxlint (replacing ESLint), Forge's own tooling, Primer 0.3.0 with skills, the all-in-one picker, `forge add shield` and `forge update shield` with the memory migration offer (shield 0.31.1) are built. Later, to discuss: Primer skill updates and package-manager upgrades in `forge update`. Next: agent merging of hand-written configs.

## Stack

- Languages: TypeScript (strict, ESM only: `"type": "module"`), compiled with TypeScript 7 (`typescript@^7`)
- Frameworks: `citty` (CLI command parsing), `@clack/prompts` (interactive prompts), the maintainer's shared `cli-kit` package (prompt wrappers that throw `PROMPT_CANCELLED` / `PROMPT_NEEDS_TERMINAL`, `promptScope`, and `package.json` readers)
- Platform and hosting: Node.js. `.node-version` pins 26, and `engines` requires >=22.18.0 (raised from 22.13 in 0.5.0 to match shield and oxlint TS configs). Distributed as an npm package with public access.
- Package manager: pnpm (12.x seen locally). A `minimumReleaseAge` policy is active (see `pnpm-workspace.yaml`).
- Build: `tsdown` (unbundled ESM output to `dist/*.mjs` with `.d.mts` types)
- Test tools: Vitest 5 (`vitest run`). There is no Vitest config file yet, so the defaults apply.
- Formatting: Prettier 3 with the maintainer's shared config, `prettier-plugin-packagejson` and `@ianvs/prettier-plugin-sort-imports` (the same `prettier.config.mjs` `forge add prettier` writes; a test keeps them equal)
- Linting: oxlint ~1.97 with `@jakezneal/oxlint-config` (`oxlint.config.ts`, which ignores `.claude/`), `pnpm lint` = `oxlint --deny-warnings`, run in CI (and so before releases). Findings are fixed only when the change is exactly equivalent; otherwise a single-rule `oxlint-disable-next-line` with a reason.

## Architecture

The intended architecture, based on `package.json`. None of these files exist yet.

- `src/index.ts`: library entry, built to `dist/index.mjs` and `dist/index.d.mts` (the package's `exports["."]`).
- `src/cli.ts`: CLI entry, built to `dist/cli.mjs` (the `forge` binary in `bin`). Expected flow: `citty` parses the commands, `cli-kit` prompts ask the questions, and the CLI writes tool and config files into the target codebase.
- `templates/`: files shipped in the package (listed in `files`) that the CLI copies or renders into target codebases.
- `tsdown` builds with `--unbundle`, so `dist/` mirrors the module structure of `src/`.

## Important paths

- `src/`: all source code. `tsconfig.json` includes only `src`.
- `src/index.ts`: library entry (planned)
- `src/cli.ts`: CLI entry and `forge` binary (planned)
- `templates/`: files the CLI installs into target codebases (planned, published)
- `dist/`: build output (gitignored, published)
- `package.json`: the `exports`, `bin`, `files` and `engines` fields define the published package
- `prettier.config.mjs`: Forge's own Prettier config (shared config plus the packagejson and sort-imports plugins)
- `oxlint.config.ts`: Forge's own oxlint config
- `src/project/`: shared helpers for target projects (package.json read/write, package-manager detection, safe file writes, install runner)
- `src/tools/`: the tool registry (`src/tools/index.ts`; its order is the run order); one folder per tool (`src/tools/prettier/`, `src/tools/oxlint/`, `src/tools/hola/`, `src/tools/primer/`, `src/tools/shield/`)
- `src/project/version.ts`, `src/project/scripts.ts`: shared version-range and npm-script helpers
- `src/commands/add.ts`: the `forge add [tool...]` command
- `src/commands/pick.ts`: the all-in-one picker (`pickTools`), used when no tools are named
- `src/tools/status.ts`: `setUpStatus` and `ALREADY_SET_UP`; each tool's `index.ts` exports an `is<Tool>SetUp` check next to `hasChanges`
- `src/agent/claude.ts`: the `claude -p` runner (no shell, prompt on stdin, read-only or no tools, `--restricted`, timeout and output caps, SIGTERM then SIGKILL, abort signal, exit hook)
- `src/tools/primer/`: the Primer tool (Primer 0.3.0 rendered in a temp folder with stand-in files and a detection check; `skills.ts` writes chosen skills into `.claude/skills/<name>/`; context gathered by Claude Code or questions; AGENTS.md merge with diff and lost-lines review)
- `src/tools/prettier/plugins.ts`, `ask.ts`: the Prettier plugin offer (packagejson, sort-imports, Tailwind when detected), mention detection, pick, and the multi-select
- `src/tools/hola/`: the Hola tool: config detection over Hola's 40 c12 lookup paths (`detect.ts`), Forge-asked questions (`ask.ts`), path and prefix validation (`settings.ts`), exclusive-create `.hola.config.js` (`render.ts`)
- `src/tools/shield/`: the shield tool: resolves and spawns `@jakezneal/shield`'s bin (`run.ts`), reads its catalogue, parses its `--dry-run` output into a plan (`plan.ts`), detects agent tools and symlinked folders (`detect.ts`); reads the manifest header (`manifest.ts`), updates an install (`update.ts`) and offers the memory migration (`memory.ts`); `test/shield-contract.test.ts` runs against the installed package
- `src/commands/`: the CLI commands, `add.ts` and `update.ts`, sharing `shared.ts`
- `test/`: Vitest tests on temporary fixture projects; `test/helpers/project.ts` is the fixture helper
- `vitest.config.ts`: includes `test/**/*.test.ts`
- `pnpm-workspace.yaml`: pnpm settings, including `minimumReleaseAgeExclude`

## High-risk areas

Changes here get the most careful treatment: when shield plans them, the heaviest model scenario in `.agents/models.md`.

- `src/project/files.ts`, `src/project/package-json.ts` and `src/tools/**`: code that writes, replaces, appends to or deletes files in the target codebase. A mistake can destroy a user's existing config or files.
- `package.json` publishing fields (`exports`, `bin`, `files`, `engines`) and `prepack`: a mistake ships a broken or incomplete package to npm.

## External services

- npm registry: the package is published publicly. Use `pnpm pack` to check the tarball contents locally, and never publish from a shield run.

## Conventions

- Writing: British English (UK spelling, dates as DD/MM/YYYY, currency in £) for agent reports and documentation. User-facing copy follows the product's own locale.
- Code: ESM only. Strict TypeScript with `noUncheckedIndexedAccess` and `verbatimModuleSyntax` (use `import type` for type-only imports). 4-space indentation in JSON. Prettier formats `ts`, `md` and `json`, and organises imports.
- Prompts: use the `cli-kit` wrappers rather than `@clack/prompts` directly, so cancellation and a missing terminal are handled consistently.
- Branch names: `shield/<slug>` for shield runs.
- Commit messages: Conventional Commits combined with gitmoji, subject in the past tense: `<gitmoji> <type>(<scope>): <past-tense summary>`. The scope is optional. Use the Unicode emoji, not the `:shortcode:`.
