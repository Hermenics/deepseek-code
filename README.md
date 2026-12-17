<div align="center">

<img src="https://raw.githubusercontent.com/Hermenics/deepseek-code/main/src/public/deepseek-code.png" alt="DeepSeek Code" height="250"/>

<br/>

<p>
  <a href="https://www.npmjs.com/package/@hermenics/deepseek-code"><img src="https://img.shields.io/npm/v/@hermenics/deepseek-code?style=for-the-badge&labelColor=0d1117&color=cyan" alt="npm version" /></a>
  <img src="https://img.shields.io/badge/model-DeepSeek-4A90D9?style=for-the-badge&labelColor=0d1117" alt="DeepSeek" />
  <img src="https://img.shields.io/badge/license-Apache--2.0-22c55e?style=for-the-badge&labelColor=0d1117" alt="Apache 2.0" />
  <a href="https://github.com/Hermenics/deepseek-code/actions"><img src="https://img.shields.io/github/actions/workflow/status/Hermenics/deepseek-code/ci.yml?style=for-the-badge&labelColor=0d1117&label=CI" alt="CI" /></a>
</p>

<p><strong>An open-source, DeepSeek-powered coding assistant that lives in your terminal.</strong></p>

</div>

---

<div align="center">
  <img src="https://raw.githubusercontent.com/Hermenics/deepseek-code/main/src/public/demo.gif" alt="DeepSeek Code demo" width="80%" />
  <br/>
  <sub><i>Real DeepSeek Code CLI with a deterministic local model and an isolated demo project.</i></sub>
</div>

---

## Features

- **Agentic coding** — reads/writes files, runs shell commands, searches code, manages git
- **Multi-provider** — DeepSeek API, Amazon Bedrock, Google Vertex AI, or any local model (Ollama, LM Studio)
- **Full TUI** — alternate-screen interface with streamed thinking, rich markdown, and vim mode
- **Session command center** — press Left on an empty prompt to search, switch, rename or delete saved sessions across projects
- **Unified agents** — scoped primary agents and sub-agents with editable base prompts
- **DeepSeek Pods** — persistent AI teammates you can message, coordinate in groups, and assign recurring work
- **Settings center** — fullscreen, searchable User/Project/Local configuration with visible origins
- **MCP support** — connect to any Model Context Protocol server for extended tooling
- **Project guidance** — loads a root `AGENTS.md` alongside `DEEPSEEK.md`
- **Optional code navigation** — session-owned language servers expose definitions, references, hover, symbols, one-document diagnostics and rename previews with source/version provenance; rename proposals apply separately through hash-checked `edit_file` ranges. `lsp` with `operation: "dependency_graph"` queries bounded local TS/JS imports and package.json workspace declarations without a server
- **Extensible** — slash commands, custom tools, memory, sessions, themes

## Quick start

```bash
bun add -g @hermenics/deepseek-code
```

Run `deepseek` inside your project. Choose a theme and a provider. Use **DeepSeek API** for a hosted DeepSeek key, **Custom API / gateway** for an authenticated compatible endpoint, or **Local model** for a server without a key. For a gateway, enter its base URL first. Check the displayed destination before pasting your key. Select a model, or enter its ID if the gateway does not implement a model catalog.

At the empty prompt, type `?` for shortcuts or `/help` to search commands. Try `Read README.md and tell me how to run the tests. Do not edit files.` When the worktree prompt appears, use `y` for an isolated checkout, `n` for the current folder once or `c` for the current folder throughout this open chat. Press `Esc` to cancel and restore the draft. Use the current folder to inspect uncommitted edits. With an isolated checkout, resume from the project root. Run `/worktree exit keep` to return while preserving the copy.

Run the installed command directly: invoking its script through `bun run` starts Bun first, which can load the project's `bunfig.toml` before the CLI launcher runs.

For automation, use headless pipe mode:

```bash
echo "explain this project" | deepseek --pipe
cat src/index.tsx | deepseek --pipe --json "summarize"
echo "summarize this project" | deepseek --pipe --jsonl
cat src/index.tsx | deepseek --pipe --jsonl --output-schema ./summary.schema.json
```

`--json` preserves the legacy one-shot JSON protocol: stdout receives only `{ "ok": true, "output": "...", "tools": [...] }` on success or `{ "ok": false, "error": "..." }` on failure. `--json` and `--jsonl` cannot be used together.

`--jsonl` emits JSON Lines v1: one JSON object per line, each with `version: 1` and a `type`. A successful run emits `start`, zero or more streamed `token` events (`text`) and `tool_call` events (`name`), then `done` (`ok`, `output`, `tools`, and `usage`). An `error` event has `ok: false`, `error`, `partialOutput`, and `usage`; it also has `issues` when `--output-schema` rejects the final output. `usage` contains nullable `tokens` and `costUsd`, their `tokenStatus` and `costStatus` (`measured`, `partial`, or `unavailable`), and `costEstimated`. Each validation issue contains `instancePath` and `keyword`. Argument or schema preflight failures can emit `error` before `start`.

`--output-schema <path>` accepts one local JSON Schema file (up to 1,000,000 bytes). The complete schema JSON, including annotations, must serialize to no more than 32 KiB; larger schemas are rejected rather than truncated. `$ref` references must be local, and remote references are not resolved; `$dynamicRef` and `$recursiveRef` are rejected. Schema annotation keywords such as `title`, `description`, `examples`, and `$comment` are omitted from the model-facing schema. The prompt requires exactly one JSON value, with no prose, Markdown, or code fences; Ajv's configured draft-07 validator checks the final response locally and rejects unsupported keywords or unregistered formats during preflight. Failures use the selected output format and exit with status 1. In text mode, output is streamed before final validation and a validation error is reported on stderr; in JSONL, a failed final-output check includes `issues` (up to 20 entries, with `instancePath` and `keyword`).

### DeepSeek Pods

Give a Pod a project and a responsibility, then send it work from the browser or terminal. Pods keep their conversations, project notes, and browser sessions. Follow their progress, answer approval requests, or bring several Pods into a shared group.

```bash
deepseek pods serve --web
```

Inside DeepSeek Code, type `/pods` to open the DeepSeek Pods workspace in your browser.

Tasks and scheduled routines continue after you close the workspace while the Pods service and its host are running.

### DeepSeek Pods on your own server

Pods can keep running after your desktop disconnects by installing the supervisor on a Linux server you control. Create a Debian 12+ or Ubuntu 24.04+ VM with your cloud provider, make sure SSH access works, then run:

```bash
deepseek pods host install ubuntu@YOUR_SERVER_IP
```

The installer uses your SSH connection, prepares Node.js, Bun and Chromium when needed, installs the published DeepSeek Code package, and starts a user-level service. It sends the active DeepSeek API profile through SSH and stores it in a private configuration directory on that host. The panel listens only on loopback; the installer prints an SSH tunnel command and the panel token. It does not create a cloud VM, open a public firewall port, or copy your existing local Pods database.

The host account must have passwordless `sudo` for one-time OS package installation and enabling the persistent user service. Your cloud provider may require billing details for a free-tier account, and its free quota and availability rules still apply. See [the Pods deployment guide](docs/persistent-agents.md#install-on-a-server-you-control).

### Requirements

- [Bun](https://bun.sh) 1.4.0+
- Node.js 18+ (starts Bun without loading the current project's `.env` or `bunfig.toml`)
- A supported LLM provider (see below)

Browse the [documentation index](docs/README.md) for installation, automation, settings and contributor guides.

## Providers & authentication

| Provider | How to authenticate | Env / config keys |
|----------|--------------------|--------------------|
| **DeepSeek API** (default) | API key from [platform.deepseek.com](https://platform.deepseek.com/api_keys) | `DEEPSEEK_API_KEY`, `DEEPSEEK_BASE_URL` |
| **Amazon Bedrock** | AWS IAM credentials via `~/.aws/credentials` | `AWS_REGION`, `AWS_PROFILE` |
| **Google Vertex AI** | GCP service account JSON key | `GCP_PROJECT`, `GCP_LOCATION`, `GCP_CREDENTIALS` |
| **Local (Ollama / LM Studio)** | No auth — point to your local endpoint | `LOCAL_BASE_URL`, `LOCAL_MODEL` |

Setup saves profiles and their credentials in owner-only `~/.deepseek/provider-profiles.json`. Shell-only credentials stay temporary. The legacy `~/.deepseek/config.json` remains readable. Authenticated remote endpoints require HTTPS. Loopback gateways such as `http://127.0.0.1:8001/v1` also support HTTP.

Settings normally follow `User < Project < Local` precedence. Provider selection, tool grants, global chat retention and executable hooks belong to User scope. Project and plugin MCP servers require the User **Enable project MCP servers** setting and workspace approval. Restart DeepSeek Code after changing that setting. See [settings](docs/settings.md).

## Models

Use `/model` to change the model for the current session. The picker uses the provider's catalog and local descriptions. For a missing description, press `r` to review an optional lookup. Confirming sends the selected ID to DuckDuckGo and may send the ID and search results to your provider. The provider may charge for this request outside the chat total.

| Model ID | Description | Context |
|----------|-------------|---------|
| `deepseek-flash` | Native visual understanding; fast, general purpose (default) | 1M |
| `deepseek-v4-pro` | Advanced reasoning | 1M |

Each provider also exposes provider-specific models (Bedrock, Vertex, local).

## Slash commands

| Command | Description |
|---------|-------------|
| `/model` | Switch model |
| `/agent` | Select the configured primary agent for this session |
| `/memory` | Manage persistent memory |
| `/plan` | Enter plan mode |
| `/review` | Code review |
| `/vim` | Toggle vim keybindings |
| `/btw <question>` | Ask a side question while the main turn runs |
| `/tools` | List registered tools |
| `/doctor` | Check runtime, workspace, credentials, settings, and MCP configuration |
| `/diff` | Review staged and unstaged Git changes and list untracked files |
| `/resume` | Find a saved conversation across projects in fullscreen |
| `/ignore` | Create or extend the current project's .deepseekignore after confirmation |
| `/verify` | Run the detected project test command |
| `/sessions export <id> [json\|md]` | Export a sanitized session transcript |
| `/catalog`, `/marketplace` | Browse curated MCP, plugin, and skill integrations |
| `/skill list`, `/plugin list` | Inspect available skills and installed plugins |
| `/permissions` | Choose a mode for this chat. Press Tab for effective rules and approvals or c for settings |
| `/config`, `/settings` | Open the fullscreen settings center |
| `/help` | Search commands in fullscreen. Enter inserts the selection for review |

## Built-in tools

Use `/tools` to list registered built-in and MCP tools. The current mode, agent role, and permissions can limit which tools the agent can use.

| Task | Tools |
| --- | --- |
| Inspect the workspace and the web | `read_file`, `read_folder`, `glob`, `grep`, `lsp`, `web_search`, `web_fetch` |
| Make and check changes | `write_file`, `edit_file`, `patch_file`, `git`, `shell` |
| Find capabilities and coordinate work | `skill`, `discover_tools`, `subagent`, `ask_agent`, `workflow` |
| Recover evidence and track progress | `session_search`, `session_evidence`, `record_claim`, `todo`, `step` |

Enable `/features codeMode on` to expose `code_mode`. Its isolated JavaScript runtime can combine existing tools in one script. Each nested call still uses the caller's permissions and approval policy.

Shell command execution currently requires Linux with a working bubblewrap sandbox. On macOS, Windows, or a Linux host where the sandbox cannot start, commands fail closed before execution.

Skills are listed by origin and loaded on demand through the read-only `skill` tool. Plugins can contribute skills, slash commands, and MCP servers. Plugin MCP configs require workspace approval before their servers start. See [the extension architecture study](docs/skills-plugins-mcp-research.md).

### Experimental browser

The agent browser is off by default. Enable it with `/features browser on`; this exposes both `browser` and `dev_server` in Build and Auto modes. The browser runs an installed Chrome, Chromium, Edge or Brave over a debugging pipe, with a temporary profile and a clean environment. It uses accessibility snapshots and native browser input for navigation, inspection, interaction, screenshots, downloads and test export. Browser automation currently supports Linux and macOS; Windows needs a handle-based DevTools pipe implementation.

Each new origin needs approval. Public-page interaction has a separate approval, and typing or uploading on a public page asks every time. Private-network and metadata addresses are blocked, as are sensitive password, payment and one-time-code fields. Downloads stay in a private temporary directory and are removed when the browser closes. Use `/browser status`, `/browser show`, `/browser hide` or `/browser close` to inspect and control its window; on Linux, a visible window needs `DISPLAY` or `WAYLAND_DISPLAY`.

`dev_server` starts only a server declared in `.deepseek/launch.json` or `.claude/launch.json`. Starting it runs a host process outside the shell sandbox, so each start requires approval, as does a changed launch entry. The server stops when the session ends or the project changes. Example:

```json
{
  "configurations": [
    {
      "name": "web",
      "runtimeExecutable": "bun",
      "runtimeArgs": ["run", "dev", "--host", "127.0.0.1"],
      "port": 3000
    }
  ]
}
```

The same `configurations` format works in either launch file. `.deepseek/launch.json` takes precedence when both exist. Each entry needs `name`, `runtimeExecutable`, `port`, and optional `runtimeArgs`, project-relative `cwd`, and string-valued `env`.

## TUI behavior

- Click the mode or model while idle to open its picker. Press Shift+Tab to cycle modes.
- Type an exact menu command such as `/model` and press Enter once. Tab or a click on a suggestion fills the draft. Press Esc to dismiss suggestions.
- Press F6 or click a pending shell request to review the full command without losing your draft. Denying a command leaves previous edits in place.
- On wide screens, use the Chats sidebar. In the full chat list, press `/` to search and `n` to start another chat in the active project.
- Press Ctrl+D to inspect the latest recorded edit. On wide terminals the review opens beside the conversation. Press `f` to expand or split it. Use the arrows to scroll or pan and Esc to return.
- Uses the terminal **alternate screen** by default; it can be disabled for the next session in `/settings`
- Settings adapt from three panes to a sequential category → list → detail flow on narrow terminals
- Thinking output is streamed as full multiline blocks and persisted after each response
- Build, Plan, Review and Auto are real interaction modes. Review is read-only; Plan can only write its designated plan.

---

## Development

### Prerequisites

- [Bun](https://bun.sh) >= 1.4.0
- Node.js >= 18

### Setup

```bash
git clone https://github.com/Hermenics/deepseek-code.git
cd deepseek-code
bun install --frozen-lockfile
```

### Commands

```bash
bun run dev          # Start in dev mode (watch)
bun run start        # Run from source
bun run build        # Production build
bun run typecheck    # Type check (tsc --noEmit)
bun run test         # Isolated serial suite, matching CI
```

### Background task recovery

`/tasks` and `/task <id> status` distinguish task-attempt state from recorded process observations. Background shell tasks capture their native process identity. On Linux, status checks revalidate boot, PID namespace and process start time, rather than trusting a saved PID. `alive` only describes the recorded leader; it does not establish useful progress, descendant cleanup or completed effects. Native exit events retain their actual exit code/signal; a later kernel observation cannot reconstruct a lost result.

For process-backed tasks without an eligible recovery runner, an interrupted attempt remains interrupted even when its recorded leader is alive. Process-backed failures are not automatically retried or replayed through `/task resume`. Inspect status/artifacts, reconcile possible effects and submit a newly authorized command when appropriate. Eligible Linux background Shell tasks are an exception: their detached supervisor can survive a CLI restart and reattach from the persisted task snapshot without replaying the command. Generic task runners, raw stream reconnection and cross-platform process supervision are not supported.

### LSP text edit proposals

With a user-configured server, `lsp` supports `rename_preview`, `code_actions` and `code_action_preview`. All three are read-only. List actions using a file and 1-based UTF-16 range, then select the returned native ID:

```json
{"operation":"code_actions","path":"src/example.ts","line":1,"character":1,"kind":"source.organizeImports"}
{"operation":"code_action_preview","path":"src/example.ts","action_id":"<id from the listing>"}
```

Optional `end_line`/`end_character` default to the starting coordinates. Kinds include matching subkinds. Listings label disabled, command-dependent and deferred actions, and report omissions. Opaque server data remains inside the native session. IDs expire after another listing, observed source changes, configuration changes or server disposal.

Read each proposed target with `read_file`, then pass its returned `arguments` to `edit_file`. The writer checks the base hash and the runtime read version before committing. Multi-file application remains atomic per file. Command-dependent actions, resource operations and annotated edits are refused rather than partially applied. Deferred edit-only actions use `codeAction/resolve` when advertised; preview re-queries and requires a unique matching action with unchanged metadata. Actions with unstable provider identities may require a new listing.

Source hashes and diagnostic hints do not prove complete semantic indexes or build correctness; verify the resulting change separately.

### Real TypeScript LSP check

`tests/lsp-real-server.test.ts` uses a temporary project and the repository's `typescript-language-server` development dependency by default. Set `DEEPSEEK_LSP_TEST_SERVER` to override its executable. The fixture runs on Node.js >= 18, uses the repository's TypeScript version, and currently skips Windows. It exercises navigation, diagnostic provenance, rename and code action application, version refresh, and independent compiler checks.

```bash
bun test tests/lsp-real-server.test.ts
```

Set `DEEPSEEK_LSP_TEST_NODE` to select another Node executable. Unversioned publications remain outside the version-bound diagnostic items; their bounded messages appear under `unverified.items` as investigation hints. Compiler/test verification remains separate.

User-scoped `lsp.servers` entries accept an `initializationOptions` JSON object (up to 64 KiB). For the tested TypeScript adapter, this option selects a single semantic server and avoids syntax-only startup routing:

```json
{
  "initializationOptions": {
    "tsserver": { "useSyntaxServer": "never" }
  }
}
```

The fixture also checks a fresh server's first rename request with this configuration. Each server defines its own initialization options; changing them restarts its session connection.

### Project structure

```
src/
├── agent/           # Core agent loop, providers (DeepSeek, Bedrock, Vertex)
├── commands/        # Slash command definitions
├── ui/              # React TUI components and app state
├── ink/             # Local Ink-compatible terminal renderer
├── tools/           # Agent tools (file ops, shell, git, search, etc.)
├── services/        # Cross-cutting services such as compaction
├── hooks/           # Pre/post tool execution hooks
└── index.tsx        # Entry point
tests/               # Test suite
```

---

## Contributing

Contributions are welcome! Here's how to get started:

1. **Fork** the repo and create a branch from `main`
2. **Install** dependencies with `bun install`
3. **Make your changes** — keep files under 500 lines
4. **Run checks** before submitting:
   ```bash
   bun run typecheck && bun run test
   ```
5. **Open a PR** with a clear description of what changed and why

### Guidelines

- Follow existing code style (TypeScript, functional where possible)
- Write tests for new features — tests live in `tests/`, never in `src/`
- One concern per PR — don't bundle unrelated changes
- Commit messages should explain the "why", not just the "what"

### Reporting bugs

File a [GitHub issue](https://github.com/Hermenics/deepseek-code/issues) with steps to reproduce, and include your CLI version. Use `/help` inside the TUI for command help.

---

## License

DeepSeek Code is licensed under [Apache 2.0](./LICENSE). The bundled Pods workspace includes OpenBot code distributed under [PolyForm Noncommercial 1.0.0](./packages/pods-web/vendor/LICENSE-OpenBot). Its [third-party notices](./packages/pods-web/vendor/NOTICE-OpenBot) travel with the package. Commercial use of that component requires separate permission from its rights holder.

---

<div align="center">
  <p>Made with ❤️ by <a href="https://github.com/Hermenics">Hermenics</a></p>
</div>
