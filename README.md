# forge

A CLI and library that sets up my usual tools and configs in any codebase, new or existing. It installs the packages, writes the config files and adds the npm scripts, without overwriting anything you've already written.

## Tools

| Tool       | What Forge sets up                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `prettier` | `prettier` and `@jakezneal/prettier-config`, plus the plugins `prettier-plugin-packagejson` (sorts `package.json` keys) and `@ianvs/prettier-plugin-sort-imports` (sorts imports), both added by default and each optional. Writes a `prettier.config.mjs` (existing options are kept as overrides), lockfile entries in `.prettierignore`, and `format` / `format:check` scripts                                                                                                                           |
| `oxlint`   | `oxlint` and `@jakezneal/oxlint-config`. Writes `oxlint.config.ts` (or `.mts` when the package isn't an ES module) and adds `lint` / `lint:fix` scripts. Leaves an existing ESLint setup alone                                                                                                                                                                                                                                                                                                              |
| `hola`     | `@jakezneal/hola`, a `.hola.config.js` built from a few questions (framework, Storybook, tests, default path, prefix) when no Hola config exists, and a `make:component` script                                                                                                                                                                                                                                                                                                                             |
| `primer`   | `AGENTS.md` and `CLAUDE.md` from [Primer](https://github.com/jakezneal/packages). With your consent, Claude Code reads the codebase (read-only) to fill in the context, which you review or edit; otherwise Forge asks. An existing `AGENTS.md` can be merged by Claude Code (you review a diff first), replaced or kept. Interactively, Forge also offers Primer's skills for `.claude/skills`, with the ones suggested for the project ticked; it never replaces an existing skill, and `--yes` adds none |

The `primer` tool needs [Claude Code](https://code.claude.com) 2.1.248 or later for the agent steps; without it, Forge asks questions instead.

## Usage

Run it from the root of a project that has a `package.json`. Forge works with npm, pnpm, yarn and bun, and uses whichever the project's lockfile points to.

```sh
npx @jakezneal/forge
```

Forge lists every tool for you to pick from. Tools that aren't set up yet start ticked; Hola starts ticked only in React or Vue projects. Each tool you pick asks its own questions, then Forge shows a plan of every change and asks before applying it.

To skip the list, name the tools:

```sh
npx @jakezneal/forge add prettier oxlint hola primer
```

Tools always run in the order `prettier`, `oxlint`, `hola`, `primer`, whatever order you pick or type them in. `--yes` needs tool names.

| Flag            | Effect                                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------- |
| `--yes`, `-y`   | Apply the changes without asking, using detected settings (name the tools)                              |
| `--force`, `-f` | With `--yes`, allow deleting an old Prettier config after moving its options into `prettier.config.mjs` |

### How it treats existing projects

- **Plan, confirm, install, then write.** Packages are installed before any file is written, so a failed install leaves your files untouched.
- **New files are created only if nothing is there.** Forge never writes through symlinks, and `package.json` is replaced atomically with its formatting, key order and line endings kept.
- **Existing scripts are kept.** A script is added only when its name is free.
- **Hand-written configs are left alone.** When Forge can't safely edit a config, it prints the lines to add instead.
- **Unsupported versions stop the run with nothing changed**, for example Prettier 2, or oxlint 1.98 or later.
- **Reruns are safe.** Running Forge again on a project it has set up prints "already set up" and changes nothing.

## Library

Each tool is also available as a function that prints nothing and returns what it did:

```ts
import { addHola, addOxlint, addPrettier, addPrimer } from '@jakezneal/forge';

const result = await addPrettier({ cwd: process.cwd() });
```

Pass `confirm` to approve the plan and `install` to replace the package manager call (handy in tests). For Prettier, `choosePlugins` picks the plugins to add (without it, every offered plugin is added); for Hola, `answer` supplies the settings. For Primer, `answer` supplies the context and `chooseSkills` picks the skills to add (without it, no skill is added).

## Requirements

Node.js 22.13 or later (22.18 or later for oxlint to load its TypeScript config).

## Development

```sh
pnpm install
pnpm test        # Vitest on temporary fixture projects
pnpm typecheck
pnpm lint        # oxlint with @jakezneal/oxlint-config
pnpm run check   # Prettier check
pnpm build       # tsdown to dist/
pnpm play add prettier   # run the CLI from source
```

## Licence

MIT
