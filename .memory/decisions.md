# Decisions

Durable project decisions and why they were made. Newest first.

### 07/12/2026: How `forge add eslint` behaves (superseded 08/12/2026: `forge add eslint` was removed in favour of `forge add oxlint`)

- **Decision**: Forge installs fixed ranges (`eslint@^9.30.1`, `typescript-eslint@^8.74.0`, `-basic@^0.2.0` or `-vue@^0.4.0`, `typescript@~6.0.0` only when TypeScript is missing, `eslint-config-prettier@^10.1.1` only when Prettier is declared) and writes `eslint.config.mjs` ignoring `dist/`, `build/` and `coverage/`. It stops with nothing changed on ESLint 8 or older (no migration), ESLint 10, TypeScript outside 4.8.4 to 6.0, or `typescript-eslint` other than 8. Old `.eslintrc*` files and the `eslintConfig` key are left alone with a note.
- **Context**: The shared configs are flat-config and TypeScript-only, with narrow peer ranges.
- **Alternatives considered**: Migrating `.eslintrc` rules; stopping when TypeScript is missing; following `.gitignore` via `@eslint/compat`; never adding `eslint-config-prettier`.
- **Consequences**: TypeScript 7 projects, including Forge itself, can't get the shared ESLint config yet.
- **Revisit when**: The shared configs support TypeScript 7 and ESLint 10.

### 07/12/2026: `forge add` runs tools in registry order

- **Update (08/12/2026)**: the order is now `prettier`, `oxlint`, `hola`, `primer`. Primer runs last so `AGENTS.md` lists the scripts the others add.

- **Decision**: Tools run in the order of `src/tools/index.ts` (prettier, then eslint), whatever order they are typed in, so ESLint can see Prettier and add `eslint-config-prettier`.
- **Context**: ESLint's setup depends on whether Prettier is present.
- **Alternatives considered**: Running in typed order and passing a "Prettier requested" flag.
- **Consequences**: New tools must be placed in the registry in dependency order.
- **Revisit when**: Tools need a real dependency graph.

### 07/12/2026: Never upgrade a shared ESLint config an existing config uses (superseded 08/12/2026: the ESLint tool was removed)

- **Decision**: When an existing `eslint.config.*` already uses `-basic` or `-vue` at an old version, Forge keeps that version and prints the edit and install needed (`change [vue] to [...vue] … then install …@^0.4.0`). It also skips the "lints TypeScript files only" line then, because the kept version lints other files. Created and hand-written configs are still upgraded.
- **Context**: Old versions export an object and new ones an array, so upgrading breaks the existing config.
- **Alternatives considered**: Upgrading with a warning; upgrading silently.
- **Consequences**: Known limits: an existing config whose shared package isn't declared, and several or symlinked configs on the old version, still get the new range.
- **Revisit when**: Agent-assisted config merging exists.

### 07/12/2026: How Forge installs tools

- **Decision**: Forge's own code does the installs. An agent is used only for codebase context for primer and, later, for merging hand-written configs. The agent runs through an installed agent CLI (`claude -p` with read-only tools and `--json-schema`), not the API.
- **Context**: Plain cases should be fast, repeatable and testable without an AI call. Judgement calls go to the agent.
- **Alternatives considered**: An agent doing every install; the Anthropic API directly; never launching an agent.
- **Consequences**: Hand-written JS, TS, YAML, TOML and JSON5 configs are "manual" (Forge prints a snippet) until agent merging exists.
- **Revisit when**: Agent merging is built (run 4 or a run 6).

### 07/12/2026: Order and safety of changes in target projects

- **Decision**: Plan, then confirm, then install, then write. New files use exclusive create. `package.json` and appended files are replaced atomically and keep their mode. Symlinks and non-regular files are never written or deleted. An old config is deleted last, and only with consent or `--force`.
- **Context**: Forge edits other people's projects (a high-risk area).
- **Alternatives considered**: Writing first and installing last (a network failure would leave configs pointing at missing packages).
- **Consequences**: A write failure after a successful install leaves a partial setup.
- **Revisit when**: A transactional rollback is needed.

### 07/12/2026: Existing config options are kept as overrides

- **Decision**: When adding a shared config, Forge keeps the project's existing options as overrides after the shared config and lists them. It always writes an ESM `prettier.config.mjs`. The same rule applies to ESLint.
- **Context**: Avoid losing settings or reformatting a codebase unexpectedly.
- **Alternatives considered**: The shared config winning; asking option by option.
- **Consequences**: Users may need to delete overrides they don't want.
- **Revisit when**: Never, unless the user changes their mind.

### 07/12/2026: Existing `.prettierignore` gets missing lockfile lines appended

- **Decision**: Forge appends only the missing lockfile names, at the end under `# Lockfiles`, never removing or reordering lines. It keeps EOL, BOM and final-newline state.
- **Context**: Without these lines, Prettier reformats lockfiles with the shared 4-space indent.
- **Alternatives considered**: Leaving an existing file alone; merging into an existing section.
- **Consequences**: Glob forms such as `*.lock` aren't recognised, so a redundant line may be added.
- **Revisit when**: Glob-aware matching is needed.

### 08/12/2026: How `forge add hola` behaves

- **Decision**: Forge never runs `hola init`. It installs `@jakezneal/hola@^1.11.0` when it isn't declared (a declared Hola is never upgraded or version-checked), and adds `"make:component": "hola make:component"` when the name is free. When none of Hola's 40 config paths exists (c12 3.3.4's order: `.hola.config`, `.hola.config.<ext>`, `.config/.hola`, `.config/.hola.<ext>`, `.config/.hola.config`, `.config/.hola.config.<ext>`, `.holarc`), it asks Hola's five questions itself (or uses exact-name detection with `--yes`; tests default on only with Vitest plus Storybook) and exclusive-creates a Prettier-clean `.hola.config.js`. `--yes` stops when no single framework (React or Vue) is detected. The default path is cleaned per segment (each trimmed, empty and `.` dropped) and every check except leading `/` runs on the cleaned value, limited to printable ASCII without quotes, backticks or backslashes (60 chars; prefix `^[A-Z][A-Za-z0-9]{0,19}$`). The first question says "(for Hola)". The make-component hint drops `ui/` when Forge set a default path and `App` when it set a prefix.
- **Context**: `hola init` has no flags, stops without a terminal, overwrites `.hola.config.js` and writes output the shared Prettier config rejects. Hola prepends `defaultPath` to the whole path and `prefix` to the name.
- **Alternatives considered**: running `hola init` interactively; changing Hola upstream first; Hola's substring framework detection.
- **Consequences**: a new Hola option needs a Forge change. Existing configs are never read, so the hint stays `ui/AppAlert` for them.
- **Revisit when**: Hola gains non-interactive `init` flags, or c12's lookup changes.

### 08/12/2026: How `forge add primer` behaves

- **Decision**: Forge drives published `@jakezneal/primer@^0.3.0` in-process (fields in one `FIELDS` table), renders into a private temp folder and does every write itself (exclusive create, byte-for-byte re-read, atomic replace). Interactively, Claude Code (`claude -p`, read-only tools, `--restricted`, `.env`/`.npmrc`/keys denied, prompt on stdin) gathers context after consent, and the user uses or edits it; otherwise detection plus questions. `--yes` never runs the agent and needs a usable `package.json` description. An existing `AGENTS.md` can be merged by Claude Code (no tools; the user reviews a diff, lost lines and notes; confirm defaults to No when lines are lost), replaced (diff first) or kept; `--yes` always keeps it and `--force` has no effect. An existing `CLAUDE.md` gets `@AGENTS.md` prepended. The detected `package.json` name is untrusted: if it fails the text rules, the folder name or `project` is used. Merge notes are limited in prompt and schema; over-long ones are shortened with `…`, extras dropped. Claude Code is stopped on timeout, overflow, abort or Forge exiting (SIGTERM, then SIGKILL after 2 s where possible).
- **Context**: Run 4. The user chose agent merging of existing AGENTS.md (Q3 C), which widens the 07/12/2026 agent-use decision.
- **Alternatives considered**: letting `prime()` write; one agent call for context and merge; `--yes --force` replacing without review; backups.
- **Update (08/12/2026, Primer 0.3.0)**:
  - The temp folder gets stand-in files (`package.json` with `packageManager` and an optional `make:component` script, otherwise a lockfile, plus an empty `go.mod`) taken from one detection snapshot at the start of planning. If Primer's detection there differs, Forge stops and writes nothing.
  - New context fields come from `FIELDS`. `ruleSets` and `toolingConfig` are detected, never asked; detected `toolingConfig` names that fail the item rules are dropped. Empty optional texts are left out (0.3.0 rejects `""`).
  - Skills: interactively, a multiselect offers Primer's skills not yet in `.claude/skills/<name>`, suggested ones ticked. Forge writes them itself (staging folder, `lstat` checks, rename) and never touches an existing skill folder. `--yes` installs none; only then does the result show `Suggested skills for this project: …`.
  - When `.claude` or `.claude/skills` isn't a real folder or Forge can't search it, no skills are offered and the result says `.claude/skills isn't a folder Forge can use, so Forge didn't offer Primer's skills`. A change between planning and writing stops with "…didn't add Primer's skills."
  - The "Primer is set up" check (for the picker) stays `AGENTS.md` plus the `CLAUDE.md` import: skills are optional.
- **Consequences**: A Primer 0.3.x patch that changes detection makes Forge stop safely until Forge is updated. Merges can drop or reword lines; they're always shown. `PrimerSettings` gained required keys (a minor bump on 0.x).
- **Revisit when**: Moving to a newer Primer, or adding Codex as a runner.

### 08/12/2026: Prettier plugins are a pre-ticked multi-select

- **Decision**: `forge add prettier` offers `prettier-plugin-packagejson` and `@ianvs/prettier-plugin-sort-imports` in one multi-select, both pre-ticked, in every project, with default options. `prettier-plugin-organize-imports` is no longer added, and `@prettier/plugin-oxc` isn't offered. A plugin a config already lists or mentions isn't offered, and sort-imports isn't offered when any import sorter is present. The question is asked only for create, migrate and manual configs, after the checks that can stop the run (including the migration consent / `--force` check), and only when the answer can change something. `--yes` and library use without `choosePlugins` add every offered plugin. Shared-config setups are never touched, so reruns stay no-ops; unticking never uninstalls.
- **Context**: organize-imports does nothing on TypeScript 7 and can't load without TypeScript; sort-imports works on both. Unused imports are left to oxlint's `no-unused-vars`.
- **Alternatives considered**: organize-imports for TypeScript only with a TS 7 note; offering both sorters; plugin-oxc.
- **Consequences**: Forge's own `prettier.config.mjs` matches (switched 08/12/2026). Changesets 3 formats release changes with the project's own Prettier, so Version Packages pull requests follow it.
- **Revisit when**: organize-imports supports TypeScript 7, or the shared Prettier config gains plugins.
- **Update (11/12/2026)**: `prettier-plugin-tailwindcss` is offered, ticked and last, only when the root `package.json` declares `tailwindcss`, any `@tailwindcss/*`, `@nuxtjs/tailwindcss` or the plugin itself; otherwise it is hidden (user's choice over "always offer, tick when detected", which would need `--yes` to add only ticked plugins). It is always listed last in the `plugins` Forge writes or suggests, including when migrating a config that listed it earlier, and the manual snippet adds "Keep prettier-plugin-tailwindcss last in plugins." `tailwindStylesheet` / `tailwindConfig` aren't set. Known limit (accepted): a migrated list containing `prettier-plugin-merge`, which must itself come last, is still reordered with Tailwind last.

### 08/12/2026: How `forge add oxlint` behaves

- **Decision**: `forge add eslint` is replaced by `forge add oxlint` (it now exits 1 pointing to oxlint; `addEslint` removed). Forge installs `oxlint@~1.97.0` and `@jakezneal/oxlint-config@^0.2.0`, upgrades an older declared or installed oxlint, and stops on 1.98 or later (the shared config's peer is `~1.97.0`). The installed version comes first; `catalog:` / `workspace:*` count as unreadable only when nothing is installed, so an older installed oxlint under `catalog:` is upgraded and pnpm replaces the `catalog:` spec (accepted by the user). It writes `oxlint.config.ts` when `package.json` has `"type": "module"`, otherwise `oxlint.config.mts`, extending the shared config and ignoring `dist/`, `build/`, `coverage/`, `node_modules/`; scripts `lint: oxlint --deny-warnings` and `lint:fix: oxlint --fix` when free. TypeScript is never installed or checked. Existing ESLint setups are left alone with a note (Q1); `.oxlintrc.json`/`.jsonc`, hand-written, symlinked or multiple configs are left alone with a snippet (Q2); no Vue rules until `@jakezneal/oxlint-config-vue` exists (Q3). Warns when Forge's Node can't load a TS config (below 22.18).
- **Context**: The user switched from ESLint to oxlint because the shared ESLint configs don't support TypeScript 7.
- **Alternatives considered**: `.oxlintrc.json` (can't extend a package); always `.ts` (fails under CommonJS); migrating or removing ESLint; converting JSON configs.
- **Consequences**: Known limits: a symlinked `.oxlintrc.json`, or all-JSON multiple configs, get TS-style advice; a config that only imports `@jakezneal/oxlint-config/plugin` counts as already set up. Each oxlint release past 1.97 stops Forge until the shared config's peer widens.
- **Revisit when**: `@jakezneal/oxlint-config` widens its peer range or a `-vue` variant ships.

### 08/12/2026: Forge uses its own Prettier and oxlint setup

- **Decision**: Forge's repository uses exactly the `prettier.config.mjs` that `forge add prettier` writes (a test enforces it) and an `oxlint.config.ts` extending `@jakezneal/oxlint-config` (ignoring `.claude/`, which shield owns). `pnpm lint` runs in CI and gates releases. Findings are fixed only with exactly equivalent changes; otherwise disabled per line with one rule and a reason. The shared rules are never changed locally.
- **Context**: Forge should use the setup it installs; ESLint couldn't lint TypeScript 7.
- **Alternatives considered**: disabling rules in the config; restructuring `runClaude` for a false positive; running `pnpm format`.
- **Consequences**: New code must pass lint and sorted imports. oxlint upgrades wait for the shared config's peer range.
- **Revisit when**: the shared oxlint config widens its peer range or changes rules.

### 09/12/2026: How the `forge add` picker behaves

- **Decision**: `forge add` with no tools, or bare `forge` (citty `default: 'add'`), opens one multi-select of the registry tools in registry order. A tool starts unticked with `already set up` when its read-only `status(cwd)` says so: Prettier, oxlint and Hola when Forge would change nothing; Primer when `AGENTS.md` exists and `CLAUDE.md` imports it. Hola is ticked only when `react`, `next`, `vue` or `nuxt` is declared, otherwise unticked with `no React or Vue found`. A status check that throws leaves the tool ticked, except Hola, where a throwing set-up check counts as not set up and the React or Vue rule decides. Ticked tools run exactly as named tools do, and a failing tool stops the run. `--yes` with no tools, or no terminal, exits 1 asking for tool names. Tool descriptions are "X with package" with no brackets, because they become clack hints.
- **Context**: Setting up several tools in one place; plan in `.shield/runs/2026-12-08-forge-picker/`.
- **Alternatives considered**: all tools ticked; Hola always ticked; `--yes` installing every tool.
- **Consequences**: Every `Tool` must implement `status(cwd)`, read-only, with no prompts, writes or processes. Every picker run runs every tool's status check, including tools the user won't pick: Prettier and oxlint plan, Hola plans only when it has a config, and Primer only reads `AGENTS.md` and `CLAUDE.md`. The notes show only on the focused row of an unticked tool (clack hint behaviour, accepted). An unknown first word (`forge prettier`) still fails with "Unknown command".
- **Revisit when**: a tool's set-up check needs prompts or network, or tools gain dependencies on each other.

### 10/12/2026: How `forge add shield` behaves (partly superseded 12/12/2026: the bundled shield is `^0.31.1`, and an existing install now points to `forge update shield`; see "How `forge update` behaves")

- **Decision**: Forge depends on `@jakezneal/shield` (`^0.28.0`, pinned per Forge release) and spawns its `bin` with `node`, no shell, stdin ignored. It reads role groups from `@jakezneal/shield/catalogue` (checked at run time). The plan is shield's `--dry-run` output; the defaults are the engineering roles and the detected agent tools (`.claude`/`CLAUDE.md`, `.codex`, `.cursor`; all three when none, and a `CLAUDE.md` holding only Primer's `@AGENTS.md` doesn't count). An existing install (`.agents/shield.manifest`) is left alone with a pointer to `npx @jakezneal/shield --here --update`. Forge never passes `--force`, `--update`, `--uninstall` or `--add-roles`; when shield suggests `--force`, Forge points to `npx @jakezneal/shield --here --force`. Forge refuses any symlinked folder shield would write through, top-level or on a planned path, and any non-folder where shield needs a folder (T1), before the confirm; when shield's dry run refuses, Forge checks the paths it lists and shows the symlink refusal instead of the `--force` advice (R10). shield runs last, after Primer. Needs Node 22.18; works without a `package.json`.
- **Context**: Set shield up alongside the other tools in one place; plan in `.shield/runs/2026-12-09-forge-shield/`.
- **Alternatives considered**: downloading from GitHub or copying shield's files into Forge; letting shield prompt with inherited stdio; a top-level-only symlink check.
- **Consequences**: Forge parses shield's text output, so a contract test runs against the installed version and drift stops safely. Each shield release Forge wants needs a Forge release.
- **Revisit when**: shield gains a machine-readable plan output, or its dry run checks symlinks and folder types itself.

### 12/12/2026: How `forge update` behaves

- **Decision**: `forge update [tool...]` updates tools Forge set up earlier to the versions bundled with the running Forge. Only shield can be updated so far (`Tool.update?`, `updatableToolNames`). For shield, Forge reads the `.agents/shield.manifest` header, refuses when the project's shield is newer than the bundled one, then runs `shield --update --dry-run`, refuses symlinks or non-folders on any planned path (including symlinked planned files and `<file>.shield-new`), confirms (defaulting to No when files are removed), and runs `--update`. It never passes `--force`, `--roles`, `--tools`, `--add-roles` or `--uninstall`. Once shield is current, if `.agents/scripts/shield-memory.mjs` is installed and `.memory/decisions.md` or `pitfalls.md` exists, Forge offers its own bundled script's `migrate`: dry run, a separate question (defaulting to No when any log, including a template-only or empty one, would be deleted), then `migrate --write`. It never migrates with `--yes` and only reports the pending entries. Cancelling that question counts as No. The script runs with `SHIELD_MEMORY_MAX_BYTES=1000000` (below Forge's 1 MiB capture). If its plan is still cut short and hides an existing log, Forge moves nothing. `.memory` and `.memory/records` must be real folders before the dry run and again before the write. After the write, each log's fate is read from the filesystem. `forge add shield` on an existing install points to `forge update shield`. The bundled shield is `^0.31.1`.
- **Context**: Update an installed shield without leaving Forge; plan in `.shield/runs/2026-12-12-update-installed-tools/`.
- **Alternatives considered**: folding updates into `forge add` (rejected: reruns of `forge add` must change nothing); fetching `@jakezneal/shield@latest` at run time (rejected: an untested version); running the project's copy of the memory script; letting `--yes` migrate memory.
- **Consequences**: Each shield release still needs a Forge release. Forge parses shield's update and memory output, which the contract tests pin.
- **Revisit when**: Primer skill updates or package-manager upgrades join `forge update` (the user wants to discuss both), or shield gains machine-readable output.

## Template

### DD/MM/YYYY: Decision title

- **Decision**:
- **Context**:
- **Alternatives considered**:
- **Consequences**:
- **Revisit when**:
