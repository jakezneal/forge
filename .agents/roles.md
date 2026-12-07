# Roles

The roles installed in this project. Add roles by rerunning `install.sh --add-roles <list>`, or replace the whole set with `install.sh --update --roles <list>`. The Dispatcher is the main session, not a role: it coordinates the run and is the only one who talks to you.

Each role's instructions are in its agent file: `.claude/agents/shield-<id>.md` (Claude Code), `.codex/agents/shield-<id>.toml` (Codex) or `.cursor/agents/shield-<id>.md` (Cursor), where `<id>` is the role's name in lower case with hyphens.

| Role | Group | Requires | Job |
|---|---|---|---|
| Architect | engineering | - | Investigates the codebase, asks blocking questions and writes the plan. Edits no code |
| Developer | engineering | - | Implements the plan, test-first for behaviour changes. Edits code |
| Reviewer | engineering | - | Checks the change against the plan, then for quality. Edits no code |
| Tester | engineering | - | Verifies the change with fresh test runs. Edits no code |
