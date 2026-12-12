# Commands

Commands verified to work in this project. Mark anything not yet run as `unverified`, and date verified entries.

## Setup

```sh
pnpm install                 # verified 07/12/2026
```

## Build

```sh
pnpm build                   # verified 07/12/2026; tsdown writes dist/*.mjs and .d.mts files, and dist/cli.mjs starts with the shebang
pnpm clean                   # unverified; deletes node_modules and dist
pnpm pack                    # unverified; runs prepack (pnpm build), then writes a tarball. Use it to check published contents
```

## Test

```sh
# full suite:
pnpm test                    # verified 11/12/2026; 1503 tests in 52 files (see pitfalls: flaky runClaude timeout tests)
# single file or test:
pnpm vitest run test/<file>.test.ts           # verified 07/12/2026
pnpm vitest run -t "test name"                # unverified
```

## Lint, format and type check

```sh
pnpm typecheck               # verified 07/12/2026; tsc --noEmit over src, test and vitest.config.ts
pnpm exec prettier --check src test vitest.config.ts tsconfig.json   # verified 07/12/2026; check only. The project-wide "**/*.{ts,md,json}" glob fails on 23 shield and agent .md files
pnpm exec prettier --find-config-path package.json                  # verified 07/12/2026; prints prettier.config.mjs
pnpm format                  # never run it: its glob rewrites shield and agent .md files; prettier --write on ts, md and json. Rewrites files
pnpm lint                    # verified 08/12/2026; oxlint --deny-warnings, 0 findings on 101 files. In agent shells (AI_AGENT or CLAUDECODE set) oxlint prints no summary: use `env -u AI_AGENT -u CLAUDECODE pnpm lint` or rely on the exit code
pnpm lint:fix                # verified 08/12/2026 on a scratch copy; oxlint --fix
pnpm run check               # verified 08/12/2026; Prettier --check over src, test, configs, package.json, README.md, .changeset, .github, prettier.config.mjs, oxlint.config.ts
pnpm pack --dry-run          # verified 10/12/2026; tarball is dist/** plus CHANGELOG.md, LICENSE, package.json, README.md (95 files; 83 on base 0ab9560)
```

## Run locally

```sh
pnpm play                    # unverified; jiti ./src/cli.ts, runs the CLI from source without building
pnpm play <args>             # unverified; passes arguments to the CLI
node dist/cli.mjs            # verified 07/12/2026; runs the built CLI after pnpm build (--help, --version, add prettier)
```

## Notes

- Run the CLI from source against a scratch project without writing jiti's cache (verified 07/12/2026): from the scratch project, `env -u NODE_ENV -u TEST NO_COLOR=1 JITI_FS_CACHE=false node /Users/jake/Code/personal/forge/node_modules/jiti/lib/jiti-cli.mjs /Users/jake/Code/personal/forge/src/cli.ts add prettier --yes`. Put any fake package manager first on `PATH`, before the fnm Node folder, which has its own `pnpm` (verified 11/12/2026).
- `pnpm typecheck` and `pnpm exec prettier --check <paths>` write nothing to the working tree.
- Run the built CLI with a fake package manager: put a script named `pnpm` first on `PATH` that appends `$*` to a log and exits 0, then run `env -u NODE_ENV -u TEST NO_COLOR=1 node /Users/jake/Code/personal/forge/dist/cli.mjs add eslint --yes` from a fixture with a `pnpm-lock.yaml`. Verified 07/12/2026.
- Drive Hola's five questions plus the confirm in a pseudo-terminal: pipe `sleep 3; \r; sleep 1.5; \r; sleep 1.5; \r; sleep 1.5; <path>\r; sleep 1.5; <prefix>\r; sleep 2; \r` into `script -q /dev/null sh -c 'stty cols 160 rows 50; env -u NODE_ENV -u TEST NO_COLOR=1 node /Users/jake/Code/personal/forge/dist/cli.mjs add hola'`. Verified 08/12/2026.
- Every Vitest run rewrites `node_modules/.vite/vitest/<hash>/results.json`. Read-only checks can run source through jiti with its file cache off instead. Verified 08/12/2026.
- Compare a change's build output without touching `dist/`: `./node_modules/.bin/tsdown src/index.ts src/cli.ts --unbundle --dts --no-clean -d <scratch dir>`, then `diff -rq dist <scratch dir>`. Verified 08/12/2026.
- List test names without running them (to check none were removed): `./node_modules/.bin/vitest list --cache=false --fsModuleCache=false <files>`. Verified 08/12/2026. It leaves out `test.skipIf(...)` tests and shows each `test.each` once, so compare the run's test count too (09/12/2026: `test/tool-status.test.ts` lists 21, runs 27).
- Primer's own CLI is an offline byte-equality reference: in a copy of the fixture, `node /Users/jake/Code/personal/forge/node_modules/@jakezneal/primer/dist/cli.mjs --yes --description "<d>" [--skills all]`. Verified 08/12/2026.
- In `expect` harnesses, `log_file` with `log_user 0` captured nothing; use `log_user 1` and redirect stdout to a file. Verified 08/12/2026.
- In zsh, `${PIPESTATUS[0]}` is empty; run a command on its own to get its exit code.
- In zsh, an empty unquoted variable is dropped from a command's arguments; run expect harnesses under bash with quoted arguments (a misfire once wrote into `dist/cli.mjs`; rebuild if one does).
- A read-only focused test run: `./node_modules/.bin/vitest run --cache=false --fsModuleCache=false <files>` writes no Vitest cache, though it still creates and removes a temporary file in the gitignored `node_modules/.vite-temp`. Verified 08/12/2026.
- `/usr/bin/expect` drives clack prompts more reliably than piped sleeps: `set stty_init "cols 160 rows 60"`, `spawn`, match the active glyph (`◆  <message>`; matching the message text alone also matches the submitted `◇` line and sends extra keys, re-checked 09/12/2026), and use `log_file -a` to capture output. Run harness loops under bash (zsh doesn't word-split `$var`). Verified 08/12/2026.
- To drive `forge add prettier` under `expect`: match `◆  Which Prettier plugins should Forge add?` then `◆  Set up Prettier?`; down is `\033[B`, space toggles, Enter submits. Verified 11/12/2026.
- To signal Forge's own process in a pty run, start it with `node --import file://<preload.mjs>` where the preload writes `process.pid` to a file. Verified 08/12/2026.
- In agent shells `grep` may be a function running Claude Code's bundled ugrep; use `command grep` or a Node scan for byte checks (BOMs, control characters).
- Drive a clack confirm in a pseudo-terminal by piping keys with delays: `(sleep 4; printf '\r'; sleep 40) | script -q /dev/null sh -c 'stty cols 140 rows 50; <cmd>'` (`n` declines). Verified 07/12/2026.

- Node.js 26 per `.node-version` (`engines` requires >=22.18.0 from 0.5.0). pnpm 12.x is installed locally.
- No environment variables are needed.
- Interactive prompts need a terminal. Without one, the `cli-kit` wrappers throw `PROMPT_NEEDS_TERMINAL`, so automated runs must use flags or non-interactive paths.
- Prettier 3 respects `.gitignore` by default, so `pnpm format` skips the gitignored shield folders.
- In agent shells neither a non-login nor a login zsh has `node` or `pnpm` on PATH. Use `export PATH="$HOME/.local/share/fnm/node-versions/v26.13.1/installation/bin:$HOME/Library/pnpm/bin:$PATH"` (verified 09/12/2026).
- To check a read-only code path starts no process, mock `node:child_process` by spreading the actual module and wrapping each function in `vi.fn`, as `test/tool-status.test.ts` does (verified 09/12/2026).
- To see which files a round touched, compare ctime (`stat -f '%Sc' <file>`), not mtime: a `cp -p` restore keeps the old mtime (verified 09/12/2026).
- Base pack list without touching the main checkout's `dist/`: `git archive <base> | tar -x -C <scratch>`, link `node_modules` from the main checkout, then `pnpm pack --dry-run` there (verified 10/12/2026).
- Log a child process's arguments, cwd, shell, stdio and env from the built CLI with a `node --import` preload that wraps `child_process.spawn` and calls `module.syncBuiltinESMExports()` (verified 10/12/2026). In an `expect` pseudo-terminal run, export `NODE_OPTIONS="--import=file://<preload.mjs>"` (and the preload's log path) before `expect` instead.
- Drive `addShield` with the real shield and a scripted `confirm`: `pnpm build`, then a scratch script importing `<checkout>/dist/index.mjs` (verified 10/12/2026).
- Test a package that won't resolve with `vi.mock('node:module')` so `createRequire` returns a mocked `resolve` (`test/shield-resolve.test.ts`, verified 10/12/2026).
- A real old shield install (network needed): `pnpm dlx @jakezneal/shield@0.28.0 --project <scratch> --roles engineering --tools claude` (verified 12/12/2026). Never run `forge update shield` on the Forge checkout itself.
- clack 1.x confirms submit on `y` or `n` alone; in `expect`, sending `y` then `\r` leaks the Enter into the next prompt (verified 12/12/2026).
- `pnpm test` ran 1703 tests in 59 files, and `pnpm pack --dry-run` lists 102 files (verified 12/12/2026).
- Pseudo-terminal `forge add shield`: match `◆  Which shield roles should Forge install?`, `◆  Which agent tools should shield set up?` and `◆  Set up shield?`; for design only, space, down (`\033[B`), space, Enter (verified 10/12/2026).
