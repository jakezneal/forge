# Pitfalls

Traps future agents and people should avoid. Newest first.

### 11/12/2026: A fake pnpm is bypassed by fnm's own pnpm

- **Symptom**: A manual check with a fake `pnpm` really installs packages, and the fake's log stays empty.
- **Cause**: The fnm Node folder (`~/.local/share/fnm/node-versions/v26.13.1/installation/bin`) contains its own `pnpm`; if it comes first on `PATH`, the real one runs. A fake also never updates `package.json`.
- **How to avoid it**: Put the fake's folder before the fnm folder on `PATH`. For second-run checks, add the "installed" packages to `package.json` by hand.
- **How to check**: `command -v pnpm` prints the fake's path.

### 11/12/2026: prettier-plugin-tailwindcss falls back to its bundled Tailwind

- **Symptom**: Classes sort with default ordering, ignoring the project's theme (likely with `@nuxtjs/tailwindcss` under pnpm, unverified).
- **Cause**: The plugin resolves `tailwindcss` from the formatted file's folder; failing that it uses its bundled v3 (when a `tailwind.config.*` is found further up) or v4 with the default theme. Checked by reading the 0.8.1 bundle, not by installing.
- **How to avoid it**: Not a Forge failure; set `tailwindStylesheet` / `tailwindConfig` if sorting looks wrong.
- **How to check**: `getTailwindConfig` and `resolveTailwindPath` in the tarball's `dist/sorter-*.mjs`.

### 07/12/2026: Shared ESLint configs need fixed version ranges (historical: the ESLint tool was removed 08/12/2026)

- **Symptom**: `forge add eslint` produces a config that won't load.
- **Cause**: A bare `eslint` or `typescript` install gets ESLint 10 or TypeScript 7, which `@jakezneal/eslint-config-*` and `typescript-eslint` 8 don't support. Under pnpm's release-age rule, a bare `@jakezneal/eslint-config-basic` resolves to 0.1.1.
- **How to avoid it**: Use the ranges in `src/tools/eslint/packages.ts`.
- **How to check**: `npx eslint .` in the target project.

### 07/12/2026: Old shared ESLint configs export one object, not an array (historical: the ESLint tool was removed 08/12/2026)

- **Symptom**: `TypeError: Unexpected array` after upgrading the shared config.
- **Cause**: `-basic` 0.1.x and `-vue` 0.3.x export one config object (used as `[basic]` / `[vue]`); 0.2.0 and 0.4.0 export an array (used as `...basic` / `...vue`). The old versions also lint different files: `-basic` 0.1.x only ESLint's default JavaScript files, `-vue` 0.3.x only `**/*.vue`.
- **How to avoid it**: Forge never upgrades a shared config that an existing config uses (see decisions).
- **How to check**: Read the config's export and the installed version.

### 07/12/2026: `eslint-config-prettier/flat` exists only from 10.1.1 (historical: the ESLint tool was removed 08/12/2026)

- **Symptom**: `Cannot find module 'eslint-config-prettier/flat'`.
- **Cause**: 10.1.0's exports map lacks `./flat`, and 9.x and 10.0.x have no exports map.
- **How to avoid it**: Install `^10.1.1`, and upgrade older declared copies.
- **How to check**: `node_modules/eslint-config-prettier/package.json` version.

### 07/12/2026: ESLint 9 uses the first flat config it finds (historical: the ESLint tool was removed 08/12/2026)

- **Symptom**: Rules moved into one config file never apply.
- **Cause**: ESLint 9 looks for `eslint.config.js`, `.mjs`, `.cjs`, `.ts`, `.mts`, `.cts` in that order and uses the first.
- **How to avoid it**: Keep one config file, and name the one in use when giving advice.
- **How to check**: `ls eslint.config.*`.

### 07/12/2026: Package managers change files in the target project

- **Symptom**: `package.json` or `pnpm-workspace.yaml` differ from what Forge asked for.
- **Cause**: npm saves the resolved version, not the range passed (`eslint@^9.30.1` becomes `^9.39.5`); pnpm keeps the passed range unless the package was already declared. pnpm 12 adds a `minimumReleaseAgeExclude` entry to `pnpm-workspace.yaml` (creating it) when a range needs a version less than 24 hours old, and later Forge runs then add `--workspace-root`.
- **How to avoid it**: Don't expect exact ranges in tests or manual checks. Treat these as the package manager's changes, not Forge's.
- **How to check**: Diff `package.json` and `pnpm-workspace.yaml` after an install.

### 07/12/2026: Testing a failure part-way through a file operation

- **Symptom**: A test meant to cover a failed rename or delete never reaches that step.
- **Cause**: A read-only directory makes an earlier write fail first.
- **How to avoid it**: Mock `node:fs` in its own test file (`vi.mock('node:fs', async (importOriginal) => ({ ...actual, renameSync: vi.fn(actual.renameSync) }))`) and use `mockImplementationOnce` to make one call throw, as `test/files-rename.test.ts` does. For end-to-end checks on macOS, `chflags uchg <file>` makes `unlink` fail with EPERM (undo with `chflags nouchg`).
- **How to check**: Temporarily disable the cleanup and confirm the test fails.

### 07/12/2026: Literal BOM characters in edited source

- **Symptom**: A `\uFEFF` escape in a test turns into an invisible literal BOM character.
- **Cause**: Agent file-editing tools can write the character instead of the escape.
- **How to avoid it**: Use the escape, and check after editing.
- **How to check**: `LC_ALL=C grep -rln $'\xef\xbb\xbf' src test` prints nothing. Run it after creating files with the Write tool too, not only after edits (it happened again in a new file in run 2). The same happens to other escapes (U+202A to U+202E, U+2066 to U+2069, U+FFFD, U+2212, U+2028), which the BOM grep doesn't catch: scan for non-ASCII and control characters with a Node script built from numeric code points (run 4, 08/12/2026).

### 07/12/2026: `@jakezneal/prettier-config` 0.2.0 can't be `require`d

- **Symptom**: Loading the shared config from CommonJS fails.
- **Cause**: 0.2.0's `require` export points at a missing `dist/index.cjs`. pnpm's 24-hour release-age rule can still pick 0.2.0 over 0.3.0.
- **How to avoid it**: Load it only through ESM `import` (Forge always writes `prettier.config.mjs`).
- **How to check**: `node -e "require('@jakezneal/prettier-config')"` in a project with 0.2.0.

### 07/12/2026: CLI tests go quiet under Vitest

- **Symptom**: citty and clack print nothing when the CLI is spawned from a test.
- **Cause**: `NODE_ENV` and `TEST` in the environment silence consola.
- **How to avoid it**: Remove `NODE_ENV` and `TEST` from the child's environment and set `NO_COLOR=1`, as `test/cli.test.ts` does.
- **How to check**: Run `test/cli.test.ts`.

### 07/12/2026: `spawn` with `shell: true` and an args array prints DEP0190

- **Symptom**: Node 24 and later (seen on 26.13.1) print a deprecation warning on every call.
- **Cause**: Passing an args array with `shell: true`.
- **How to avoid it**: When a shell is needed (Windows package managers), pass a single command string with no args array. Forge's `src/project/install.ts` still does this on win32 (review finding R5).
- **How to check**: `node -e "require('child_process').spawn('echo',['hi'],{shell:true})"`.

### 07/12/2026: Smoke-testing interactive prompts

- **Symptom**: clack prompts wrap every character, or can't be driven, without a real terminal.
- **Cause**: No TTY, or a pseudo-terminal with no width.
- **How to avoid it**: Use `script -q /dev/null sh -c 'stty cols 140 rows 50; <cmd>'`.
- **How to check**: The prompt renders on one line.

### 07/12/2026: `pnpm lint` cannot run (resolved 08/12/2026: `pnpm lint` now runs oxlint)

- **Symptom**: The `lint` script fails.
- **Cause**: ESLint is neither a dependency nor configured.
- **How to avoid it**: Treat `pnpm lint` as unavailable until ESLint and a config are added, or the script is removed.
- **How to check**: `ls node_modules/.bin/eslint`.

### 07/12/2026: `package.json` publishing fields point at missing or doubtful paths

- **Symptom**: The published package may be incomplete or have wrong metadata.
- **Cause**: `files` lists `templates` and `CHANGELOG.md`, which don't exist yet. `repository.directory` is `"forge"`, which looks copied from a monorepo layout.
- **How to avoid it**: Check these before the first publish.
- **How to check**: `pnpm pack` and inspect the tarball.

### 07/12/2026: pnpm `minimumReleaseAge` refuses very new versions

- **Symptom**: Installing a package version published less than 24 hours ago fails.
- **Cause**: `minimumReleaseAge` is 1440 minutes.
- **How to avoid it**: Use an older version, or list the package under `minimumReleaseAgeExclude` in `pnpm-workspace.yaml`.
- **How to check**: Read `pnpm-workspace.yaml`.
- In target projects, pnpm 12 adds the too-new version to `minimumReleaseAgeExclude` in a new `pnpm-workspace.yaml` itself (seen with `@jakezneal/hola@1.11.0` before 08/12/2026 12:47 UTC).

### 08/12/2026: `hola init` can't be driven by Forge

- **Symptom**: Without a terminal, `hola init` stops and writes nothing; with one, it can overwrite an existing config, and its output fails `prettier --check`.
- **Cause**: It takes no flags, overwrites `.hola.config.js` with a plain write, writes no trailing commas or final newline, and importing `@jakezneal/hola` runs its CLI.
- **How to avoid it**: Write the config from Forge, as `src/tools/hola/` does.
- **How to check**: `npx hola init < /dev/null` stops with "Can't ask the setup questions without a terminal".

### 08/12/2026: c12 also finds Hola configs with no extension or in index folders

- **Symptom**: Forge misses a Hola config at `.config/.hola`, `.config/.hola/index.js` or `.config/.hola.config/index.js`, creates `.hola.config.js`, and Hola switches to it.
- **Cause**: c12 3.3.4's resolver (exsolve) tries the exact name, then `<name>.<ext>`, then `<name>/index.<ext>`.
- **How to avoid it**: List the extension-less names, and count anything at a path (file, folder, symlink) as an existing config.
- **How to check**: c12's `loadConfig({ name: 'hola', configFile: '.hola.config', cwd })` on a fixture.

### 08/12/2026: Hola's `make:component` path rules

- **Symptom**: A hint like `ui/AppAlert` makes `src/ui/ui/AppAlert/` or `AppAppAlert`.
- **Cause**: Hola 1.11.1 puts `defaultPath` in front of the whole path and `prefix` in front of the name, and requires two words (two capitals) only when no prefix is in use.
- **How to avoid it**: Build hints from the settings Forge wrote (see the Hola decision).
- **How to check**: Run the printed command with `--skipConfirmation` against a Forge-written config.

### 08/12/2026: Running `claude -p` safely in someone else's project

- **Symptom**: A target repo's hooks or MCP servers could run (`-p` skips the trust dialog); failures look like success.
- **Cause**: Project settings load by default. Failures still print a JSON result on stdout; login and API errors come back as `subtype: success` with `is_error: true` (2.1.331).
- **How to avoid it**: Use `--restricted` (2.1.248+), `--strict-mcp-config`, `--tools`, `--permission-mode dontAsk`, prompts on stdin. Check `is_error` and `subtype`, not only the exit code. State every length and count limit in both the prompt and `--json-schema`; Claude Code checks the schema with Ajv and retries up to 5 times (then `error_max_structured_output_retries`).
- **How to check**: `src/agent/claude.ts` and `test/agent-claude.test.ts`.

### 08/12/2026: clack 1.9.0's spinner and signals

- **Symptom**: A child process keeps running after Ctrl+C or a `kill` during a spinner.
- **Cause**: Keyboard Ctrl+C during a spinner calls `process.exit(0)` (raw-mode `block()`), so no SIGINT reaches children. A SIGINT/SIGTERM sent to the process is caught by the spinner's own listeners, which only cancel it.
- **How to avoid it**: Stop children from a `process.once('exit')` hook, and abort them from `spinner({ onCancel })`, as `runClaude` and `withSpinner` do.
- **How to check**: the R2 and R5 tests in `test/agent-claude.test.ts`.

### 08/12/2026: Primer quirks (0.1.0, still true in 0.3.0)

- **Symptom**: `prime()` rejects a run that only needs `CLAUDE.md`; repository text reaches the terminal.
- **Cause**: `prime()` checks the whole context even when `AGENTS.md` is skipped, and writes without exclusive create or atomic replace. `detectContext` returns the `package.json` name with only the ends trimmed.
- **How to avoid it**: Render into a temp folder with a stand-in context; treat the detected name as untrusted text.
- **How to check**: `src/tools/primer/render.ts`, `detect.ts`.

### 08/12/2026: Primer 0.3.0 renders from the folder it runs in

- **Symptom**: `AGENTS.md` rendered in an empty temp folder lacks the Hola command or the dependency-file line, or differs from `prime()` run in the project.
- **Cause**: `prime()` runs `detectContext` again on its `cwd`; the Hola command and the dependency-file phrase come only from that, not from the context. `parsePrimerContext` also rejects `""` texts.
- **How to avoid it**: Write stand-in files in the temp folder and check the detection matches (as `src/tools/primer/render.ts` does). Leave optional texts out rather than sending them empty.
- **How to check**: compare with Primer's own CLI in a copy: `node node_modules/@jakezneal/primer/dist/cli.mjs --yes --description "<d>" [--skills all]`, then `cmp`.

### 08/12/2026: `pnpm add` rewrites `minimumReleaseAgeExclude` entries

- **Symptom**: `pnpm-workspace.yaml` gains `'<pkg>@<old> || <new>'` after upgrading a package.
- **Cause**: `pnpm add <pkg>@<new range>` extends an existing exclude entry instead of replacing it.
- **How to avoid it**: Trim the entry to the new version by hand.
- **How to check**: `git diff pnpm-workspace.yaml` after `pnpm add`.

### 08/12/2026: Recursive `mkdirSync` follows a swapped parent symlink

- **Symptom**: Folders get created inside a symlink's target after `.claude` is swapped for a symlink mid-write.
- **Cause**: `mkdirSync(..., { recursive: true })` recreates missing parents through whatever the path now resolves to.
- **How to avoid it**: Create staging subfolders one level at a time, as `src/tools/primer/skills.ts` does.
- **How to check**: `test/primer-skills.test.ts`, ".claude swapped for a symlink while staging".

### 08/12/2026: `chmod 000` on a folder fails `lstat` on its children

- **Symptom**: Code that guards only the parent folder still crashes with EACCES.
- **Cause**: `lstat` of the folder itself succeeds; `lstat` of anything inside it fails.
- **How to avoid it**: Treat errors other than ENOENT on child paths as "can't inspect" too (`inspectSkills` in `src/tools/primer/detect.ts`). In tests, use `test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)` and restore the mode in a `finally`, or cleanup can't remove the folder.
- **How to check**: `test/primer-detect.test.ts`, "a folder Forge cannot search is blocked".

### 08/12/2026: clack 1.9.0 multiselect hints

- **Symptom**: An option's hint (such as `suggested`, or the picker's `already set up` and `no React or Vue found` notes) disappears.
- **Cause**: `multiselect` shows an option's `hint` only while it's ticked or focused.
- **How to avoid it**: Don't carry meaning only in a hint on options that may be unticked.
- **How to check**: `node_modules/@clack/prompts/dist/index.mjs` around line 480.

### 08/12/2026: `prettier-plugin-organize-imports` and TypeScript

- **Symptom**: Imports aren't sorted and no error appears; or, without TypeScript, Prettier can't load the plugin (yarn) or npm/pnpm pull in TypeScript 7.
- **Cause**: organize-imports 4.3.0 `require('typescript')`s at load and uses the language-service API, which TypeScript 7.0.2 doesn't export (only `lib/version.cjs`); the error is swallowed. Forge's own config switched to sort-imports on 08/12/2026.
- **How to avoid it**: Use `@ianvs/prettier-plugin-sort-imports`, which uses Babel.
- **How to check**: `DEBUG=1 pnpm exec prettier --stdin-filepath src/x.ts` on unsorted imports.

### 08/12/2026: `@prettier/plugin-oxc` clashes with import sorters

- **Symptom**: organize-imports stops working; npm refuses to install sort-imports alongside it.
- **Cause**: plugin-oxc makes its `oxc` parser the default for JS/TS, which organize-imports doesn't hook (either plugin order). sort-imports 4.7.1's optional peer is `@prettier/plugin-oxc ^0.0.4 || ^0.1.0`, so npm gives ERESOLVE with 0.2.x.
- **How to avoid it**: Don't add plugin-oxc.
- **How to check**: `npm i -D @prettier/plugin-oxc @ianvs/prettier-plugin-sort-imports`.

### 08/12/2026: tsdown drops type re-exports not reachable from `src/index.ts`

- **Symptom**: A type exported from a tool's `index.ts` (for example `PrettierPluginOffer`, `HolaAnswer`) is missing from `dist/index.d.mts`.
- **Cause**: tsdown's `.d.mts` output keeps only what `src/index.ts` exposes.
- **How to avoid it**: Export public types from `src/index.ts`.
- **How to check**: grep `dist/index.d.mts` after `pnpm build`.

### 08/12/2026: oxlint config files

- **Symptom**: oxlint ignores a config, refuses to run, or fails to load it.
- **Cause**: oxlint 1.97 only auto-finds `.oxlintrc.json`, `.oxlintrc.jsonc`, `oxlint.config.ts` and `oxlint.config.mts`, and refuses to run with two in one folder. `.oxlintrc.json` can't extend a package. `oxlint.config.ts` fails under `"type": "commonjs"` (what `npm init -y` writes) and warns with no `type`; `.mts` always loads. TS configs need Node 22.18 or later. Without a `.gitignore`, oxlint lints `node_modules`.
- **How to avoid it**: Write `.ts` only for ES modules, `.mts` otherwise; list `node_modules/` in `ignorePatterns`.
- **How to check**: `npx oxlint` in a fixture with and without `"type": "module"` and a `.gitignore`.

### 08/12/2026: `@jakezneal/oxlint-config` peer `~1.97.0`

- **Symptom**: npm stops with ERESOLVE; a newer oxlint can't be used.
- **Cause**: The shared config's peer is `oxlint ~1.97.0`, and oxlint releases weekly. pnpm 12 `add oxlint@<range>` also replaces a `catalog:` spec in `package.json`, leaving the catalog entry stale.
- **How to avoid it**: Install `oxlint@~1.97.0` in the same command as the shared config; widen the peer range upstream.
- **How to check**: `npm i -D @jakezneal/oxlint-config` in a project with oxlint 1.96 declared.

### 09/12/2026: A catch-all status wrapper hides guards

- **Symptom**: A test expecting a ticked status passes even when the tool's check throws.
- **Cause**: `setUpStatus` and Hola's `.catch(() => false)` treat a throw as not set up, so "returned false" and "threw" look the same.
- **How to avoid it**: In those tests, also assert that `is<Tool>SetUp(cwd)` resolves to `false`, after the `statusOf` call so its snapshot covers the check's first run (`test/tool-status.test.ts`).
- **How to check**: Remove the guard and see whether the test still passes.

### 09/12/2026: `runClaude` timeout tests are flaky under the full suite

- **Symptom**: `test/agent-claude.test.ts > runClaude (AC13)` "a timeout sends SIGTERM" and the SIGKILL grace-period test fail in a full parallel `pnpm test`.
- **Cause**: Timing-sensitive under load; seen 09/12/2026, passing when rerun alone and in the next full run.
- **How to avoid it**: Rerun the file alone before treating a failure there as a regression.
- **How to check**: `pnpm vitest run --cache=false test/agent-claude.test.ts`.

### 09/12/2026: Node won't strip types under node_modules

- **Symptom**: `ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING` when running a `.ts` file from an installed package.
- **Cause**: Node's TypeScript support skips `node_modules`.
- **How to avoid it**: Publish compiled JS (why `@jakezneal/shield` ships `dist/`).
- **How to check**: Run the same file from a plain folder and from `node_modules/<pkg>/`. Verified on Node 26.13.1.

### 10/12/2026: Shield makes Primer look set up

- **Symptom**: The picker shows Primer as `already set up` in a project that only has shield.
- **Cause**: shield writes `AGENTS.md` and an `@AGENTS.md` import in `CLAUDE.md`, which is exactly what `isPrimerSetUp` checks.
- **How to avoid it**: Run Primer before shield (registry order does this); name `primer` explicitly to add it later.
- **How to check**: `forge add shield --yes` in a fresh folder, then open the picker.

### 10/12/2026: `@jakezneal/shield` catalogue and engines shape

- **Symptom**: Forge can't read shield's catalogue, or the Node minimum drifts.
- **Cause**: 0.27.x had no `exports` and a single `catalogue` export. From 0.28.0, `@jakezneal/shield/catalogue` exports frozen named `groups` (`{ id, name, roles }`) and `roles` (`{ id, name, description, group, requires }`), and only `./catalogue` and `./package.json` are importable. `engines.node` is two-part (`>=22.18`).
- **How to avoid it**: Keep `readShieldCatalogue` and `SHIELD_MIN_NODE` in step with the pinned version; `test/shield-contract.test.ts` normalises the range and pins the shape.
- **How to check**: `pnpm vitest run test/shield-contract.test.ts`.

### 10/12/2026: shield writes through symlinked folders

- **Symptom**: shield's files appear outside the project.
- **Cause**: `@jakezneal/shield` 0.28.0 follows symlinked folders at any depth (`.claude`, `.claude/skills`, `.agents/skills -> ../.claude/skills`), and its dry run doesn't mention them. With `.agents/skills -> ../.claude/skills` it also backs up and replaces its own files without `--force`. Installing without `--force`, it never writes through a symlinked file (it refuses a clashing or dangling link and leaves identical or starter files alone), but `--update` writes through a linked file it recorded as its own.
- **How to avoid it**: Forge refuses before the dry run (`.agents`, `.memory`, `.skills` and the tools' folders, `symlinkedFolders`), after it (every existing folder on each planned path, `symlinkedFoldersOnPaths` in `src/tools/shield/detect.ts`), and when shield's dry run refuses (the paths shield lists in its stderr, read by `refusedPaths` in `run.ts`), so its `--force` advice is never shown for a path behind a listed link. Open gaps (10/12/2026): no re-check after the confirm (R9); planned paths outside the project are skipped, not refused (R11); when shield refuses on one path, a link or file elsewhere isn't checked, and the `npx @jakezneal/shield --here --force` Forge suggests runs outside Forge's guard (R14).
- **How to check**: A scratch project with `.claude/skills -> ../outside`, then `forge add shield --yes` must exit 1 with `outside/` empty.

### 10/12/2026: shield warns on stderr and still exits 0

- **Symptom**: Forge reports success, but part of shield's setup is missing.
- **Cause**: shield prints `warning:` lines (unmatched section markers, an unreadable `AGENTS.md` or `CLAUDE.md`, roles in `.memory/workflow.md`, rows in `.skills/tools.md`) with exit 0.
- **How to avoid it**: Read them with `shieldWarnings`; Forge shows them as `Note:` plan lines and as `warn` messages after the run.
- **How to check**: An `AGENTS.md` with `<!-- shield:start` and no end marker.

### 10/12/2026: shield's dry run misses a file where it expects a folder

- **Symptom**: `forge add shield` passes the plan, then fails part-way with `ENOTDIR` or `EEXIST`, leaving shield files with no `.agents/shield.manifest`; the next run refuses on shield's own unmanaged files.
- **Cause**: shield 0.28.0's `--dry-run` doesn't check that `.claude`, `.codex`, `.memory` or `.skills` is a folder. Forge guards it from 10/12/2026 (T1).
- **How to avoid it**: Forge refuses, with nothing changed, when `.agents`, `.memory`, `.skills`, a chosen tool's folder (`nonFolders`) or any part before the last of a planned path (`nonFoldersOnPaths`, after the dry run) exists but isn't a folder. Exception (R13, open): `.agents` as a file makes `isShieldInstalled` report installed (`lstat` gives ENOTDIR), so Forge says "already set up" and the suggested `--update` fails with "shield isn't installed". Still worth reporting to shield so its dry run checks folder types.
- **How to check**: `echo x > .codex`, then `forge add shield --yes` in an empty folder must exit 1 naming `.codex`, with only `.codex` left.

### 12/12/2026: shield's `--update` downgrades and has its own dry-run line format

- **Symptom**: An older Forge turns a newer shield install back into its bundled version, or the symlink checks look at the wrong paths.
- **Cause**: shield 0.28.0 to 0.31.1's `--update` doesn't compare versions (0.31.1 printed `Updating shield 0.32.0 to 0.31.1`), and an empty recorded version prints `Updating shield  to …`. In update dry runs, `kept` and `removed` lines carry a bracketed detail after the path, and some `kept` lines and every `skipped` line are notices shield doesn't count.
- **How to avoid it**: Compare the manifest's `# shield <version>` with the bundled version before any process starts (`updateShield`). Parse with `parseUpdateDryRun` (path = first token), never `parseDryRun`.
- **How to check**: `pnpm vitest run test/shield-update-parse.test.ts test/shield-contract.test.ts`.

### 12/12/2026: shield 0.31.1's memory `migrate` cuts its output and deletes blank logs

- **Symptom**: Forge's memory plan leaves out a log the write then moves and deletes, or calls a deleted log kept.
- **Cause**: `shield-memory.mjs` caps `migrate` and `migrate --write` output at 25,000 bytes (`MAX_LIST`, `… N more lines`), at about 100 entries, yet processes every log. `SHIELD_MEMORY_MAX_BYTES` raises or lowers the cap (it also sets `MAX_RECORD`, used only by `get`). Even at 1,000,000 a log of a few thousand entries is cut. `--write` also deletes a template-only or empty log whenever it runs, and 0.28.0 seeds blank `decisions.md` and `pitfalls.md`. The dry run doesn't check that `.memory/records` is a real folder; only `--write` refuses it (exit 1).
- **How to avoid it**: Forge spawns the memory script with `SHIELD_MEMORY_MAX_BYTES=1000000` (`spawnMemory`), skips the move when a cut hides an existing log, names logs that will be deleted, checks `.memory/records` itself, and reads each log's fate with `lstat` after the write.
- **How to check**: The contract test "logs whose plan is over 25 KB are shown and moved in full".

### 12/12/2026: A prompt after an applied change must catch cancel

- **Symptom**: Esc or Ctrl+C at a question asked after changes were made prints only `Cancelled` (exit 0), and the result of those changes is lost.
- **Cause**: cli-kit's `promptScope` handles `PROMPT_CANCELLED` by printing `Cancelled`. In @clack/core 1.6.0, Esc at a confirm also flips the shown value before cancelling, so the cancelled line shows the other answer. Ctrl+C doesn't flip it.
- **How to avoid it**: Catch `PROMPT_CANCELLED` in any prompt asked after a change and treat it as No (the shield memory question in `src/tools/shield/tool.ts`).
- **How to check**: An `expect` run of `forge update shield` with Ctrl+C at `◆  Move shield's older memory logs into records?` still prints the update result.

### 12/12/2026: Small test traps

- **Symptom**: Lint warnings or garbled test files after writing new tests.
- **Cause**: oxlint flags an empty arrow function (`() => {}`). The Write tool can put a literal U+202E into new files.
- **How to avoid it**: Put a comment inside empty arrow functions. Run the Node control and bidi scan after creating files.
- **How to check**: `env -u AI_AGENT -u CLAUDECODE pnpm lint`, and the BOM and bidi scan.

## Template

### DD/MM/YYYY: Pitfall title

- **Symptom**:
- **Cause**:
- **How to avoid it**:
- **How to check**:
