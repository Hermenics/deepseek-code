# DeepSeek Code documentation

| What you need | Where to start |
| --- | --- |
| Install the CLI, choose a provider, or open Pods | [Quick start and requirements](../README.md#quick-start) |
| Configure a project or set spending limits | [Settings and precedence](settings.md) |
| Use the CLI in a script | [Headless examples and output formats](../README.md#quick-start) |
| Set up persistent Pods or run them on your own server | [Pods deployment and operation](persistent-agents.md) |
| Understand task execution, budgets and verification | [Orchestrator](mas-orchestrator.md) |
| Work on the CLI or the documentation site | [Contributor guide](../CONTRIBUTING.md) |
| Check which version introduced a feature | [Release notes](../CHANGELOG.md) |

The [website documentation source](../website/src/docs/pages) covers commands, built-in tools, configuration and automation. To read it locally, run `npm ci` and `npm start` in `website/`, then open `/docs` on the development server. In a running CLI, `/help` lists commands, `/tools` lists registered tools, and `/features` lists optional features. The current mode, agent role, and permissions can limit which registered tools the agent can use.

## Design history and evidence

The [project report](PROJECT-REPORT.md), [Mission Control design](mission-control/ARCHITECTURE.md), [orchestration implementation report](mas-implementation-report.md), [persistent agents review](persistent-agents-review.md), [extensions study](skills-plugins-mcp-research.md) and [research snapshots](research) describe their respective revisions. Their test counts, dates and observations refer to the checkout identified in each report.
