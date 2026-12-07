# shield

A team of AI roles assembled for this project, coordinated by your main assistant session as the Dispatcher. Each has a clear job and hands you something you can check, and nothing important happens without your approval. The roles it uses are listed in `.agents/roles.md`.

## Using it

| What | Claude Code and Cursor | Codex |
|---|---|---|
| Full run on a request | `/shield <request>` | `$shield <request>` |
| Full run on a ticket | `/shield <ticket ID>` or `/shield next` | `$shield <ticket ID>` or `$shield next` |
| Continue a stopped or plan-only run | `/shield continue <run folder>` | `$shield continue <run folder>` |
| Plan only | `/shield-plan <request or ticket ID>` | `$shield-plan ...` |
| Check your own uncommitted changes | `/shield-review [what they do]` | `$shield-review ...` |
| Show, draft, refine or prioritise tickets | `/shield-ticket [idea, refine <ID>, prioritise, done <ID>]` | `$shield-ticket ...` |
| Set up tickets, roles and memory | `/shield-init` | `$shield-init` |

In any other tool that reads `AGENTS.md`, ask the assistant to "use shield to …".
If it can't run agents in separate contexts, shield will ask you to open a fresh session for the checks.

**Codex**: trust the project (Codex only loads `.codex/` in trusted projects) so the shield agents load.

## The team

The roles installed in this project, and what each does, are listed in `.agents/roles.md`. The Dispatcher is the main session: it coordinates the run and is the only one who talks to you. To add roles, rerun shield's `install.sh --add-roles <list>`; `install.sh --update --roles <list>` replaces the whole set, which is how roles are removed.

Models for each role, in each tool, are set in `.agents/models.md`.

## How a run works

```
request or ticket
  -> Architect plans (questions come to you)
  -> you approve the plan                      <- the only routine stop
  -> Developer builds
  -> Reviewer reviews
  -> Tester verifies
     (blocker and major findings go back to the Developer, at most 2 fix rounds)
  -> summary, ticket moves to Review
```

Shield also stops if a role is blocked or if a decision only you can make comes up.
It also stops if problems remain after 2 fix rounds.

## How you work with it

Set these in `.memory/workflow.md`, or run `/shield-init`.

| Situation | Settings | What changes |
|---|---|---|
| Plain requests | Defaults | Nothing: you answer every question |
| Tickets written ahead of time | `Source: local` | Tickets live in `.tickets/`; the order of Ready is the priority; `next` takes the top one |
| A team using Jira | `Source: jira` | Shield reads tickets from Jira and, if you allow it, updates them after asking you each time |

## What shield will and won't do

- It works on a branch (`shield/<slug>`, or `shield/<ticket ID>-<slug>`, if you start on the default branch) and **leaves every change uncommitted** for you to review and commit. It never commits, pushes or opens pull requests.
- It writes each run's plan, reports and long command output (in `logs/`) to `.shield/runs/<date>-<slug>/`, which is gitignored.
- It updates `.tickets/` and adds durable knowledge to `.memory/`, both committed. Review those changes like code.
- It writes to Jira only after showing you the exact change and getting your yes, and never if you set `Jira updates: off`. It never asks for API tokens.
- It never stores secrets, credentials or personal data.

## Files

| Path | Purpose | Updated by `install.sh --update`? |
|---|---|---|
| `.agents/*.md`, `.agents/templates/` | Dispatcher procedure, handoffs, tickets, models, role list, templates | Yes, unless you've edited them |
| `.agents/skills/shield*/` | Commands for Codex and Cursor, one file each | Yes, unless you've edited them |
| `.skills/principles.md`, `registry.md` | Shared engineering practices and skill routing | Yes, unless you've edited them |
| `.skills/local.md` | This project's skills and guidance | Never |
| `.skills/tools.md` | Project tools (such as MCP servers) each role may use | Never |
| `.memory/*.md` | Project knowledge, product context and workflow settings | Never (except `README.md`) |
| `.tickets/` | Local tickets, if you use them | Never |
| `.claude/agents/`, `.claude/skills/shield*/` | Claude Code agents (each holds a role's full instructions) and commands | Yes, unless you've edited them |
| `.codex/agents/` | Codex agents | Yes, unless you've edited them |
| `.cursor/agents/` | Cursor agents | Yes, unless you've edited them |
| `.agents/shield.manifest` | Installed version, tools, roles and file checksums | Yes |

## Customising

- **Change how a role works**: edit the role's agent file, once in each tool you use (`.claude/agents/shield-<role>.md`, `.codex/agents/shield-<role>.toml`, `.cursor/agents/shield-<role>.md`). The role's instructions are in that file.
- **Change which roles are installed**: `install.sh --add-roles <list>` adds roles and keeps the rest; `install.sh --update --roles <list>` replaces the set. Files of removed roles are deleted unless you've edited them, and shared documents are rewritten to describe only the roles you keep.
- **Change a role's model**: edit `.agents/models.md`.
- **Give roles project MCP tools**: list them in `.skills/tools.md`, then rerun `install.sh --update` to apply them to the Claude Code agents.
- **Change a role's other tools or permissions**: edit that tool's agent file.
- **Point roles at project skills or guidance**: add them to `.skills/local.md`.
- **Set writing conventions** (language, commit message style): `.memory/project.md`.

When you update shield, files you've edited are kept, and the new version is written next to them as `<file>.shield-new` for you to merge.
