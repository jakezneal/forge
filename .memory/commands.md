# Commands

Commands verified to work in this project. Mark anything not yet run as `unverified`, and date verified entries.

## Setup

```sh
pnpm install                 # unverified
```

## Build

```sh
pnpm build                   # unverified; runs tsdown src/index.ts src/cli.ts --unbundle --dts. Fails until both entry files exist
pnpm clean                   # unverified; deletes node_modules and dist
pnpm pack                    # unverified; runs prepack (pnpm build), then writes a tarball. Use it to check published contents
```

## Test

```sh
# full suite:
pnpm test                    # unverified; vitest run. With no test files, Vitest exits non-zero
# single file or test:
pnpm vitest run src/path/to/file.test.ts      # unverified
pnpm vitest run -t "test name"                # unverified
```

## Lint, format and type check

```sh
pnpm typecheck               # unverified; tsc --noEmit. Currently fails with TS18003 because src/ is empty
pnpm exec prettier --check "**/*.{ts,md,json}"   # unverified; check only
pnpm format                  # unverified; prettier --write on ts, md and json. Rewrites files
pnpm lint                    # unverified; eslint . --max-warnings 0. ESLint is not installed, so this fails
```

## Run locally

```sh
pnpm play                    # unverified; jiti ./src/cli.ts, runs the CLI from source without building
pnpm play <args>             # unverified; passes arguments to the CLI
node dist/cli.mjs            # unverified; runs the built CLI after pnpm build
```

## Notes

- Node.js 26 per `.node-version` (`engines` requires >=22.13.0). pnpm 12.x is installed locally.
- No environment variables are needed.
- Interactive prompts need a terminal. Without one, the `cli-kit` wrappers throw `PROMPT_NEEDS_TERMINAL`, so automated runs must use flags or non-interactive paths.
- Prettier 3 respects `.gitignore` by default, so `pnpm format` skips the gitignored shield folders.
