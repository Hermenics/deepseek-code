# Settings

Open `/config` or `/settings` to use the fullscreen settings center. Press `/` to search, `Tab` to cycle the edited scope, `Enter` to edit, `r` to remove the selected override, and `Esc` to move back or close.

## Files and precedence

Settings merge in this order:

1. `~/.deepseek/settings.json` — User
2. `<project>/.deepseek/settings.json` — Project
3. `<project>/.deepseek/settings.local.json` — Local

The UI shows the effective value, its origin, the override chain and whether the selected scope inherits it. Writes are atomic and preserve unknown JSON keys. Invalid JSON is reported and blocks field writes until the file is corrected. Executable hooks, language servers, and project/plugin MCP consent are accepted only at User scope.

Legacy credentials remain in `~/.deepseek/config.json`. Saved provider profiles, including their credentials, are stored separately in `~/.deepseek/provider-profiles.json` with owner-only permissions. Theme, language and other non-secret preferences belong in settings. Legacy keys remain readable during this compatibility cycle.

## Top-level schema

```text
budget         broke | comfortable (default) | loaded
provider       provider name, endpoint, region/profile, project/location, timeout
model          default and subagent model, maxOutputTokens (max_tokens ceiling; DeepSeek API defaults to 32768, or 8192 at low effort), temperature (0–2, provider default when unset)
interaction    defaultMode: build | plan | review | auto
compaction     enabled, threshold (0.70–0.95)
promptRefiner  enabled, model, minimumLength, excludeTypes
permissions    allow, deny, suppress, autoApproveLowRisk
risk           enabled, thresholds, custom rules
agents         default, additionalDirectories, basePrompt, concurrency, delegation limits, per-task and aggregate budgets, permissionPolicy
memory         enabled, scope: user | project
sessions       retention, autoResume: off | project-last
git            checkpoint, worktree, branchPattern, reviewDiff, generatedPatterns
lsp            user-scoped language-server commands and timeout
mcp            user-scoped opt-in to load project and plugin MCP configs (disabled by default)
interface      theme, language, vim, density, motion, visibility, status bar
goal           maxContinuations
workflows      enabled
keybindings    custom shortcuts (also accepted under interface.keybindings)
hooks          PreToolUse, PostToolUse and SessionStart
```

Use User settings for provider routing, global session retention, `permissions.allow` and `permissions.autoApproveLowRisk`. Project and Local files can change the connection test timeout, add denials or suppress an inherited allow rule by its exact text. They cannot suppress denials, choose Auto by default or enable project or plugin MCP servers.

Project and Local settings can add risk rules with new IDs, enable checks and lower thresholds. High-risk rules take precedence even when a longer medium pattern matches. Open `/permissions` and press Tab to review the effective rules and session approvals.

The `budget` preset sets defaults for spending, reasoning and delegation. An explicit setting overrides its preset. Use `agents.maxTokens` and `agents.maxCostUsd` for an individual task. Use a numeric token limit in `agents.maxAggregateTokens` and a cost target in `agents.maxAggregateCostUsd` to set targets for the shared group. Usage measured after dispatch can exceed those targets before the group blocks further work. Missing provider usage also blocks further work against the affected limit. Cost limits require a model with catalogued pricing on the official DeepSeek API. For local or custom endpoints, use a token limit or leave the cost limit unset.

## Provider profiles and feature flags

Provider profiles are saved in `~/.deepseek/provider-profiles.json`. Their **Image input** field has three states: **Auto** follows the built-in model catalog, **On** forces image sending (use it only with an endpoint that accepts images), and **Off** disables image input for that profile.

Enable `/features codeMode on` to let the agent combine permitted tools in a bounded JavaScript runtime. Code Mode is off by default.

Experimental feature flags are separate from settings and stored in `~/.deepseek/features.json`. The browser is off by default; enable it with `/features browser on`. This exposes the agent browser and `dev_server` tools in supported modes. See the browser and `launch.json` guide in the [README](../README.md#experimental-browser).

## Agents

The registry loads built-ins, `~/.deepseek/agents`, `.deepseek/agents`, `.deepseek/agents.local`, and configured extra directories. Later scopes override earlier scopes. Legacy JSON agents default to primary use, avoiding unexpected delegation.

An agent can set `usage` (`primary`, `subagent`, or `both`), `role`, `enabled`, `model`, `color`, `tools`, `permissions`, `extends`, and `systemPrompt`. The editable subagent base prompt is composed before the specialization. The executor's required structured-result protocol is protected and shown separately in the TUI.

## Git worktree prompts

In a Git project, `git.worktree` defaults to `ask` for Build and Auto requests. The prompt appears before the model receives a request, even if you only ask it to read a file. Press `y` for a checkout from the last commit, `n` for the current folder once, `c` for the current folder while this chat is open or `Esc` to cancel and restore the draft. The chat choice resets on `/clear`, changing the workspace, leaving a worktree or reopening a chat. It does not grant tool permissions. Use `/worktree create` to isolate later work.

## Runtime application

Theme, language, Vim mode, model, prompt refinement, permissions, concurrency, memory policy and status-bar changes apply to the running process. Provider/endpoint, alternate screen, default agent and auto-resume changes are marked for the next session.
