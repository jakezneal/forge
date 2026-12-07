# Decisions

Durable project decisions and why they were made. Newest first.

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

## Template

### DD/MM/YYYY: Decision title

- **Decision**:
- **Context**:
- **Alternatives considered**:
- **Consequences**:
- **Revisit when**:
