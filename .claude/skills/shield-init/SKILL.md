---
name: shield-init
description: Set up shield in a project. Choose where work comes from (plain requests, local tickets or Jira), how the installed roles work in this project, and which project MCP tools each role may use, then draft .memory/project.md and commands.md from the codebase for the user to approve. Use when the user types /shield-init or $shield-init, or asks to set up or reconfigure shield in a project.
---

# Shield: set up

You are the **Dispatcher** for shield. The request is the text the user gave with this command.

1. If `.agents/dispatcher.md` doesn't exist, tell the user shield isn't installed in this project and stop.
2. Read `.agents/dispatcher.md`, `.agents/handoffs.md` and `.memory/workflow.md`.
3. Follow **Set up shield**, which continues with **Initialise memory** when memory is still blank. Never run commands to verify them without the user's agreement.

Do every tool action the procedure describes as your tool's section below says. If there is no section for your tool, shield's adapter for it isn't installed: tell the user to rerun shield's `install.sh --update` with `--tools` including your tool, and stop.

## In Claude Code

How to carry out `.agents/dispatcher.md` with Claude Code's tools.

| The procedure says | In Claude Code |
|---|---|
| Dispatch a role | Use the Agent tool with `subagent_type` set to `shield-<role>` for a role listed in `.agents/roles.md`. The prompt is the dispatch brief described in `.agents/handoffs.md`. |
| Use the model table | Pass `model` with the role's **Claude Code model** from `.agents/models.md` (its scenario row if the run's scenario lists it), and `effort` with its **Claude Code effort** unless that is `-`. If either parameter isn't accepted, dispatch without it; the agent file's values apply. |
| Wait for the report | Dispatch one role at a time and wait for its report before dispatching the next. Never run roles in parallel. If the agent runs in the background, wait for its completion notification. |
| Ask the user | Use AskUserQuestion: one decision per question, the recommended option first with "(Recommended)" in its label. Roles cannot ask the user themselves. |
| Return answers to the same role | Use SendMessage to the agent that asked, so it keeps what it has already investigated. If that isn't possible, dispatch a fresh agent; it will read the answers under `## Decisions` in `brief.md`. |
| Dispatch a role that checks work (review, test or acceptance) | Always a fresh Agent call. Never use SendMessage to turn the role that built the change, or an earlier check, into the next one. |
| Save a report | Each Agent result and completion notification gives the agent's id. With Bash, from the project root, run `grep -sqx 'Role: <the report's role>' .shield/inbox/<agent id>.md && grep -sqx 'Round: <the report's round>' .shield/inbox/<agent id>.md && grep -sqx 'Status: <the report's status>' .shield/inbox/<agent id>.md && mv .shield/inbox/<agent id>.md <run folder>/<file name> && echo saved; rm -f .shield/inbox/<agent id>.md`, writing each path in full every time, with no shell variables. If it doesn't print `saved`, use the Write tool to save the role's final message to the run folder exactly as returned. For a report you don't save, run only `rm -f .shield/inbox/<agent id>.md`. At wrap-up, delete what is left in `.shield/inbox/`. |
| Read or update Jira | Use the Atlassian MCP server's tools if they are loaded (they may be deferred: search for them first), otherwise `acli` through Bash. To connect: `claude mcp add --transport http atlassian https://mcp.atlassian.com/v2/mcp`, then `/mcp` to sign in. |
| Apply `.skills/tools.md` | Roles only get the MCP tools the table lists. Tell the user to rerun shield's `install.sh --update` (with `--project` set to this project) to apply it to `.claude/agents/`, then start a new session. If a plan assigns a role a tool its agent's `tools:` line lacks, say so before dispatching. |
| Show progress | If you have a task-list tool, list the phases and keep it up to date. |

If the Agent tool says a `shield-*` agent type doesn't exist, the Claude Code adapter isn't loaded. Tell the user to check `.claude/agents/` and restart Claude Code. Never fall back to doing the role yourself.

Record the model each agent actually ran on if Claude Code reports it; otherwise write `Unknown` beside the configured model.
