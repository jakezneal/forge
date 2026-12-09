# Pitfalls

Traps future agents and people should avoid. Newest first.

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

## Template

### DD/MM/YYYY: Pitfall title

- **Symptom**:
- **Cause**:
- **How to avoid it**:
- **How to check**:
