# Models

Which model each role runs on, in each tool. This table is the single place to change a role's model.

| Role | Claude Code model | Claude Code effort | Codex model | Codex effort | Cursor model |
|---|---|---|---|---|---|
| Architect | `opus` | `high` | `gpt-6.2-astra` | `high` | `claude-opus-5-5[effort=high]` |
| Developer | `sonnet` | `-` | `gpt-6.2-sol` | `medium` | `claude-sonnet-5-5` |
| Reviewer | `opus` | `high` | `gpt-6.2-astra` | `high` | `claude-opus-5-5[effort=high]` |
| Tester | `sonnet` | `-` | `gpt-6.2-sol` | `medium` | `claude-sonnet-5-5` |

`-` means the tool's default. The Dispatcher runs on whatever model your session uses.

## How the table is used

- The Dispatcher reads the row for the role and the columns for the tool it is running in, and passes that model and effort on every dispatch. Your tool's section in the shield command says how.
- When a run has a scenario (see "Scenarios"), a role that scenario lists runs on its row in the scenario table instead.
- Each tool's agent files (`.claude/agents/`, `.codex/agents/`, `.cursor/agents/`) carry the same values as a fallback, for when a tool can't take a model per dispatch.
- If a model isn't available, the dispatch falls back to the agent file's value or the session's model. The Dispatcher records the configured model and the actual one (or `Unknown`) in `summary.md`.

## Scenarios

Scenarios are listed from lightest to heaviest. Each plan names one and says why, and you can choose another when you approve it. For that run, a role the scenario lists below runs on that row; every other role keeps its row above. A run with no scenario, such as a review of your own changes, uses the table above.

| Scenario | Use when | Developer level |
|---|---|---|
| `copy` | Only text, copy, configuration or documentation changes; no logic changes | junior |
| `standard` | A typical change inside one module or feature | mid-level |
| `cross-cutting` | The change crosses modules, services or shared interfaces | senior |
| `high-risk` | The change touches authentication, authorisation, payments or billing, security, or data that could be lost | senior |

| Scenario | Role | Claude Code model | Claude Code effort | Codex model | Codex effort | Cursor model |
|---|---|---|---|---|---|---|
| `copy` | Developer | `haiku` | `-` | `gpt-6.2-sol` | `low` | `claude-haiku-5-5` |
| `cross-cutting` | Developer | `opus` | `-` | `gpt-6.2-astra` | `medium` | `claude-opus-5-5` |
| `high-risk` | Developer | `opus` | `high` | `gpt-6.2-astra` | `high` | `claude-opus-5-5[effort=high]` |
| `high-risk` | Reviewer | `opus` | `max` | `gpt-6.2-astra` | `high` | `claude-opus-5-5[effort=high]` |
| `high-risk` | Tester | `opus` | `-` | `gpt-6.2-astra` | `medium` | `claude-opus-5-5` |

A scenario with no rows here changes no installed role. To change a scenario, edit its rows; to add one, add a row to both tables. The Architect always runs on its row above, since it picks the scenario.
The Developer works at its level for the run's scenario. If the work proves heavier than the scenario assumes, it asks to escalate to a heavier one, and you decide; a run escalates at most once. A change to an area listed under `## High-risk areas` in `.memory/project.md` goes straight to the heaviest scenario.
Keep the Reviewer at its row above or stronger in every scenario: on a weaker model it missed a known finding in shield's benchmark.

## Changing a model

1. Edit the table. The change applies from the next dispatch.
2. If your tool can't choose a model per dispatch, also change that role's agent file. `install.sh --update` will then keep your edited file and put shield's new version beside it.

Check which models you can use: `claude` `/model`, `codex` `/model`, or `agent models` in Cursor's CLI. Model names and effort levels change often, and admins can restrict them.

## Choosing models

- **Architect**: the most capable reasoning model. Planning errors are the most expensive to fix later.
- **Reviewer**: the most capable reasoning model. Review errors are the most expensive to fix later.
- **Developer**: a balanced coding model.
- **Tester**: a balanced coding model.
- Where a tool offers more than one provider, a Reviewer from a different model family to the Developer gives a more independent review.
