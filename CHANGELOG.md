# @jakezneal/forge

## 0.7.0

### Minor Changes

- 57ce2b2: New `forge update [tool...]` command, which updates tools Forge set up earlier to the versions this Forge includes. Only shield can be updated so far: `forge update shield` shows shield's own update plan, keeps the files you edited (with shield's new version beside each as `<file>.shield-new`), and refuses when the project has a newer shield than Forge's. Afterwards, it offers to move shield's older memory logs (`.memory/decisions.md` and `.memory/pitfalls.md`) into `.memory/records/`, asking separately and never with `--yes`. `forge add shield` on an existing installation now points to `forge update shield`, and the bundled shield is now 0.31.1. The library exports `updateShield`.

## 0.6.0

### Minor Changes

- b2ee6e5: `forge add prettier` offers `prettier-plugin-tailwindcss`, ticked, when the project uses Tailwind CSS, and always lists it last in `plugins`.

## 0.5.0

### Minor Changes

- 0ab9560: Running `forge` or `forge add` without tool names opens a picker of every tool, with the tools not yet set up ticked (Hola only in React or Vue projects). `--yes` without tool names exits with an error. Naming tools works as before.
- b7ad850: `forge add shield` installs the shield agent team from `@jakezneal/shield` 0.28.0: it asks which role groups and agent tools to set up, shows shield's own plan, then runs shield's installer. It leaves an existing installation alone, stops before shield writes anything if `.agents`, `.memory`, `.skills`, a chosen tool's folder or anything already on the way to a file in shield's plan (such as `.claude/skills`) is a symlink or a file instead of a folder (and names the link, rather than suggesting shield's `--force`, when shield refuses a file behind one), works without a `package.json`, and needs Node.js 22.18 or later. shield is also in the `forge add` picker, ticked unless it's already set up. Library: `addShield`.
- 5dbfa5c: Forge now needs Node.js 22.18 or later (it was 22.13), matching `@jakezneal/shield` and oxlint's TypeScript config loading. On Node 22.13 to 22.17, npm warns when installing Forge.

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
