# Pitfalls

Traps future agents and people should avoid. Newest first.

### 07/12/2026: Testing a failure part-way through a file operation

- **Symptom**: A test meant to cover a failed rename or delete never reaches that step.
- **Cause**: A read-only directory makes an earlier write fail first.
- **How to avoid it**: Mock `node:fs` in its own test file (`vi.mock('node:fs', async (importOriginal) => ({ ...actual, renameSync: vi.fn(actual.renameSync) }))`) and use `mockImplementationOnce` to make one call throw, as `test/files-rename.test.ts` does. For end-to-end checks on macOS, `chflags uchg <file>` makes `unlink` fail with EPERM (undo with `chflags nouchg`).
- **How to check**: Temporarily disable the cleanup and confirm the test fails.

### 07/12/2026: Literal BOM characters in edited source

- **Symptom**: A `\uFEFF` escape in a test turns into an invisible literal BOM character.
- **Cause**: Agent file-editing tools can write the character instead of the escape.
- **How to avoid it**: Use the escape, and check after editing.
- **How to check**: `LC_ALL=C grep -rln $'\xef\xbb\xbf' src test` prints nothing.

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

### 07/12/2026: `pnpm lint` cannot run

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

## Template

### DD/MM/YYYY: Pitfall title

- **Symptom**:
- **Cause**:
- **How to avoid it**:
- **How to check**:
