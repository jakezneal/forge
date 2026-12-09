# @jakezneal/forge

## 0.4.0

### Minor Changes

- c51415f: forge add primer uses Primer 0.3.0: its new template and context fields, and an interactive offer of its skills. Library: PrimerSettings has new required keys, and addPrimer takes chooseSkills.

## 0.3.0

### Minor Changes

- aae8657: Replace `forge add eslint` with `forge add oxlint`, which installs oxlint and `@jakezneal/oxlint-config`, writes `oxlint.config.ts` (or `.mts`) and adds `lint` / `lint:fix` scripts. It works with TypeScript 7 and leaves an existing ESLint setup alone. `forge add eslint` and the `addEslint` library function are removed.
- 9370e6b: `forge add prettier` now offers two Prettier plugins, both ticked to start and each optional: `prettier-plugin-packagejson`, which sorts `package.json` keys, and `@ianvs/prettier-plugin-sort-imports`, which sorts imports. With `--yes`, both are added. `prettier-plugin-organize-imports` is no longer added to TypeScript projects; a config that already lists an import sorter keeps it and isn't offered sort-imports. The next `prettier --write` may re-sort `package.json` keys and imports. In the library, `addPrettier` takes a `choosePlugins` option to pick the plugins (without it, every offered plugin is added), and its result has a new `plugins` field listing the plugins in the config or snippet.

## 0.2.0

### Minor Changes

- 6a32233: Add `forge add primer`, which writes `AGENTS.md` and `CLAUDE.md` with Primer. Claude Code can read the codebase (read-only, with your consent) to fill in the context, and can merge Primer's rules into an existing `AGENTS.md` after you review the diff.
