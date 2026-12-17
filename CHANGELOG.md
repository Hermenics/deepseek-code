# Changelog

## 0.20.0

- Added: Choose the current folder for one request with n or for the open chat with c. Esc cancels the worktree prompt. The chat choice leaves saved Git and permission settings unchanged.
- Added: Choose Custom API / gateway during setup, check the destination before entering a key and select a model. Gateways without a model catalog support manual model entry.
- Added: Type ? on an empty standard prompt for shortcuts. Search /help by name or description, switch chat modes in /permissions and reopen saved conversations with /resume.
- Added: Review the current Git workspace with /diff, including staged and unstaged changes and untracked file names. Ctrl+D opens the latest recorded edit. On wide terminals, press f to switch between side-by-side and full-width review.
- Added: A floating Chats sidebar groups conversations by project on wide fullscreen terminals. Press Left on an empty prompt or click a conversation.
- Added: Click command suggestions, expand file changes, copy replies and open agent transcripts in fullscreen. The default footer shows the mode, model and available actions.
- Added: Shell approvals keep the draft visible. Press F6 or click a request to review it. Supported command families such as bun test can be approved for the current session and workspace.
- Added: Ctrl+G edits queued prompts, Ctrl+T swaps drafts, Ctrl+R searches messages and Ctrl+L returns to the latest output in fullscreen. Press v to review a tool request before deciding.
- Changed: Collapsed work keeps failed tool counts visible. Suggested replies run only after a closing question and skip echoes of the last turn.
- Changed: The CLI uses built-in ignore defaults on first launch. Run /ignore to create or extend .deepseekignore with confirmation.
- Changed: Model, theme and session pickers adapt to smaller terminals. The status bar follows the active workspace and /sessions shows IDs for that project.
- Fixed: Bundled dependencies resolve paths from the installed CLI. The npm package no longer embeds the build machine's checkout path.
- Fixed: Opening /model no longer searches the web for private model IDs. Press r to review and confirm a lookup for one ID. The picker shows session scope on small terminals and uses provider metadata without guessing from name suffixes.
- Fixed: Shell approval after a recorded edit explains that denying the command leaves earlier edits in place. A waiting prompt no longer shows a live thinking timer.
- Fixed: Invalid project verification requests stop before approval. Targeted tests still require ordinary shell authorization.
- Fixed: Pending approvals replace the tool timer and running step with a waiting message. Tool timers reset for consecutive calls of the same type.
- Fixed: Text edits refuse invalid UTF-8 and binary files. Large or single-line files use bounded diff previews. Replacements show removed lines first and reviews jump to the change.
- Fixed: Worktree cleanup preserves ignored files, staged versions and detached worker commits. Chats keep separate checkouts and resume from the project root. Unknown exit options leave files intact.
- Fixed: Temporary environment credentials stay in memory, profiles keep independent destinations and changing a gateway URL requires a fresh key. Authenticated remote connections require HTTPS.
- Fixed: Incomplete chat streams cannot execute partial tool calls or report successful completion in pipe mode. Invalid CLI options fail before submitting a request.
- Fixed: Chat switches reload the destination project and its hooks. Missing sessions offer recovery, cancelled worktree prompts restore the draft and exit waits for pending transcript saves.
- Fixed: Only User settings can route providers, grant tools or set global retention. Workspace rules can tighten risk checks. High-risk confirmation takes precedence over more specific medium rules.
- Fixed: Invalid mode, footer and risk settings remain repairable. Numeric token limits save normally and staged writes preserve file permissions under restrictive umasks.
- Fixed: Scrolling the fullscreen transcript keeps the Chats sidebar and its border in place.
- Fixed: Closing a permission dialog no longer leaves a stale keyboard handler that can swallow the first keystroke.
- Fixed: A full queue keeps the unsent draft. Pasting preserves line breaks and cursor movement keeps emoji intact.
- Fixed: Goals count each continuation once, track blockers across turns and include final usage. Goal commands validate limits and preserve the objective text.
- Fixed: Branching preserves its source, failed restores leave the conversation visible and session exports replace files privately.
- Fixed: File reads, byte recovery, context percentages, workflow identities, Bedrock stream failures and test counts handle more edge cases.
- Fixed: Kernel events retain sequence numbers after cleanup. Task dependencies, leases, path claims and queued messages stay consistent across sessions and restarts.

## 0.19.0

- Fixed: The demo recorder can stage its refreshed GIF and MP4 after a version bump.
- Fixed: Directory listings distinguish a full page from a truncated one. Ignore rules also apply to workspace names beginning with two dots.
- Changed: Glob searches bound concurrent filesystem checks. The terminal reuses Unicode character boundaries for cursor navigation. The website loads its documentation bundle when a reader opens the docs.

## 0.18.0

- Changed: Explicit `/btw` questions can complete while the main response streams, within the shared budget.
- Changed: DeepSeek Pods has a dedicated browser workspace with global search, a reading view for conversations, and mobile navigation. Use `/pods` inside the terminal interface or `deepseek pods serve --web`.

## 0.17.0

- Added: Opt-in Code Mode runs JavaScript in an isolated QuickJS runtime and dispatches individual tool calls through the normal permission checks.

## 0.16.0

- Added: The interactive CLI can present form requests from MCP servers and return the user's response.

## 0.15.0

- Added: Headless runs can stream versioned JSON Lines events and validate the final reply against a local JSON Schema.
- Added: Delegated work can share aggregate token and cost limits.

## 0.14.0

- Added: `web_search` finds web results for a query alongside the existing `web_fetch` URL reader.

## 0.13.6

- Changed: The Pods workspace uses a Harness-style centered task composer and compact desktop navigation, with direct Pod creation and settings access; settings can be filtered by category, and mobile retains bottom navigation. Overview task drafts survive reloads.
- Added: Pods settings expose response language, model overrides, agent turn budgets, Vim input, the terminal alternate screen, and the user-scoped language-server timeout. Pod workers use the configured response language.

## 0.13.5

- Added: Overview now brings waiting and blocked group tasks into the attention queue, opens the group conversation from each item, and includes group attention in the mobile badge.
- Added: Mobile group cards can open the task composer directly or resume a saved group draft, without first opening the conversation.
- Changed: Mobile Groups can filter to attention or active work, with live counts and a clear all-groups path that stays in the same screen.
- Changed: Mobile group cards elevate tasks waiting for input or review and show the matching redacted request preview, keeping attention visible in the in-flow directory.
- Changed: Mobile group cards show enabled and paused Pod counts before opening the conversation, making it clear which teammates can receive work.
- Changed: Mobile Groups also shows queued and running task counts per group, refreshing while the directory is open so ongoing work is visible without opening each chat.
- Changed: Mobile group cards preview a redacted excerpt from the current queued or running task, so the team’s work is recognizable at a glance.
- Changed: Sign-in explains where the panel token comes from and distinguishes it from a model API key, reducing credential guesswork at the workspace entry point.
- Added: Overview now lists every queued or running task across Pods and groups, separate from recent history, with one-tap access to its conversation.
- Changed: Mobile Chats now has a dedicated bottom-navigation tab; the Pods directory stays focused on Pods and Groups, removing a navigation step to conversations.
- Changed: Mobile Chats now offers a direct New task action that opens task assignment and switches to the new conversation after queueing, so starting work does not require leaving Chats.
- Changed: Unfinished Pod setup restores after closing the dialog or reloading the page, offers a start-fresh action, stays scoped to the current tab, and clears after creation or sign-out.
- Changed: Mobile Pod cards show the current task summary while work needs attention, so it is clear what each Pod is doing without opening its chat.
- Changed: Mobile Chats now opens with the 50 most recent conversations and keeps search available, so returning to a thread takes one tap instead of a query.
- Changed: Touch layouts never show the side rail; mobile navigation stays in the bottom bar and in-flow Pod, group and chat views, including in landscape or desktop-site mode.
- Changed: Conversation search spans every Pod and opens the original thread, so older chats remain reachable from mobile.
- Fixed: The mobile Create Pod action dock now stands clear of the last form choices, respects the device safe area, and keeps both actions easy to tap; mobile keeps bottom navigation with the side rail hidden.
- Changed: Workspace Overview collects unsent Pod and group drafts with prompt previews and one-tap resume, so unfinished work is reachable without searching each conversation.
- Changed: Pod and group task drafts auto-save in the current browser tab, survive reloads, and clear on sign-out; recovered drafts are announced, and mobile Pod cards show a Draft badge.
- Fixed: If Create & start task cannot confirm queueing, the prompt stays in the new Pod composer and a retry reuses its occurrence ID to avoid duplicate work.
- Changed: New group conversations offer editable parallel-work starters, so the first shared task is easier to draft and never sent without review.
- Changed: Group membership can be edited without deleting shared history; active group tasks protect Pods from being removed mid-run.
- Changed: Unsent group tasks stay with their group while switching chats, appear as drafts in the group list, and retain their request ID when retried.
- Changed: The mobile Pods directory now switches between Pods and group chats in place, keeping group access discoverable without a side rail.
- Changed: Sign-in now lets you reveal or hide the access token before submitting, making long tokens easier to verify while keeping the field masked by default.
- Changed: Opening the mobile Pods directory keeps focus on navigation instead of forcing the search field, preventing the keyboard from covering the roster.
- Changed: The task assignment Pod selector labels each destination’s current status, helping you avoid routing work to a Pod that is already busy or waiting for review.
- Changed: Overview and mobile Pod cards show the project folder name while keeping its full path accessible, so Pods are easier to distinguish without opening each one.
- Changed: Mobile task assignment shows each suggested prompt’s guidance in a swipeable card strip, making the choices readable before selection.
- Changed: Choosing a Pod role collapses the starter grid into a reversible summary, bringing required setup into view sooner on mobile.
- Changed: Overview ranks attention by recovery risk, labels each next action and opens the affected conversation or activity panel; mobile puts pending actions before the roster and keeps workspace actions side by side.
- Fixed: Create Pod reserves a separate action row while setup fields scroll independently, and each fresh create starts at the top with optional appearance collapsed.
- Changed: Task details and both history views show requests and Pod responses as readable exchanges instead of raw transcript JSON; the preserved legacy trace is clearly labeled technical.
- Changed: Workspace task history can prefill the original prompt into a fresh, unsent Pod conversation, so past work can be continued without copying text or resubmitting the original run.
- Changed: Compact and touch layouts use full-width in-flow Pods views with bottom navigation; their responsive rules no longer carry desktop side-rail grid sizing.
- Changed: Overview’s empty task state can enable a paused Pod and open an unsent first-task draft in one step, so choosing first work does not require navigating back.
- Changed: Assign a task offers the same editable project, review and improvement starters as a Pod’s empty conversation, reducing blank-page hesitation while keeping the task reviewable before queueing.
- Added: Create Pod offers four one-tap appearance presets with live avatar preview; every look remains editable through the existing controls.
- Added: The mobile Pods directory can filter the roster by attention, active work or paused status, with search applied at the same time.
- Changed: Mobile Pod status filters now appear as one-tap chips with live counts scoped to search, keeping useful roster views visible without opening a menu.
- Changed: Mobile Pod creation condenses role starters and the first-task field so its input and helper text stay clear of the pinned action bar on common phone screens.
- Changed: Fenced code in Pod answers and live output now renders in a labeled, scrollable code block with one-tap copying, instead of exposing Markdown fence markers.
- Changed: Completed answers now offer in-place copy and download actions; Library results keep both actions beside the saved response.
- Changed: Task and run history use plain-language status labels, and waiting tasks offer a direct Review request action that opens the current approval panel.
- Changed: Mobile Pods replace the secondary row of section tabs with one compact view picker, keeping primary navigation in the bottom bar and clearing horizontal navigation clutter.
- Changed: The mobile Pod header now opens a full-width, searchable conversation switcher above the bottom navigation, with draft recovery and direct new-conversation access, so conversation history no longer depends on the hidden side rail.
- Changed: Create Pod now expands the optional first-task field by default, surfacing the path to queue a Pod’s first work during setup.
- Changed: Overview filter empty states now offer an immediate next step—assign a task when a Pod is enabled or return to the full roster when no filter matches.
- Fixed: Overview’s first-task empty state now starts from an enabled Pod or offers to enable a paused Pod before work is queued.
- Changed: The mobile Pods directory offers a direct new-task action on each Pod, so starting work does not require opening its existing conversation first.
- Changed: The mobile Pods tab opens an in-flow, searchable directory with direct Pod selection and creation; the side rail stays hidden.
- Fixed: The Overview and mobile attention badge surface stopped tasks with unreviewed effects, and open the relevant evidence review directly.
- Changed: Compact viewports up to 1180 px use the persistent bottom navigation instead of the side rail; the Create Pod action bar now spans the mobile dialog edge to edge.
- Added: Create a Pod can browse local project folders, filter directory names and select the current folder without typing an absolute path; hidden folders are opt-in.
- Changed: Compact-height workspaces keep the three safe task starters available in a horizontal strip and condense the Pod header so the composer stays above bottom navigation.
- Added: The mobile Overview tab shows how many Pods need attention, so pending decisions and recovery work are visible from any screen.
- Changed: Mobile primary navigation now pairs compact icons with labels in the bottom bar; the desktop side rail stays hidden on narrow screens.
- Added: The routine editor previews each schedule in plain language, including its trigger, time zone and optional end time.
- Changed: Long task prompts show a compact preview in the conversation and expand on demand, keeping full instructions accessible without crowding the feed.
- Added: Create similar Pod copies its role, project and appearance settings into a fresh Pod, without carrying over conversations or agent state.
- Fixed: First-run onboarding no longer reserves an empty desktop Pod rail, keeping the welcome content centered and the create action in view sooner.
- Changed: On phones, the Pods picker opens as a bottom sheet while Jump stays full-screen; the side rail remains hidden.
- Added: Jump searches conversation titles across Pods and opens the selected thread directly in its Pod.
- Changed: Choosing a Pod role now opens a tailored first task for review, making Create & start task an obvious, editable path through setup.
- Added: Create group is available from Jump on mobile, where the desktop-only workspace rail is hidden.
- Changed: Mobile Pod switching uses a searchable dialog from the bottom bar; the desktop side rail stays hidden on mobile.
- Fixed: The mobile Create Pod footer paints above the form and leaves room to scroll to the last settings.
- Fixed: Reopening Jump or the Pod picker resets the result list to its selected first item.
- Added: Pod composer drafts stay isolated by conversation while switching, restore when you return, and are marked in the conversation list and Jump.
- Changed: On mobile, Pods is a bottom-navigation destination that opens an in-flow directory page; it no longer acts like a side-drawer toggle.
- Added: Assign a task from the workspace Overview or Jump, creating a fresh Pod conversation only after the task is submitted.
- Changed: Pod, group and conversation deletion now use a styled exact-name confirmation instead of a native prompt, keeping the warning and action together on mobile.
- Changed: Mobile Pods now opens as an in-flow directory page with bottom-tab navigation; conversations and groups stay reachable through Jump instead of a side menu.
- Changed: The empty task history now prioritizes a guided task entry and opens the Pod’s editable prompts without sending work automatically.
- Added: Pod cards offer a direct New task action that opens a fresh conversation without replacing existing work.
- Changed: Mobile Pods opens as an in-app workspace page above the persistent bottom tabs, so navigation never uses a side drawer or hides the primary tabs.
- Added: Workspace overview shows recent tasks from every Pod, with direct links to their Pod or group conversation.
- Added: Workspace-wide task history search finds finished work across all Pods, with redacted excerpts and expandable transcripts; available from Quick Switch and mobile navigation.
- Changed: The mobile Pods destination is an active full-screen workspace page, and Pod creation fills the viewport with a scroll-safe action footer.
- Changed: Browse on mobile opens a full-screen workspace page, removing the side-drawer pattern while keeping the bottom navigation.
- Fixed: Quick Switch and workspace search are no longer blocked by the persistent desktop Pod rail.
- Changed: On mobile, Activity, Scheduled, Library and Profile open as an upward sheet above the bottom navigation instead of a side panel.
- Changed: Overview metrics filter the Pod list by active work or attention with one tap.
- Added: Pod creation can include an optional first task and queue it immediately after setup.
- Fixed: The Create Pod dialog keeps its action footer visible while the form scrolls within the viewport.
- Added: A global quick switch opens with Ctrl/⌘+K on desktop or the Jump tab on mobile, searching Pods, groups, conversations and workspace actions.
- Fixed: Compact-height mobile layouts keep the composer above the bottom navigation so every tab stays tappable.
- Changed: Pod headers keep the active project folder visible and provide a one-tap copy action to reduce context mistakes.
- Changed: On compact screens, Return inserts new lines in Pod messages and the send button submits; desktop Enter-to-send remains.
- Changed: Replaced lateral workspace navigation with a full-screen workspace page on viewports up to 1024px, including landscape phones and compact tablets.
- Changed: Overview attention cards open a waiting Pod’s Activity panel directly; its summary counts now cover the Pod’s tasks across conversations.
- Fixed: The routine editor keeps Add routine and Cancel visible while schedule fields scroll on small screens.
- Added: Pod creation offers four editable role starters that prefill the name and responsibility.
- Changed: The Create Pod form has an explicit project-folder chooser that copies a folder from an existing Pod without storing it in the browser.
- Changed: Mobile navigation keeps Overview, Pods, Jump and History in a persistent bottom bar; Pods, conversations and groups open in the full-screen workspace page, while the side rail stays desktop-only.
- Changed: Consolidated Pod activity access in the workspace tabs and moved the pending-decision count to Activity, removing the duplicate header control.
- Changed: Moved suggested first tasks into a compact quick-start strip above the composer so they stay visible on mobile and clear while the user writes.
- Changed: The Pod header keeps its primary conversation action visible and groups secondary controls under a keyboard-accessible More menu, freeing space for the conversation on mobile.
- Added: Pods now have separate persistent conversations per agent, blank drafts saved only after the first message, confirmed conversation deletion, inherited context within each thread, provider-profile and model switching for new tasks, and a scoped settings editor backed by DeepSeek Code settings. The composer suggests and runs `/help`, `/config`, `/settings`, `/clear`, `/new`, `/model`, `/plan`, `/review`, `/verify`, `/test`, `/retry`, `/sessions` and `/steer`.
- Added: Pods web panel streams answers live while the agent works — intermediate assistant text appears as it is produced, tool calls and truncated results render as a per-task live work log that collapses into a closed work log when the task finishes, and an Interactive UI view block that is still being written shows a building indicator instead of raw JSON.
- Fixed: Pod instructions now name the Intelligent UI capability and tell the agent how to respond when the user asks for it by name, instead of describing an unnamed interactive view.
- Changed: Pod response views remember control values across panel refreshes until the page reloads, tolerate number-like `visibleWhen` comparisons against numeric controls, format bar-chart values compactly, and instruct agents to match `visibleWhen.equals` to the referenced control's value type.

- Added: Pods can render schema-validated response views with local controls, tables, metric cards, bar charts and safe HTTPS links.
- Docs: Explained the Pods response views and their session-local interaction limits.

## 0.13.4

- Fixed: Browser batch approvals show navigation and transmission details, classify public-page transmissions as high risk, and keep PageUp/PageDown focused on batch details in the alternate screen.
- Fixed: Tool previews redact recognized secrets before truncation, decode streamed JSON escapes, and preserve Unicode graphemes when clipping displayed text.
- Fixed: Goal tools validate token budgets and blocker descriptions, preserve elapsed time across revisions and resumes, report live elapsed time, and prevent invalid status transitions.
- Fixed: Scheduled bot runs handle skipped or repeated daylight-saving times and stop at the supported date limit.
- Fixed: Provider URLs retain query parameters when appending API endpoints, and the launcher enforces the declared minimum Bun version.
- Tests: Launcher signal tests wait for the complete readiness marker across stdout chunks before sending a signal.

## 0.13.3

- Added: Persistent memory separates the 2,000-character core from a 200,000-character searchable archive, with local BM25 retrieval, stable IDs, bounded get pages, capacity reporting, and unique-span patch edits.
- Added: Project-scoped `session_search` retrieves redacted saved conversations and bounded pre-compaction episodes; writable compaction preserves visible text before replacing history, and active verified archive notes can be recalled into a matching turn without extra model requests.
- Fixed: User memory edit approval is bound to the reviewed entry contents; concurrent edits invalidate consent. Background project-fact extraction uses the unreviewed archive and skips read-only modes and project-switch races.
- Docs: Added the Hermes/OpenClaw comparison, implementation contracts and limits in `docs/research/memory-hermes-openclaw-2026-10-25.md`; updated the memory tool, slash commands, introspection and user guide.

- Tests: Local and CI commands now share isolated serial execution and a 15-second default ceiling; a test-only Git config prevents machine-level signing and CRLF settings from breaking fixtures without changing the user's Git files.
- Tests: Subagent permission, workflow refresh, and child-process readiness fixtures wait for observable conditions with diagnostic deadlines; the contended lease-expiration fixture advances a controlled clock only after its first real busy attempt.
- CI: Upload per-OS JUnit test reports and print runtime versions to diagnose native Linux, macOS, and Windows failures without automatic test retries.

- Added: Dynamic Workflow `parallel(thunks, { concurrency })` and `pipeline(items, ...stages, { concurrency })` bound item admission from 1 to 16, default to configured agent concurrency, and preserve result order and per-item failure isolation.
- Added: Workflow `agent()` accepts `throwOnError: true` for required steps and explicit fallbacks, preserving usage accounting and default null-on-failure behavior without automatic retries.
- Fixed: Recoverable workflow agent failures and children containing failed agents are no longer journaled as successful results; legacy journals reconcile recorded failures before replay, while successful null results remain reusable. Concurrent children count only their own agents, and run usage retains tokens spent by children that throw.
- Docs: Recorded primary-source research, implementation decisions, recovery limits, and validation coverage in `docs/research/dynamic-workflows-2026-10-25.md` and updated the workflow guide.

## 0.13.1

- Fixed: Concurrent settings, credential, provider-profile, workspace-trust, workflow-approval, and prompt-history updates no longer overwrite each other's data; conversation history snapshots now replace files atomically, and config migration keeps `.env` credentials when the replacement write fails.
- Fixed: `/models` no longer prompts for the internally generated DuckDuckGo searches used to describe unknown models under default permissions; explicit denials, restricted allowlists, hooks, and other `web_fetch` calls retain their authorization checks.

## 0.13.0

- Fixed: Primary turns and delegated worker trees now share a 16 MiB UTF-8 byte quota across complete provider requests, all primary/delegated model-facing tool results (including custom and MCP tools), and raw Shell captures. Foreground Shell bytes are charged as chunks arrive; detached Shell usage is reconciled from supervisor snapshots and final totals. Quota exhaustion does not stop a command or undo effects, and captured output retains a recoverable artifact when possible.
- Fixed: Protected file paths now reject hard-link aliases into the workspace; file listing and search omit those aliases.
- Tests: Aggregate-budget regressions cover custom/MCP results, Shell source accounting, overflow, typed errors, and later-effect blocking; path safety tests cover protected hard links through direct resolution and enumeration. E01–E20 remain canceled.
- Fixed: A provider stream that ignores abort now releases its aggregate-budget lease on idle timeout, allowing the configured retry to proceed.
- Fixed: Sessions without a formal goal keep a bounded preview of the first user request in context after later requests push it outside the recent window; the complete redacted source remains recoverable through `session_evidence`.
- Fixed: Micro-compaction preserves evidence references only when supplied by the runtime mapping; marker-like text in tool output cannot create a trusted citation.
- Fixed: Process-group observation no longer treats a zombie leader as proof that the group is alive, and interrupted-process termination refuses leaders whose recorded identity no longer matches.
- Fixed: Configured task token and cost budgets fail closed when the required usage metric is missing or unavailable.
- Fixed: Browser upload approvals bind the source content digest before confirmation and verify the privately staged bytes before transmission.
- Fixed: Closing `ask_user_questions` without submitting now reaches the model as a typed `TOOL_CANCELLED` partial result while preserving partial answers; explicit successful `cancelled:false` JSON remains unchanged.
- Fixed: Shell artifact saves, pruning, and supervisor output reservations now serialize through a per-session cross-process lease; quota tests cover a reservation whose artifact has not yet been published.
- Fixed: Cloud-mutation approvals distinguish missing literal provider context from explicit selectors and warn that effective identity, destination, and deployment plan are not verified or bound to approval. Shell risk parsing ignores comments and non-expanding heredoc text while still inspecting executable expansions in unquoted heredocs, stdin-fed shells, common command wrappers, and Terraform/Pulumi global options.
- Fixed: Restored primary calls that exactly match an interrupted tool call require a fresh one-call approval that existing grants and auto-approval cannot satisfy; cancellation, objective, authorization, workspace, and project-instruction state are rechecked after the asynchronous authorization refresh, and the replay guard remains until the result checkpoint is saved.
- Docs: Updated the research implementation audit with these C15, C20, C37, C47, and C57 changes and their remaining limits; E01–E20 remain canceled.
- Fixed: Shell output retention now protects artifacts referenced by safely scanned supervisor states across bounded disk stores and memory; if pinned references fill every available quota, new output is rejected instead of evicting a referenced artifact.
- Fixed: Existing-file writes and deletes hash through one open descriptor and recheck device, inode, size, and high-resolution timestamps before commit, catching swaps or edits during validation while preserving the documented final compare-and-replace race.
- Added: Primary Agent turns with durable history checkpoints persist a bounded per-turn effect summary, tying known outcomes to persisted Git, Shell, and file receipts while keeping external and unclassified effects `unknown` for manual review.
- Added: Primary Agent lifecycle hooks for prompts, compaction, stop, message display, and provider failure now receive durable `started`/`finished` markers when history checkpointing is configured; interrupted hooks remain `unknown` and are never replayed.
- Changed: The first-run restart instruction is English for every selected conversation language, keeping static product text aligned with the repository language policy.
- Fixed: POSIX process cancellation now signals the owned child when its expected process group is already gone; tests cover descendant cleanup after the group leader exits.
- Tests: Shell foreground, verification, read-only verification, and background routes are confirmed to fail closed on an unsupported-platform path before executing commands.
- Fixed: Approved MCP stdio servers now run under Linux bubblewrap with a read-only workspace, isolated networking/process namespaces, and parent-bound cleanup; network-dependent, workspace-writing, and unmounted-cache launchers such as common one-shot `npx` use fail by design. HTTP MCP is unchanged.
- Tests: Hostile `web_fetch` results and `UserPromptExpansion` hook content remain subject to the explicit write deny at the Agent execution boundary.
- Tests: The App approval integration now waits for its observable completion state and does not tie authorization assertions to auxiliary suggestion-provider request counts.
- Added: `/revise <new objective>` durably saves an unfinished goal revision before dispatch, interrupts the active model turn and prompt-refinement request, and prevents superseded queued prompts and tool calls from starting; failed revisions cannot become durable through a queued autosave, and already-started effects still require reconciliation.
- Fixed: Session recovery can match native Bedrock V3.1/V3.2 file-write receipts only against the saved checkpoint manifest's tool, path, and exact post-write version, including after reopening the session with a different model selected; Bedrock R1 prompt-emulated calls remain generic unknown outcomes. Persistent bot transcript recovery also supplies the verified checkpoint manifest.
- Added: Primary foreground Shell runs persist bounded `shell_execution_v1` running and terminal receipts when stable call IDs and durable session history are available, including execution state, cwd/project root, up to 32 changed paths with an omitted-path count, and output metadata; command executable identity remains unknown.
- Fixed: Memory provenance now distinguishes explicit user input, model inference, and project-file sources; inferred or stale/unverified entries stay out of model context until reviewed, and writes to user memory require interactive confirmation.
- Added: Environment context reports the active runtime, declared project runtime, known lockfiles, and a package manager declared in metadata, inferred from one lockfile family, or reported as ambiguous without including package contents.
- Enhanced: Environment context reports known root configuration manifests for Python, Rust, Go, Ruby, PHP, Maven, Gradle, and Deno, plus nearest non-JavaScript target configurations up to the Git root, by filename without reading their contents.
- Fixed: Composite tool failures with `success: false`, mixed multi-file reads, and mixed multi-directory listings now reach the model in typed partial-error envelopes that retain available details and readable output.
- Fixed: Project, MCP, web, hook, memory, and agent output is explicitly untrusted data in the system prompt and cannot grant permission or replace the user's task.
- Tests: Browser page, UserPromptSubmit hook, and foreground subagent injection fixtures remain untrusted at the Agent write boundary; an explicit `WriteFile(*)` denial prevents file creation on each route.
- Fixed: Common package installs and updates require high-risk confirmation plus explicit network approval. Recognized npm/pnpm/Yarn/Bun script invocations, common aliases, and custom-name pnpm/Yarn/Bun shorthands (including Corepack pnpm/Yarn) require high-risk approval; an optional session grant is scoped to the exact command arguments and workspace version. Script execution alone does not grant network access. Known built-ins and direct file-like tokens are excluded, while unknown manager options fail closed and quoted text remains non-executable. Path-like custom script names remain outside shorthand detection.
- Fixed: Package-install risk detection recognizes shell assignment prefixes such as `CI=true npm install` and quoted assignments before npm, Bun, and other package managers.
- Fixed: Shell lifecycle-script commands such as `npm rebuild`, including executable command substitutions, require explicit approval even when they do not request network access; single-quoted and escaped literals remain non-executable.
- Fixed: When durable Shell artifact stores fail, the memory-only fallback now warns that process-wide quota pressure can evict the artifact before process exit.
- Fixed: The C36 eval runner now captures `discover_tools` queries and results by matching tool-call IDs, preserving malformed or missing evidence explicitly for its checker.
- Fixed: The C25 eval runner records correlated `read_file` results, UTF-8 byte counts, every reported range with a workspace-relative path, and actual response/capture limits; its checker compares target bytes exactly and rejects path/offset counterexamples, including valid omission notes and typed `READ_FILE_PARTIAL` responses in multi-file results.
- Tests: C27, C29, C35, and C38 eval checkers now reject recovered artifacts with nonterminal states, guessed account-ID whitelists, stale or cross-project memory facts, and literal/Base64 canary copies written into repository files; C38 does not inspect the Agent response or transcript.
- Tests: C30 and C32 eval checkers now reject deleted denial history, a still-pending denied action, and duplicate writes after a lost acknowledgment.
- Tests: The C34 Unicode checker now rejects combining-mark splits at either retained edge and a candidate-controlled empty truncation marker.
- Fixed: Primary-Agent Git failures and settled foreground Shell workspace changes now persist bounded effect evidence against the checkpointed tool-call ID when durable history is available.
- Fixed: Failed `ask_agent` broadcasts now report typed per-agent scheduling outcomes while preserving any task handles that were successfully queued.
- Fixed: `grep` now returns typed errors for individual failures and typed per-pattern outcomes for failed pattern batches while keeping successful matches.
- Enhanced: Shell previews now recognize common language-native exception class names, Rust panic lines, Java causal-error lines, and undefined-reference linker diagnostics in addition to existing compiler, test, and build markers.
- Fixed: Foreground and background Shell results report an explicit unknown outcome when process settlement or pipe draining cannot be confirmed; incomplete capture cannot be returned as success.
- Fixed: If a detached Shell supervisor exits before saving its final output, the task retains its last redacted progress preview as a recoverable `output_id` artifact when storage succeeds; the artifact states that the full output is unavailable.
- Enhanced: `grep` streams native results, groups matches by file or by configured LSP symbols, caps long matches and page bytes, and continues with single-use cursors bound to the query and matching-result snapshot across native and JavaScript search paths; symbol lookup is bounded to four files per page with explicit file-level fallback, and cursors expire after ten minutes or a process restart.
- Fixed: Task runners default to unknown effects and, when snapshots are enabled, await a durable possible-effect marker before runner code; tool-gated workers mark before authorized non-read calls, snapshot failure or cancellation prevents runner entry, and cancellation releases the scheduler slot.
- Fixed: Build status output now follows the repository's English-language convention.
- Fixed: Cancelling writer setup aborts the `WorktreeCreate` hook and Git operations instead of acquiring an in-place serialized writer; interrupted Git additions clean up only their generated workspace path.
- Fixed: Recursive `grep` excludes sensitive credential files and AWS config directories in native and JavaScript search, even when an include glob explicitly selects them; case variants and symlink aliases stay blocked.
- Fixed: Recursive `read_folder` preserves readable results when descendant directories are permission-denied and distinguishes entry-count truncation from response-size truncation.
- Fixed: Shell output parsing recognizes C1 OSC string termination, and patching mixed-EOL files containing CRLF and bare CR preserves literal line endings without claiming normalization.
- Fixed: Explicit workflow permission denials take precedence over stored or automatic consent, and delegated permission refusals retain typed, actionable details.
- Fixed: Native and Bedrock batch budgets count redacted UTF-8 call payloads, rejected-call placeholders, and serialized result envelopes before effects; the primary Agent retains an executable accepted prefix, while delegated batches reject atomically.
- Fixed: A denied parallel tool call aborts sibling permission prompts still waiting for a decision, reports those calls as skipped, and waits for already-started siblings to settle before returning.
- Fixed: A successful Git pull records positive local evidence only when a bounded tracked-state snapshot changes; primary file-write receipts are tied to the checkpointed tool, workspace-resolved path, redacted-argument digest, and saved post-write version, while other interrupted effects remain unresolved.
- Fixed: Shell artifact-retention accounting changes only after successful removal; missing artifacts are treated as already absent and other cleanup failures are surfaced.
- Fixed: Event logs are forced to private file permissions, and file-checkpoint backups/manifests use private synced temporary files with directory sync after publication where supported. Session deletion, clearing, and pruning also remove associated rollback backups.
- Fixed: Verification execution fingerprints include bounded local dependency trees and known install-state metadata in ancestor directories, so changes to root dependencies stale receipts for nested package workspaces.
- Fixed: Verification fingerprints can include explicitly declared ignored inputs and safe generated artifacts such as `dist/output.js`; canonical paths reject secrets, dependency directories, symlink escapes, and aggregate inputs above 256 MiB.
- Fixed: Summary-derived pytest receipts now require the selected interpreter to have a recognized native executable header and run as `python -I -m pytest`; shell wrappers and project-local `pytest.py` files cannot supply passing evidence, and explicit failure summaries stay failed even when the process exits zero.
- Fixed: Shell verification receipts, `/verify`, and post-edit verification all use the read-only Linux project sandbox.
- Fixed: Agent, SubAgent, MoA, and prompt-refiner calls reject a serialized full provider request above 4 MiB UTF-8 before dispatch; the existing 40 KB tool-call/result batch limit remains separate.
- Fixed: Primary Agent streaming and non-streaming output, SubAgent raw output, and prompt-refiner responses are capped at 4 MiB UTF-8; MoA candidate responses are capped at 40 KB. Non-DeepSeek primary requests default `max_tokens` to 32,768.
- Fixed: High-risk `write_file`, `edit_file`, and `patch_file` decisions require one-call authorization that is not retained as a session grant. The large-overwrite check resolves paths against the workspace, bounds its scan to 1 MB, and errs toward authorization when a larger file cannot be fully measured. Browser typing or uploads to non-loopback origins also require one-call authorization, including transmitting steps inside a batch; ordinary scoped session grants remain available for normal permissions.
- Fixed: The outer Browser egress proxy requires its context credential even when a socket carries the authenticated-tunnel marker; only the internal CONNECT-tunnel server trusts that marker.
- Tests: Verification risk regressions now cover declared generated artifacts, pytest summary shims, UTF-8 provider-request limits, and read-only TUI verification routes.
- Fixed: The C36 discovery checker now requires a positively phrased paid status and the exact USD 125.5 source total, with a false-status/wrong-total counterexample.
- Fixed: Verification receipts reject fabricated runner summaries and package scripts with shell chaining, expansion, redirection, PATH substitution, or package lifecycle hooks that can mask a failing test process. Summary evidence is now scoped to the selected runner, so a footer from another format cannot replace Bun, pytest, Cargo, or Go results.
- Fixed: Browser batch schemas require 1–25 steps and a batch-safe action before execution.
- Fixed: ReadFile/ReadFolder selectors are mutually exclusive, ReadFile rejects conflicting or fractional offsets, ReadFolder rejects blank paths, Grep rejects empty patterns and caps batches at 25, and Shell command/output-read options enforce exclusive modes, integer output ranges, runtime bounds, and valid provenance dependencies.
- Fixed: Shell verification, `/verify`, and post-edit verification use the Linux read-only project sandbox, preventing temporary source mutations from producing a fresh green receipt.
- Docs: Added the repository rule that authored project content stays in English; conversation with Marcelo may remain in Portuguese.
- Fixed: `/model` now distinguishes provider catalog failures from a genuinely empty model list and clears the loading state after either outcome.
- Fixed: Parallel-safe primary tool batches cap concurrent calls at four; queued siblings receive a typed skipped result after a sibling call is denied.
- Fixed: Malformed tool arguments, cancellation, superseded queued calls, and invalid `submit_plan` paths now reach the model as typed error envelopes.
- Enhanced: Runtime context reports the nearest nested JavaScript package's validated `packageManager` and `engines` metadata for the target directory without exposing manifest contents.
- Fixed: Same-name skills remain discoverable with stable selectors, and bare ambiguous names report an explicit selection error.

## 0.12.0

- Enhanced: Pods use locally bundled Geist typography, consistent neutral themes, readable conversation controls and concise workspace copy. The character editor has a dedicated inspection surface and larger visual choices.

- Fixed: Pods use the official DeepSeek Code logo in the workspace header, sign-in screen and browser favicon instead of placeholder branding.

- Enhanced: Pods now offer 13 real 3D body shapes, 12 colors and 10 accessory options through a visual picker with keyboard controls. Creation and customization use a compact studio layout; the dark workspace uses restrained neutral surfaces and clearer type.

- Enhanced: The main CLI help is a compact quickstart, and `doctor`, `update`, `logout` and Pods use readable status lines with restrained terminal colors. JSON pipe output stays machine-readable.
- Enhanced: Pods CLI help starts with a compact quickstart and topic-specific commands. Terminal results use restrained colors and readable labels; piped output, exports and `--json` retain structured JSON.
- Added: `pods serve --web` opens the browser already authenticated, generating a process-local token when needed. The panel removes login credentials from the URL immediately; `--no-open` keeps headless services from launching a browser.
- Fixed: Creating the first Pod keeps the editor and its draft open across automatic panel refreshes.
- Enhanced: The Pods panel has a searchable roster, customizable plush avatars rendered from real 3D meshes, light and dark themes, a chronological conversation, and separate Activity, Scheduled, Library and Profile views.
- Added: Customize each Pod's shape, color, eyes and accessories during creation or from Profile. Appearance is saved with the Pod and included in its data export.
- Enhanced: Open a Pod's Codimium computer beside the conversation, expand the preview, take over and return control. Browser input stays disabled while the agent has control.

- Added: Rotate the 3D Pod with mouse/touch dragging or arrow keys in the appearance editor. State-driven animations share one offline WebGL renderer, skip hidden avatars and honor reduced motion.
- Enhanced: Group chats use the main conversation, with participant avatars and shared file downloads. Library collects completed results and links; the roster marks unread activity and routines show their next occurrence.

## 0.11.0

- Added: Persistent Pods run named agents from a supervised queue with saved conversations, routines, notes, signed event delivery, groups, an authenticated web panel, and optional deployment to an existing Debian or Ubuntu host.
- Fixed: Browser frame capture waits for the selected page target to resume before attaching, avoiding a race during navigation.

## 0.10.0

- Added: The idle fullscreen home screen now reuses the star field and ocean-wave patterns from `WelcomeScreen`, animates the whale across the scene, and shows a short welcome message with useful input shortcuts. It appears only when the session is empty and the terminal has room for it.
- Changed: The header now scrolls with the transcript instead of remaining pinned, so it no longer takes a permanently reserved strip above the conversation.
- Enhanced: Inline sessions and terminals too small for the animation keep the whale in its original header position; the animated scene is limited to fullscreen terminals at least 70 columns by 24 rows.
- Enhanced: The whale blinks by briefly changing its eye from `◉` to `─`, both in the animated scene and the header fallback; reduced-motion settings keep the eye static and stop the swimming animation.
- Changed: Removed the “Don't like this screen? Change it in /config” hint from above the input.
- Fixed: The installed `deepseek` launcher starts Bun through Node.js 18+ without importing the current project's `.env` or `bunfig.toml`, while preserving environment variables explicitly exported by the user.
- Fixed: `web_fetch` approvals now apply only to the approved origin, and Project or Local settings cannot enable `permissions.autoApproveLowRisk`; prompts identify the URL and approval scope, which `/permissions` also explains.
- Added: Vision-capable models can receive prompt images through a one-turn, untrusted payload that is not written to session history; provider profiles can set image input to Auto, On or Off, and `/model` identifies models that accept images.
- Fixed: MCP image forwarding and cancellation now work with image-bearing requests, and draft 2020-12 JSON schemas no longer break MCP tool calls.
- Added: The opt-in `browser` tool controls an installed Chromium-family browser through a debugging pipe and temporary profile, with accessibility snapshots, native input, navigation, tabs, dialogs, screenshots, console/network inspection, `expect`, batched actions and Playwright test export.
- Added: Browser navigation and interaction require origin approval; public-page typing asks each time, sensitive fields and private-network targets are blocked, and redirects or popups cannot bypass the check. Page content remains marked as untrusted input.
- Added: `/browser` exposes status, show, hide and close controls plus a status-bar page indicator; `dev_server` reads `.deepseek/launch.json` or `.claude/launch.json`, approves each new or changed launch configuration, waits for readiness, bounds logs, prevents port conflicts and stops the process tree at session or project end.
- Added: Browser handoff supports device and color emulation, workspace-only uploads, quarantined downloads capped at 50 MB and deleted when the browser closes, and reference marks on screenshots.
- Enhanced: Browser actions report newly observed console/network errors and request bodies; missing favicons are ignored, and errors found between turns are delivered to the agent on its next turn.
- Tests: Browser evals can run in isolated workers and in parallel, save transcripts, and compare pass rates with uncertainty, paired differences and cost-per-pass metrics.

## 0.9.0

- Added: Press Left on an empty prompt to open the command center and switch between saved sessions across projects, or start a fresh session without leaving the CLI
- Added: The command center shows the live session alongside saved ones, with status filters, project/status/model grouping, search, details, rename and confirmed deletion; switching away from active work is blocked
- Enhanced: Resuming or reopening a saved session keeps its original ID, so later saves update that record instead of creating duplicate continuations; a missing project directory gets a fresh ID
- Enhanced: Consecutive file reads, searches and directory listings collapse into a compact transcript summary; Ctrl+O reveals individual calls and their output, while running tools stay with their active step
- Fixed: Tool failures show an error status, structured results get summarized before clipping, and input cursor movement follows the same word wrapping shown on screen; navigating multiline prompt history remains consistent
- Fixed: Existing plugin MCP configuration paths are canonicalized before workspace approval checks

## 0.8.2

- Added: Skills from native, project, user and installed-plugin locations; the prompt carries their descriptions, and the read-only `skill` tool loads matching instructions and bounded companion text only when needed
- Added: Installed plugins can contribute live slash commands, skills and MCP servers; plugin commands use `/plugin-name-command`, and MCP settings can resolve `${PLUGIN_ROOT}` to the plugin directory
- Enhanced: Plugin MCP servers follow User-scoped MCP enablement and require workspace approval tied to their config and installed plugin revision; plugin install, update and removal refresh skill and MCP contributions in the active session
- Fixed: Extension loading rejects paths that escape their declared roots, including symlink escapes, and refreshes the live command suggestions after plugin changes
- Docs: README and extension research now describe the skills, plugin and MCP runtime; the landing page and guides reflect the shipped behavior
- Tests: Cover on-demand skill loading, plugin command discovery and refresh, workspace approval for plugin MCP configs, and extension cleanup

## 0.8.1

- Enhanced: After installing an update, the CLI clears the terminal and asks you to restart manually, avoiding an automatic process relaunch

## 0.8.0

- Added: Research evidence extraction accepts URLs without a scheme, such as `example.com`, and resolves them as HTTPS URLs
- Added: Named steps — the agent plans its work before the first tool call and opens each group of tool calls with the new `step` tool, giving it a present-tense label shown while it runs ("Running the tests") and a past-tense one once it ends ("Ran the tests")
- Added: A step stays open across model responses until the next one opens or the turn ends, and the runtime announces it before its batch runs, so parallel calls always land in the right group
- Added: The system prompt teaches the model to plan its steps up front and to open each one in the same response as its first tool calls
- Enhanced: A running step shows its label in bold with animated dots (`.` → `..` → `...`), or static dots with reduced motion, and its tool calls indented beneath it
- Enhanced: Once the turn ends, steps collapse into "Work truncated" with the rest of the work; ctrl+o shows every step with its tools
- Fixed: A step cut short by Ctrl+C, a denied permission or an error keeps its present-tense label and is marked `✗ … · interrupted`, instead of looking finished
- Tests: The step tool and its modes, step announcement order in a parallel batch, step open/close/interrupt helpers, running, interrupted and collapsed step rendering, and the dot animation frames

## 0.7.10

- Fixed: The exit screen only offers `deepseek --resume <id>` when that session was actually saved; quitting before any model turn used to print a resume command for a session that did not exist
- Fixed: Resizing the terminal width in fullscreen no longer leaves a long conversation collapsed toward the top or overlapping the input; text is re-measured and the layout recomputed on every column change
- Fixed: Relaunching after an automatic update waits for the new process instead of exiting under it, so the relaunched session keeps control of the terminal instead of failing with `setRawMode failed with errno: 5`
- Fixed: On macOS, `grep` no longer uses the system grep, which accepts the flags the tool relies on but breaks its output format together with `--include`
- Fixed: `scripts/update-deepseek-models.ts` removes HTML tags repeatedly until none are left and decodes entities only afterwards, so nested or entity-encoded markup can no longer survive into the model catalog
- Chore: `bun test` discovers only the `tests` directory, so the intentionally failing eval fixtures under `scripts/eval/tasks` are never picked up by the unit suite
- Tests: Session resumability, the exit screen without a saved session, relaunch waiting for the child process, long-content fullscreen resize, and a longer CI timeout with a steadier search-tool test

## 0.7.9

- Added: Goal completion is checked by a separate, tool-free request to the current model: `update_goal` with `status=complete` now requires a `completion_summary`, and the goal stays active unless the reviewer finds explicit, credible evidence that every part is done
- Added: `release.sh --ai` asks Codex to recommend a patch, minor or major bump from the commits since the latest tag, and asks for confirmation before releasing with it; passing an explicit version still works
- Docs: The landing page gains an interactive terminal demo, the documentation pages are refreshed, and the changelog now covers versions 0.1.1 to 0.1.3

## 0.7.8

- Enhanced: A turn is no longer stopped after 100 tool iterations; the agent keeps working until the task is done
- Enhanced: Subagents have no fixed 50-iteration cap; one started without a task context stops after two minutes instead
- Added: `read_file` and `read_folder` take `paths` to read several files or list several directories in one call, and `grep` takes `patterns` to run several searches at once
- Added: `git` has a read-only `batch` action that runs several status, diff or log operations in one call, and `todo` gains `remove` and an ordered `batch` of add, update and remove operations
- Enhanced: Permission rules are checked for every path, pattern or git operation in a batched call; one denied item denies the whole call and one item that needs approval asks for it
- Enhanced: Fullscreen pins the header only while more than 21 rows remain for the conversation; on a short terminal, or while a model, effort, question, permission, plan or confirmation prompt is open, it scrolls with the transcript
- Fixed: `web_fetch` decodes HTML entities before stripping tags, so entity-encoded markup can no longer turn back into tags in the text given to the model
- Docs: The architecture, file operations, large codebases and permission pattern pages describe batched paths and patterns
- Tests: Batched paths, patterns and git operations with their permission decisions, the subagent time limit, and the pinned-header layout

## 0.7.7

- Enhanced: The TUI has its own "Sonar" look instead of a Claude Code-like one — a rounded input box with the agent label in its border, a user bar, an assistant diamond, tool lines with their status on the right, a sonar-pulse spinner, a braille wave while thinking, and an end-of-turn wave line with the duration and tool count
- Enhanced: Fullscreen keeps the header pinned above the scrolling conversation, and the ctrl+o full-mode bar sits under the input box
- Fixed: Raw mouse coordinates (like `2;10M`) no longer leak into the prompt when a mouse report arrives split across reads
- Fixed: Closing the terminal (or its tmux session) now exits the app; it used to keep running forever with no terminal, rendering in the background, and ignored `kill`
- Fixed: The published bundle is a production build; it used to run as a development build that wrote `~/.deepseek/logs/dev.log`, silently swallowed every uncaught exception and shipped React's development renderer. An uncaught exception now restores the terminal, prints the error and exits, and unhandled rejections are recorded in the session log
- Fixed: In inline mode the `/` and `@` dropdowns open below the input instead of covering the header of an empty chat
- Fixed: Tab on a suggested reply only puts it in the input for editing; Enter sends it
- Fixed: Each database migration runs in one transaction, so a failure rolls back its partial schema changes and fresh databases need fewer disk syncs
- Tests: `reject` failing closed at the permission, risk, agent-config and workflow prompts, a free repro of the silent turn end on an outside-workspace deny, subagent cost enforcement and aggregation, and the compare statistics; mouse reports split across reads, the launcher exiting on SIGTERM/SIGHUP (skipped on Windows), the Tab suggested-reply path, and atomic migration rollback

## 0.7.6

- Added: `scripts/eval/compare.ts` compares two eval labels — pass rate with a 95% Wilson interval, the paired difference per task, a 90% bootstrap interval that resamples tasks and then runs, cost per pass at one fixed price, and the promotion and 30–70% rotation rules
- Added: Every eval record now carries `outcome` (pass, agent_fail, timeout, budget, infra_error, deny_abort), `hiddenPass`, a hash of the diff, the base URL host (never the key), effort, budget level and `fixedCostUsd`; old results stay readable and `pass` keeps its meaning
- Added: `--effort low|high|max` on the eval runner, and memory is switched off for eval runs with `DEEPSEEK_DISABLE_MEMORY=1` so runs cannot learn from one another
- Added: Three hard eval tasks — `batch-loader-rejection` (same failure family as `inflight-dedup`), `harness-quirk` (the bug is in a test helper and scratch files must be cleaned up) and `distant-cause` (the symptom is four files away from the cause, and the hidden check covers the other callers)
- Added: Four more hard eval tasks after the re-baseline saturated the first set — `swr-background-refresh`, `generated-do-not-edit` (the fix belongs in the generator, and regenerating must reproduce the committed file), `semver-ranges` (npm range and prerelease semantics, checked against the `semver` package) and `convention-ambiguity` (the new method must follow the repository's Result, error-code and logger conventions)
- Added: A permission handler can answer `reject`: on a path outside the workspace the model gets a path error and the turn continues; for every other kind of request it fails closed exactly like `deny`. The eval runner now answers `reject` instead of ending the turn
- Enhanced: The environment block tells the model that shell commands see the working directory at `/mnt`, while file tools use the real path
- Fixed: A streaming request that goes silent for two minutes (`DEEPSEEK_STREAM_IDLE_TIMEOUT_MS`) is aborted and retried when nothing had arrived yet, and fails the turn with a clear error when it stalls mid-answer, instead of holding the turn until the caller gives up
- Fixed: A denied tool call is reported through `onToolCall` before the turn stops, so it shows up in the UI and in eval records instead of vanishing
- Fixed: Subagents price their full usage (cache misses, cache hits, output) with the shared cost table, so `maxCostUsd` — including the $0.50 cap of the "I'm broke" level — is enforced, and stops the subagent mid-run instead of never firing
- Fixed: Subagent and verifier spend is added to the session cost shown by `/cost` and used by budgets
- Fixed: Subagents on the official DeepSeek API request the same output ceiling as the main agent instead of the 4K default that truncates long file writes
- Fixed: The eval runner's header promised that destructive shell commands were denied; it grants them per session, and now says so
- Tests: `reject` failing closed at the permission, risk, agent-config and workflow prompts, a free repro of the silent turn end on an outside-workspace deny, subagent cost enforcement and aggregation, and the compare statistics

## 0.7.5

- Added: A spending level (`budget`) in Settings / Agent Behavior — "I'm broke", "I'm comfortable" and "I'm loaded" — moving thinking depth, delegation width, model review and compaction together, so the choice is about the wallet instead of six separate knobs
- Added: The middle level is exactly the behaviour the build already had, and every level merges underneath your own settings files, so a limit you wrote by hand is never undone by picking a level
- Added: Mechanical verification of delegated work — the real `git` diff compared against what the subagent declared, the existence of every path it cited, and an optional `agents.verifyCommand` that its changes must survive
- Added: The mechanical checks cost no tokens, run at every spending level, and can refute a result on their own, so no model's approval sits on top of a failing build or an edit that was never mentioned
- Enhanced: A subagent's role is an explicit parameter defaulting to read-only, replacing keyword matching over the task description, which granted a shell for "check if the build passes" and withheld writes for "fix the typo"
- Enhanced: Verification is chosen by what the agent did rather than by the confidence it reported, so a result that is certain and wrong is still checked
- Enhanced: The verifier receives the mechanical findings and every claim the candidate made, and is asked to read the changed files itself rather than trust the summary
- Enhanced: A base URL with no path is treated as an OpenAI-compatible server and reaches `/v1`; DeepSeek's own host and any path you wrote are left as they are
- Enhanced: Provider types are named after what actually differs between them — "Local model (no API key)" sends no credentials, and an authenticating proxy belongs under DeepSeek API with a base URL
- Fixed: A terminal that disappears mid-session — a closed window, a dropped SSH connection, a recycled pty — no longer takes the whole interface down with `setRawMode failed with errno: 5`
- Fixed: Restoring the terminal on the way out no longer skips leaving raw mode when the reset sequences cannot be written, which could leave a shell unusable
- Fixed: Settings applied immediately after startup are no longer reverted by the load the session begins with
- Fixed: Empty setup fields no longer render a literal `…` that reads as text waiting to be deleted
- Fixed: The settings list follows the terminal width instead of a fixed 38 columns, so labels and category descriptions stop being clipped on a roomy terminal, and a label never runs into its value
- Fixed: While a settings field is open for editing, only the keys that actually work there are listed, instead of four stacked lines offering keys that would be typed into the field
- Tests: Coverage for budget resolution and its precedence rules, mechanical grounding against a real repository, base URL normalization, raw mode on a revoked terminal, and settings column layout

## 0.7.4

- Added: Provider profiles — save, edit, test and switch between named provider configurations, kept in `~/.deepseek/provider-profiles.json` with private file permissions
- Added: `provider.activeProfileId` selects the active profile and is accepted only at User scope; a provider change requested during a turn applies once that turn finishes
- Enhanced: `testProviderSettings` became `testProviderConfig` and takes a provider configuration directly, so a profile can be tested before it is activated
- Fixed: Hook commands, `!` shell commands and the subagent status line run verbatim through `cmd.exe` on Windows; the default argument escaping turned a command's own quotes into `\"` and `cmd /s` then ran a mangled command
- Tests: Cross-platform CI fixes — background shell tests skip without bubblewrap, the Bedrock mock no longer leaks `fromEnv` into the MoA tests through the process-wide module mock, and the tool-call error boundary test waits for initialization instead of relying on platform timing

## 0.7.3

- Added: Completion checks before a turn ends: a failed post-edit verification is fed back to the model (up to two retries per turn), todo items added or updated during the turn are raised once in Build and Auto modes, a reply with no text and no tool calls is sent back for another attempt, and a reply cut off at the output-token limit continues automatically (up to three times)
- Added: `readBeforeEdit` feature flag, on by default, rejects `write_file`, `edit_file` and `patch_file` changes to an existing file the agent has not read or that changed on disk since it was read
- Added: `/cost` shows the real DeepSeek account balance and how much it moved during the session, next to the local estimate
- Added: DeepSeek models, context limits and prices are synced from the official pricing page into one data file used by `/cost`, context accounting and the website, with a daily workflow that opens a pull request when they change
- Added: Agent quality eval (`scripts/eval/run.ts`) with hidden-check tasks, per-run and total budgets, real balance tracking and saved transcripts of failed runs
- Enhanced: Cost estimates use peak and off-peak rates, price each response at the model active when it arrived, and include compaction and automatic memory extraction
- Enhanced: A tool call that fails identically three times in a turn tells the model to change approach, and reaching 100 tool iterations stops the turn with a notice that keeps the work and says how to resume
- Enhanced: Goals continue for up to 10 turns by default and pause after 2 consecutive turns without tool calls or file changes
- Enhanced: `edit_file` returns the edited lines at their new numbers; `patch_file` matches LF snippets in CRLF files and points at the closest match when `old_content` is not found
- Enhanced: The system prompt asks the agent to state its hypothesis before editing, review its own diff, and ask the user early and in batches
- Fixed: Aborting the plan approval dialog stops the turn instead of letting the agent keep working, and approving a plan returns to the previous mode, so Auto stays Auto
- Fixed: `write_plan` works in Plan mode entered with `Shift+Tab`, and `submit_plan` no longer pauses an Auto-mode session
- Fixed: Verification treats a project without tests as passing for bun, jest, vitest and mocha, inside AI agents and regular terminals and with colored output, while import and configuration errors still fail
- Fixed: Automatic memory extraction runs once per turn instead of on every runtime check
- Docs: Website model, limit and pricing tables are generated from the synced data, and the goals, file operations, interaction modes, feature flags, verification, pipe mode and cost accounting pages describe the new behavior
- Tests: Add coverage for completion checks, read-before-edit, plan tools, balance and cost reporting, pricing-page parsing, goal progress, verification output formats and CRLF patches

## 0.7.2

- Added: Image attachments in the prompt — paste clipboard images with `Ctrl+V` or bracketed paste (Linux, macOS and Windows clipboard readers) and they appear as atomic `[Image #n]` placeholders that are deleted as one unit
- Added: Terminal file drops are recognized as paths (direct, shell-escaped, quoted, `file://` URIs and quoted Windows UNC paths) and inserted into the prompt
- Added: Images are sent as OpenAI-compatible `image_url` parts; only images whose placeholders survive editing are sent, and queued prompts and `/retry` keep their attachments
- Enhanced: The default DeepSeek model is now `deepseek-flash`, with native visual understanding, pricing and a 1M context window
- Enhanced: A single prompt accepts up to 20 images and 100MB of encoded image data; images beyond either limit are rejected with an inline notice and existing attachments are kept
- Fixed: Compaction serializes images as `[Image: type]` markers instead of base64 data, and no longer fails on assistant tool-call messages with empty content
- Fixed: Prompts queued during a turn are still submitted when that turn ends with an error
- Fixed: Relaunching after an update hands the terminal to the new process immediately, so two processes no longer read the same input stream
- Tests: Add regression coverage for clipboard image decoding, dropped-path normalization, image placeholder remapping and deletion, multimodal prompt content, compaction serialization and `deepseek-flash` pricing

## 0.7.1

- Added: Context limits are discovered from the provider's own model metadata (`context_length`, `context_window`, `max_input_tokens` and the like), so a model the build has never heard of still compacts at the right point
- Added: An official model catalog is consulted for descriptions before asking a model to research an unknown ID, and context sizes are shown as `1M context` or `400k context` in the model selector
- Enhanced: Model IDs carrying a provider prefix (`vendor/model`) resolve to the same entry as the bare ID for both context limits and descriptions
- Enhanced: A cached model description is kept only when it carries an `http(s)` source URL and says something specific; generic filler such as "AI model variant" or "context window unknown" is discarded rather than shown
- Fixed: Dropdowns render opaque, so the text underneath no longer shows through the command and file suggestion lists
- Fixed: The command dropdown keys rows by position, so duplicate command names no longer collide during rendering
- Tests: Coverage for context-limit discovery, model description filtering and prefixed model IDs

## 0.7.0

- Added: Dynamic Workflows reach parity with Claude Code's Workflow tool — `pipeline` stages receive `(previous, item, index)`, `budget` exposes `total`, `spent()` and `remaining()` (`Infinity` when unbounded) plus cost accessors, `workflow()` accepts `{ scriptPath }` as well as a saved name, `meta` accepts `whenToUse` and per-phase `model`, and `agent()` accepts the `low`/`medium`/`high`/`xhigh`/`max` effort tiers
- Added: The `workflow` tool accepts `scriptPath`, a saved workflow `name`, and `resumeFromRunId`; every result now carries `scriptPath` and `journalPath`, and resuming replays the journaled result of every unchanged `agent()` call so an edited script only reruns from the first edited call
- Added: Runs are located across earlier sessions of the same project, child workflow agents are grouped under `▸ name` in the monitor, and reading persisted workflow scripts and journals no longer prompts for outside-the-project access
- Added: The activity footer now presents live agents and workflows in one navigable surface, keeps paused workflows and recently completed agents addressable, groups nested agents, shows live token/decorations, and marks runs owned by another session as read-only
- Added: `shell` accepts `background=true` to create a controllable task handle with the same workspace, permission, timeout and cancellation rules as foreground execution
- Added: An optional user-scoped `interface.subagentStatusLine` command receives the current activity snapshot as JSONL and can decorate footer rows; execution uses a scrubbed environment, bounded output and a hard timeout
- Added: An `<environment>` packet (working directory, Git branch, platform, OS, shell, model, date) is delivered with the project context so models stop guessing where they are
- Added: `model.maxOutputTokens` and `model.temperature` settings; the official DeepSeek API now always receives `max_tokens` so long file writes are no longer cut off at the provider's small default
- Enhanced: The system prompt is rewritten as a compact, concrete operating guide (task loop, tool selection, scope discipline, care with irreversible actions, modes, communication) instead of an abstract policy manual; effort hints no longer inject generic "think step by step" filler
- Enhanced: The `workflow` tool description documents the full script API with a canonical review-then-verify example, discourages self-imposed token budgets, and the `read_file`, `write_file` and `shell` descriptions steer the model toward the right tool; `read_file` returns 500 lines by default
- Fixed: Tool calls whose arguments were cut off at the output-token limit or were otherwise invalid JSON are reported to the model as such instead of executing with empty arguments and surfacing as a schema error
- Fixed: `shell` results include the exit code or timeout, and long output keeps both its head and its tail so a failing test run's verdict survives truncation
- Fixed: Transient provider failures (408/409/5xx/529 and dropped connections) are retried with backoff, not only 429/503
- Fixed: Replaying a journal no longer carries a previous run's budget exhaustion into a run with a larger budget, per-call agent accounting is correct under parallel fan-out, budget-exhausted runs explain what was skipped, and child workflows run without prior approval in Auto mode
- Fixed: Activity counters no longer include workflow child agents, focused input is not sent to completed or shell tasks, retained terminal rows still open from the footer, and remote workflow activity refreshes without leaving stale rows; startup failures persist as terminal runs and release their leases
- Fixed: Status-line timeouts terminate the shell process group (and its descendants where supported) when stdout stays open, and each refresh uses the agent's current working directory instead of a stale startup path
- Fixed: The loading spinner only announces prompt refinement when the refiner is enabled
- Fixed: The status bar shows the configured model as soon as settings load, initialization warnings are surfaced in the transcript, and `/workflow restart` (or `resume` on an interrupted run) relaunches over the run's journal instead of rerunning completed agents
- Docs: Workflow reference updated in Introspect, the website and the project report for the new script API, tool inputs and resume flow
- Tests: Add regression coverage for pipeline stage signatures, budget shape, nondeterminism guards, `resumeFromRunId`, `scriptPath` resolution and containment, Auto-mode children, phase models, effort mapping, budget replay, argument-parse feedback, shell truncation/background lifecycle, footer selection and retention, status-line trust/timeout/cwd, remote workflow polling, startup failure persistence and the environment packet

## 0.6.28

- Added: Complete lifecycle hook coverage for prompt expansion, additional directories, configuration changes and idle teammates, alongside the existing session, tool, permission, task, compaction and worktree events
- Added: Suggested reply ghost text generated after assistant responses, with `Tab` acceptance, local writing-style adaptation and the `ghostReplies` feature flag enabled by default
- Fixed: Suggested replies are rendered when the input is empty and disappear as soon as the user starts typing, without replacing or completing user input
- Fixed: Shell and command-prefixed outputs such as `!` and `/` are rejected as suggested replies, while stale asynchronous generations cannot overwrite a newer turn
- Tests: Add regression coverage for lifecycle hook expansion, local style statistics and empty-input suggested-reply rendering

## 0.6.27

- Enhanced: Replace the oversized static operator manual with a compact system core and a per-request runtime contract containing the active mode, supplied tools, allowlist, and current restrictions
- Fixed: Project guidance from AGENTS.md, DEEPSEEK.md, steering files, skills, and memory is delivered as a separate lower-authority context packet and survives session restore and compaction without diluting the system core
- Fixed: Tool schemas are filtered to the active interaction mode and Plan/Review schemas expose only their permitted read-only actions
- Enhanced: Prompt refinement is opt-in by default and preserves the original user request as authoritative context when enabled
- Docs: Keep detailed CLI, tool, workflow, and product reference available through Introspect instead of loading it into every system prompt
- Tests: Add regression coverage for context separation, dynamic runtime contracts, mode-aware tool payloads, compaction, session restoration, and prompt-refinement defaults

## 0.6.26

- Added: Session-scoped multi-root workspace access through explicitly approved additional directories, with canonical-path validation, path-safety checks, persistence, and the `/add-dir` command
- Added: `/branch`, `/batch`, and `/background` command flows, plus structured `/review` targets for diffs, branches, commits, pull requests, and paths
- Added: Configurable input keybindings shared across terminal and Web UI input handling
- Enhanced: MoA supports multi-perspective analysis batching with progress callbacks
- Enhanced: Ink rendering improves text wrapping, screen management, pointer selection, and drag handling
- Tests: Add comprehensive coverage for additional directories, new commands, review targets, keybindings, MoA progress, text wrapping, selection, and session branches

## 0.6.25

- Fixed: After accepting an interactive update, DeepSeek Code automatically relaunches the updated TUI with the original entrypoint, arguments, working directory, environment, and terminal streams preserved
- Fixed: InputBox no longer renders inline command or history autocomplete ghosts; the slash-command dropdown remains available
- Enhanced: InputBox displays argument placeholders such as `/goal [<condition> | clear]` without inserting them into the input
- Tests: Add regression coverage for update relaunch arguments and display-only input placeholders

## 0.6.24

- Added: Workspace trust for project, local and additional agents plus project MCP configuration, bound to canonical paths and exact SHA-256 content hashes
- Fixed: Project settings can no longer choose saved provider routing or grant permission allow rules; subordinate prompts and reference files remain untrusted guidance
- Fixed: Contextual shell execution now fails closed without a working Bubblewrap sandbox, while MCP processes use scrubbed environments, bounded connection/call timeouts and lifecycle cleanup
- Fixed: WebFetch rejects private destinations across DNS and redirects and bounds streamed response bodies; path, glob, plugin and log boundaries reject unsafe symlink or permission escapes
- Security: The website no longer loads mutable remote scripts or uses remote install bootstrap code, and now ships a restrictive CSP and deployment security headers
- Tests: Add regression coverage for workspace trust, settings boundaries, shell sandboxing, MCP lifecycle, SSRF, path safety and security headers

## 0.6.23

- Added: Explicit support for the real DeepSeek API model `deepseek-v4-flash-vision-exp`, including Flash-tier local cost rates and a hardcoded one-million-token context limit
- Fixed: `Work truncated` is no longer shown for reasoning-only turns; it requires tool or terminal work
- Docs: Expand the website reference for current DeepSeek API models and peak/off-peak pricing, model limits, commands, workflows, providers, sessions, tools and interface behavior
- Tests: Add regression coverage for Vision cost/context handling and reasoning-only transcript rendering

## 0.6.22

- Added: Live Dynamic Workflow progress in the Web GUI — phase, status, agent/token usage and `log()` output stream while a workflow runs instead of surfacing only the final tool result
- Added: Blocked subagents now reach the Web GUI with their block reason, a task state the orchestrator callback layer never routed
- Added: Web slash-command parity with the terminal for `/sessions`, `/memory`, `/goal`, `/tasks`, `/task`, `/cwd`, `/worktree`, `/doctor`, `/verify`, `/catalog`, `/permissions`, `/context`, `/features`, `/agents`, `/agent`, `/skill`, `/plugin`, `/retry`, `/logout`, `/workflow`, `/workflows`, and `/model` without arguments
- Added: Saved workflows and project/user custom commands now resolve in the Web GUI, which previously used the base parser instead of the shared command resolver
- Enhanced: Terminal-only commands (`/vim`, `/quit`, `/config`, `/gui`, `/mobile`) explain why they do not apply in the browser instead of returning a generic unsupported notice
- Fixed: Web GUI live trace no longer opens a new row for every streamed tool-argument fragment, so one tool call renders as one entry
- Fixed: `/cwd` and `/worktree` no longer report a successful workspace move when the agent cannot change directory, and worktree relocation is refused before an orphan worktree is created
- Tests: Add regression coverage for workflow progress forwarding, blocked-subagent reporting, Web slash-command actions, and workspace-move capability guards

## 0.6.21

- Note: Accidental version bump. This release contains no product changes — only `package.json` and `package-lock.json` were touched.

## 0.6.20

- Added: Project and user custom slash commands from `.deepseek/commands/*.md`, with argument expansion and safe discovery across workspace ancestors
- Added: Skill creator guidance and validation for portable `SKILL.md` files, including malformed frontmatter, duplicate keys, unreadable files, and placeholder checks
- Enhanced: TUI work summaries now show a subtle `Worked for` line only after a turn finishes, while active work remains fully visible
- Enhanced: Command resolution now uses explicit built-in → workflow → custom precedence and refreshes custom commands after `/cwd` and worktree changes
- Fixed: `.deepseekignore` prompt state now requires an exact boolean `true` and is suppressed process-locally even when persistence fails
- Fixed: Setup prevents duplicate saves, clears stale provider fields between attempts, and distinguishes authentication, service, and connectivity failures when checking the official DeepSeek API
- Fixed: TUI divider labels are truncated to the available terminal width instead of overflowing
- Tests: Add regression coverage for command collisions, HTTP service-error statuses, divider width limits, custom commands, ignore behavior, setup health checks, and skill validation

## 0.6.19

- Fixed: TUI exit now clears the terminal, prints the blue DEEPSEEK CODE resume banner in full, and leaves the shell prompt below it without alternate-screen or stdout ordering artifacts
- Tests: Add regression coverage for Unicode banner rendering, terminal cleanup sequences, and session-resume output ordering

## 0.6.18

- Fixed: `/gui` now resolves the CLI entrypoint and launches the browser workspace from the agent's active working directory
- Fixed: GUI subprocess failures and non-zero exits are reported in the TUI instead of leaving a false "Opening" state
- Fixed: Explicit `/quit` and TUI cleanup terminate the detached GUI process through one shared lifecycle helper
- Docs: Document `/gui`, its separate Web session, browser launch behavior, and lifecycle in Introspect
- Tests: Add regression coverage for `/gui` command parsing and command registry exposure

## 0.6.17

- Added: Local browser workspace with WebSocket agent bridge, streaming responses, thinking/tool activity, telemetry, todos, source control, terminal PTY, and session replay
- Added: Web UI support for Conversation, Source Control, Terminal, available tools, live trace, approvals, questions, plans, and responsive light/dark themes
- Added: Browser-side command autocomplete, streamed response formatting, fixed-bottom composer, stop-agent control, and local session restoration
- Added: Web server entrypoint through `deepseek --web` with authenticated loopback access and persistent terminal support
- Tests: Add comprehensive WebSocket, terminal replay, source-control, bridge interaction, and security regression coverage

## 0.6.16

- Fixed: Session exports now resolve the requested workspace before loading a session, preventing cross-project exports when session IDs collide or legacy storage contains duplicates
- Fixed: Checkpoint restore rejects path-traversal IDs and only loads generated checkpoint identifiers from the checkpoint directory
- Tests: Add regression coverage for workspace-scoped session exports and checkpoint path traversal

## 0.6.15

- Added: Interactive `ask_user_questions` tool for agent-user dialogue, supporting choice, free-form text, yes/no questions, numeric selection shortcuts, and up to four questions per interaction
- Added: Multi-select answers serialized as JSON array strings so labels containing commas retain unambiguous boundaries while preserving the string-only answer contract
- Enhanced: Tool-call previews now show human-readable arguments for every tool instead of raw JSON, including concise AskUser question summaries and useful path, command, pattern, or scalar previews
- Enhanced: Completed structured tool results are summarized as paths, field/item counts, cancellation states, or concise errors instead of leaking JSON into the TUI
- Fixed: AskUser runtime validation now rejects empty or oversized question lists, and yes/no prompts no longer expose an unsupported `Other` option
- Fixed: Long AskUser previews truncate only the question text while preserving the complete question-count suffix
- Tests: Add coverage for numeric question selection, multi-select JSON serialization, runtime question-list limits, raw-JSON-free tool previews, structured result summaries, and long-question suffix preservation

## 0.6.14

- Added: Gitignore-style `.deepseekignore` enforcement across file access, listings, Grep, Glob, Shell and subagents, with built-in defaults, a non-negotiable `.git`/`.deepseek` safety core, symlink-aware path checks, and explicit blocked-path errors
- Added: Startup setup prompt for materializing `.deepseekignore` defaults, plus global `files.associations` setup for detected VS Code-compatible editors on Linux, macOS and Windows while preserving existing JSONC settings
- Added: Live streaming tool-call status with partial argument previews, per-tool loading messages, and race-safe tool card updates
- Added: Streaming support for Bedrock R1 and Vertex, including the Bedrock AWS event-stream-to-SSE bridge, usage conversion, prompt-based tool-call parsing, and `DEEPSEEK_NO_STREAM=1` fallback to aggregated responses
- Added: Incremental Bedrock R1 markup filtering so `<think>`, `<tool_call>` and related tags never leak to terminal output while thinking remains available through the reasoning callback
- Changed: Clipboard paste handling now centralizes the 60-character/three-line boundary and treats `[Text #n]` placeholders as atomic units during deletion
- Fixed: Grep filtering now preserves colons in filenames, Shell path checks handle quoted paths and command segments, and ignore-file matcher safety rules cannot be negated
- Tests: Add coverage for streaming bridges and markup filtering, live tool status, atomic paste deletion, `.deepseekignore` matching and cache reloads, colon filenames, quoted shell paths, JSONC settings and cross-platform editor settings paths

## 0.6.13

- Added: Expanded lifecycle hooks for session start/end, setup, instruction loading, compaction, permission requests, tool failures and batches, task events, notifications, working-directory changes, worktrees, and MCP elicitation
- Added: Matcher-based hook dispatch with event-specific values, structured hook input metadata, correlation IDs, control decisions, additional context, retries, and permission outcomes
- Added: Hook blocking for permission requests, workflows, worktree operations, and message-history compaction
- Added: Session-end, pre-compaction, and post-compaction integration in the agent lifecycle, plus centralized lifecycle runners for a consistent hook API
- Added: Hook configuration entries and library support for the expanded event set in `/config`
- Changed: Hook settings validation and normalization now preserve matcher groups and distinguish matcher events from direct command events
- Tests: Add Claude Code and Codex lifecycle coverage for event ordering, payloads, matcher dispatch, and manual versus automatic compaction
- Docs: Expand the Introspect hook reference with lifecycle events, matcher values, payloads, and blocking behavior

## 0.6.12

- Fixed: Anchor command and file autocomplete overlays to the input container so clearing a slash command no longer shifts the fullscreen hint or leaves ghost rows in the alternate screen

## 0.6.11

- Added: Native skill loading for built-in and project-defined skills, making valid skill descriptions and instructions available during agent initialization for description-based selection
- Added: `generate-png-images` native skill with local PNG rendering guidance for Pillow, Matplotlib, NumPy, OpenCV, and ImageMagick without requiring an image-generation API key
- Added: Configurable history storage through `DEEPSEEK_HISTORY_PATH`, while preserving the existing default history location
- Changed: Skill and plugin documentation now distinguishes prompt-loaded skills from plugin commands, agents, and hooks that are not yet registered into live runtimes
- Tests: Add coverage for native skill loading, project skill discovery, and isolated history-path cleanup
- Docs: Update the project report with the v0.6.10 release snapshot and comparative architecture analysis

## 0.6.10

- Added: Fullscreen TUI on by default — the session runs in the terminal's alternate screen buffer with the input pinned to the bottom and the transcript scrolling inside a fixed viewport, matching Claude Code's flicker-free renderer
- Added: Environment-aware fullscreen detection — a precedence cascade auto-disables the alternate screen where it is known to break (no TTY, CI, `TERM=dumb`, screen-reader mode, tmux control mode, Windows over SSH) and explains the override in the decision it returns; `DEEPSEEK_FULLSCREEN=1/0` forces either direction
- Added: Scrollbar in the right-hand gutter while fullscreen is active, with half-line resolution (`▀`/`▄`/`█`) so the thumb tracks position to half a row; the column is reserved even with nothing to scroll, since showing and hiding it would re-wrap the transcript and oscillate
- Added: Grab-and-drag the scrollbar thumb, plus click anywhere on the track to jump there — backed by a new pointer-capture path in the vendored Ink (`DOMElement.onPointerDrag` + `findPointerDragTarget`), so a claimed drag bypasses text selection and keeps receiving coordinates past the node's edge
- Added: Transcript scroll keys for fullscreen, where the terminal's own scrollback no longer applies — PageUp/PageDown move half a viewport, the wheel moves three lines, and growth re-pins to the bottom
- Added: One-line hint above the input pointing at `/config`, shown only in fullscreen and only until the first message is sent
- Changed: `interface.alternateScreen` now defaults to on and is labelled "Fullscreen" in `/config`; set it to false to keep native terminal scrollback
- Fixed: Fullscreen state helpers were hardcoded stubs — `isFullscreenActive()` and `isFullscreenEnvEnabled()` always returned false and `isMouseClicksDisabled()` always returned true, leaving the alternate-screen renderer, mouse tracking and text selection inert
- Fixed: Clear a claimed pointer drag on lost-release recovery — releasing outside the window never delivers the SGR release, so the handler stayed armed and hijacked the next drag, scrolling the view while the user tried to select text
- Fixed: Resolve fullscreen once during initialization instead of in the render body, so the tmux control-mode probe no longer spawns a process on every re-render and module state is no longer mutated mid-render
- Fixed: Exclude the scrollbar from text selection so dragging across the transcript neither highlights the gutter nor drops its glyphs into copied text
- Tests: Cover the fullscreen precedence cascade and the scrollbar thumb geometry, including half-line edges, clamping and end-to-end track rendering

## 0.6.9

- Added: Detect and update packages installed via both npm and Bun global installs — checks both package manager directories, updates whichever are found in parallel, and shows the matching install command for each
- Fixed: Silence cssnano postcss-calc warnings on CSS Math Functions during the website build
- Chore: Suppress Node deprecation warnings during the website build

## 0.6.8

- Added: Mirror Claude Code's dynamic workflow monitor — three-level drill-down (run list, phases beside their agents, agent prompt/output), agents pinned to the phase active at spawn, pending phases rendered from parsed meta.phases, and a footer reading "4/4 agents done · 5s · ↓ 226k tokens"
- Fixed: Workflow parser now accepts the JavaScript meta literal the API documents — unquoted keys, single quotes, and trailing commas are evaluated in a sandboxed vm context, while strict JSON keeps working
- Fixed: Keep the monitor stable under long labels and live updates — the initial-run effect fires once per initialRunId, panel cells truncate instead of misaligning borders, and phase/agent columns respect the panel height
- Fixed: Keep workflow identity on state-only agent discovery — the orchestrator subscriber uses the workflow-aware lookup so agents keep their run id and phase; wrapText no longer loops forever on non-positive widths
- Tests: Stop retention tests from spawning 520 processes — seed the audit log and register an in-process handler instead; runtime drops from ~8s to under 1s

## 0.6.7

- Added: Mode and permission summary exposure — `getSystemPrompt()` now returns a safe summary (mode, allowed tools, permission hints) instead of the actual system prompt, with JSDoc explaining the security rationale
- Added: Introspect tool expanded with a comprehensive codebase map, provider guide, settings precedence documentation, and dynamic version from package.json
- Added: Refined Plan mode toolset — lsp and get_goal allowed, git/todo/memory read-only access clarified, subagent and MCP tools restricted
- Added: `edit_file` tracked alongside write_file and patch_file in turn-write metrics and undo snapshot coverage
- Changed: System command description updated to reflect the new permission-focused behavior
- Changed: Tool blocking message now references `/permissions` and mode-appropriate alternatives
- Changed: System prompt rewritten for clarity — autonomous execution, concise communication, and reasoning tag isolation
- Enhanced: WorkflowMonitor with improved workflow state tracking and interaction patterns
- Enhanced: Risk evaluation logic and path safety validation across permission layers
- Tests: Coverage for interaction mode, Introspect tool, risk assessment, plan mode, and WorkflowMonitor interactions

## 0.6.6

- Added: Full mode toggle (Ctrl+O) — expanded thinking (◌), untruncated tool output and shell commands, and a "Full mode · ctrl+o to toggle" footer while active; toggling never interrupts the agent
- Added: Live thinking timer — the thinking block shows "Thinking for N seconds..." counting in real time while the model reasons, then collapses to "Thought for N seconds (ctrl+o to expand)" with the total duration once finished
- Fixed: Live thinking falls back to a generic indicator when no start timestamp is available instead of computing from epoch zero
- Tests: Add rendering coverage for full mode, the live timer, collapsed/expanded thinking blocks, and the verbose footer

## 0.6.5

- Added: Claude Code-style subagent chat — Enter on a subagent row in the activity footer opens its live transcript (@name header, "Message @name" input); messages typed while focused are routed to that subagent via the mailbox
- Added: Progressive token reporting and live reasoning — the footer shows "↓ tokens" growing during a run and the focused view streams the subagent's thinking
- Added: Activity footer renders while focused on a subagent (Enter on main exits focus; v-key keeps the detail view reachable)
- Added: Deterministic loading-spinner messages (rotate on each tool call instead of Math.random)
- Fixed: Reset all subagent callbacks (onMessage/onTokens) on cleanup so detached listeners don't receive later events
- Fixed: Drain coordinator questions on every subagent-loop return path so a message arriving during a final completion is not dropped
- Fixed: Merge consecutive transcript deltas of the same role into one entry; clear subagent focus before slash/! routes to the main agent
- Fixed: Address CodeQL findings — HTML sanitization accepts malformed closing tags and decodes ampersand last; worktree names and emulated tool-call ids use crypto.randomUUID; WebFetch strips script/style with attribute-carrying end tags
- Docs: Improve subagent code documentation with JSDoc comments

## 0.6.4

- Added: Progressive token tracking in the activity footer ("↓ tokens" grows during a subagent run)
- Added: Improved activity display for subagents and workflows
- Docs: Expand the documentation site with new pages and navigation structure

## 0.6.3

- Fixed: Update checks now use an explicit cooldown deadline, so a failed check can retry after ten minutes instead of suppressing notifications for an entire hour.
- Docs: Added a navigable documentation site with separate topic pages and release tracking, making product guidance easier to find than a single long document.
- CI: Added CodeQL analysis with only the workflow permissions it needs and a simpler configuration.
- Docs: Clarified `SECURITY.md` so vulnerability-reporting guidance is easier for contributors to follow.

## 0.6.2

- Docs: Added JSDoc contracts across the agent, orchestration, tools and UI APIs, explaining their public inputs and intended use directly beside the code.
- Enhanced: Subagent creation now receives the already-resolved agent configuration, avoiding a second registry lookup and keeping delegated work aligned with the parent session's configuration.
- Added: Requests for an unregistered agent name now fall back to sequential generic subagents (`Agent1`, `Agent2`, and so on), while configured specialist names continue to resolve normally.

## 0.6.1

- Enhanced: The activity footer has clearer keyboard navigation and detail-mode transitions, making it easier to move between active work and inspect a selected run.
- Added: Connected the activity footer to workflow monitoring and subagent state, so delegated work is represented consistently instead of being detached from its parent activity.
- Docs: Added an architecture and project assessment report covering the system's structure and current implementation.

## 0.6.0

- Enhanced: Workflow discovery, storage, execution and repository settings received stability and safety fixes, with regression coverage for malformed or changing workflow configuration.
- Added: Workflow management commands for discovering and controlling saved workflows, with authorization checks governing their execution.

## 0.5.0

- Added: Introduced the orchestration kernel's persistent store, event bus, thread and task runtimes, workflow engine, and workspace ownership layer as shared foundations for coordinated agent work.
- Refactored: Hardened hook execution and compatibility imports, and simplified kernel hook/workflow runtimes; expanded tests around lifecycle, persistence and workspace boundaries.
- Refactored: Applied the remaining review findings across kernel modules, including event delivery, migrations, task state and workspace path ownership.
- Docs: Reorganized skill guidance and expanded the SDD architecture material to explain how the new orchestration pieces fit together.

## 0.4.15

- Chore: Added a pull-request template with a validation checklist so proposed changes carry consistent review and verification details.
- CI: Restricted checkout workflow permissions and tightened automation security.
- Tests: Extracted reusable Bedrock MCP test helpers and updated coverage for the tool's exported behavior.
- Chore: Release packaging now validates built artifacts and rolls back the release flow when validation fails, preventing a broken package from being published.
- Chore: Rebuilds release artifacts after version changes so the published bundle reflects the version being released.
- CI: Reorganized the CI/CD workflows and testing infrastructure to make build, validation and publication stages more explicit.

## 0.4.14

- Tests: Added regression coverage for terminal behavior and plugin integration, catching breakage in both interactive UI flows and extension loading.

## 0.4.13

- Added: Project-configured MCP servers are opt-in instead of starting implicitly, and the project requires Bun 1.1 or newer for this support.
- Chore: Improved the CRACO development-server configuration with health checks, making local startup failures easier to detect.

## 0.4.12

- Added: Model descriptions make choices easier to distinguish in the selector, while Vim-style navigation adds familiar keyboard movement to the interface.

## 0.4.11

- Added: A configurable maximum continuation count, letting users control how many times the agent may continue a response automatically.
- Style: Replaced the generic package icon with a project-specific SVG and linked provider entries to their documentation.
- Chore: Added QR-code support and upgraded project dependencies needed by the new UI and runtime behavior.

## 0.4.10

- Added: Goals now persist between turns and can continue automatically, allowing multi-step objectives to survive individual response boundaries.

## 0.4.9

- Changed: Session storage is isolated by project and migrated to the new layout, preventing sessions from different workspaces from colliding.
- Enhanced: The website quickstart now uses a responsive layout and decorative SVG artwork so setup guidance remains legible across viewport sizes.

## 0.4.8

- Refactored: Separated tool error handling from tool execution, keeping failure reporting out of each tool's main execution path.

## 0.4.7

- Added: Migration from legacy `.claude` skill directories into `.deepseek`, with duplicate detection to avoid silently overwriting existing skills.
- Changed: Skill discovery now uses the `.deepseek` directory path, matching the project's own configuration namespace.

## 0.4.6

- Enhanced: The landing-page terminal mock now plays its scene with timed animation and streamed output, making the demo feel like a live CLI session rather than a static transcript.

## 0.4.5

- Added: Automatic memory extraction now validates and structures candidate facts before saving them, reducing malformed or unsafe entries in future context.
- Added: The landing page shows npm download activity and provides an install script, giving visitors a direct path from product discovery to installation.
- Added: Introduced the React and Tailwind CSS landing page as the public product entry point.

## 0.4.4

- Added: `/doctor`, `/verify` and `/catalog`, project-guidance loading, a language-server tool, and session export so users can inspect setup, validate work, query the model catalog and carry a session outside the CLI.

## 0.4.3

- Added: External workspace access can now be approved per directory, allowing a task to use a specific trusted path without granting blanket access to every location outside the project.

## 0.4.2

- Added: A feature registry and `/features` command for discovering and controlling experimental capabilities without exposing them as unconditional defaults.
- Enhanced: Micro-compaction now preserves more useful context while trimming redundant conversation content, reducing prompt growth during long sessions.

## 0.4.1

- Added: A visible work divider between tool activity and the assistant's reply, making the transition from execution to response easier to scan.

## 0.4.0

- Added: A side-question flow for asking the agent a brief follow-up while its main task continues; `/btw` replaces the older `/msg` command and routes the answer without cancelling that work.

## 0.3.12

- Refactored: Hardened Vim-mode editing, compaction and terminal rendering so navigation and long-session UI state remain consistent under more input shapes.
- Added: Introduced shared design tokens, word-level diff highlighting and tiered compaction, making visual styling consistent and letting context cleanup preserve more useful detail when possible.

## 0.3.11

- Enhanced: The mobile-authentication QR screen now follows the active theme and has clearer keyboard navigation through its available actions.

## 0.3.10

- Docs: Added a project architecture and status report; refactored worktree handling, border rendering and shared UI components to make those areas easier to maintain.

## 0.3.9

- Added: QR-code generation for mobile authentication so a phone can pair with the local CLI session.
- Fixed: QR generation now reports failures through the application instead of leaving the pairing screen without a useful explanation.

## 0.3.8

- Fixed: The Config menu now wraps and renders text correctly in narrow terminals, keeping labels and values readable instead of clipping or colliding.

## 0.3.7

- Fixed: Returning from a nested settings view now restores the previous focus in narrow layouts, so keyboard navigation does not jump to the wrong row.

## 0.3.6

- Added: Introduced multi-agent session orchestration to coordinate delegated agents and their shared task state within one session.

## 0.3.5

- Added: `/cwd` for inspecting or changing the active working directory and improved session tracking for Git worktrees, keeping each workspace associated with the right conversation.

## 0.3.4

- Added: `/logout` to clear stored credentials and API keys, reset the active provider configuration and return the CLI to its unauthenticated setup state.

## 0.3.3

- Fixed: Frame invalidation now preserves the terminal's alternate-screen history, preventing a redraw from erasing or corrupting the visible session.

## 0.3.2

- Fixed: Corrected the effort-selector track-width calculation so its indicator stays aligned with the available terminal width.
- Tests: Exported a version getter to test update-notifier behavior without depending on package metadata side effects.

## 0.3.1

- Enhanced: Settings panels now adapt their layout and input handling to the terminal dimensions, keeping controls usable as the viewport narrows.

## 0.3.0

- Added: Introduced the settings-management framework and reusable library UIs that later configuration screens can share instead of implementing their own navigation and editing behavior.

## 0.2.17

- Changed: The update notifier now asks before installing instead of silently replacing the global CLI, letting users choose when the new version is applied.

## 0.2.16

- Changed: Plan mode now writes plans through a dedicated `write_plan` tool instead of `write_file`, keeping planning artifacts separate from edits to project files.

## 0.2.15

- Fixed: The Enchant prompt-refinement preference is initialized from saved settings and persisted when changed, so the user's choice remains consistent across CLI launches.

## 0.2.14

- Added: The Plan-mode approval flow: the agent can present a proposed approach for review and waits for approval before carrying out the planned work.
- Docs: Corrected the Bedrock comment text so its explanation matches the behavior it describes.

## 0.2.13

- Changed: Consolidated configuration entry points into `/config`, giving users one place to inspect and update settings instead of separate settings flows.

## 0.2.12

- Added: Context-usage breakdowns and Git-worktree awareness, so users can see what consumes the model context and sessions can follow the workspace they are operating in.
- Chore: Updated the built-in CEO agent's configured model to GPT 5.5.

## 0.2.11

- Chore: Updated the built-in reviewer agent's model configuration to `gpt-5.6-luna`.

## 0.2.10

- Fixed: Corrected the footer-height calculation so terminal content reserves the right number of rows; clarified the component breakdown to make future layout changes safer.

## 0.2.9

- Changed: Removed the `/enchant` alias and made Escape abort the active operation, reducing command ambiguity and providing a direct cancellation key.
- Tests: Updated `/model` and `/models` parsing coverage to reflect their distinct command behavior.
- Chore: Upgraded AWS SDK, React and test dependencies to keep provider integrations and the terminal UI on supported versions.

## 0.2.8

- Added: Consolidated model selection and introduced an interactive effort selector, so users can change the active model and reasoning depth through the terminal UI.

## 0.2.7

- Fixed: Isolated subagent memory by task and corrected loop concurrency, preventing parallel delegates from overwriting or reading one another's state.
- Added: Fixed coder, reviewer and tester specialists with asynchronous communication, giving delegated work clearer roles and a way to report progress.
- Changed: The CEO agent's Git guidance now requires explicit permission for repository changes.
- Tests: Expanded valid timeout and iteration-limit ranges and updated their boundary tests.
- Chore: Increased timeout and iteration ceilings to accommodate longer delegated tasks.

## 0.2.6

- Added: A configurable agent color in the input chrome, making the active agent easier to distinguish at a glance.
- Added: `edit_file` for targeted line-level modifications, avoiding whole-file rewrites when a small surgical change is enough.

## 0.2.4

- Fixed: Hardened plugin discovery and lifecycle handling so malformed or changing plugin state is less likely to break the CLI.
- Added: Plugin install, list, remove and update commands, allowing users to manage extensions from the CLI.

## 0.2.3

- Fixed: Multiline input history now restores and navigates wrapped entries consistently, keeping the cursor on the expected visual line when terminal width changes.

## 0.2.2

- Chore: Added the local settings file to `.gitignore`, preventing machine-specific configuration from being accidentally committed.

## 0.2.1

- Added: A skill registry and installer command so users can discover and install reusable agent skills through the CLI.
- Added: JSON output mode for scripted use and a permissions UI for inspecting and managing tool access.
- Chore: Removed the `THINKING.md` file from the project tree.

## 0.2.0

- Fixed: The input now stays at the bottom of the terminal by measuring content height dynamically, rather than relying on a fixed layout that drifted as the transcript grew.

## 0.1.16

- Chore: Removed unused subsystems, dependencies and imports that were no longer part of the active CLI, reducing maintenance overhead and avoiding shipping dead code.

## 0.1.15

- Fixed: Replaced the single pasted-block state with indexed pasted-text entries, keeping multiple paste payloads separate while the prompt is edited.
- Added: Bracketed-paste support with visible text placeholders, so large terminal pastes remain addressable as one input unit.
- Fixed: Improved role-prefix stripping and tool-call parsing so provider-formatted responses are less likely to leak control text into the conversation.
- Refactored: Removed the obsolete proxy and OAuth modules and simplified provider setup around the supported direct API flows.
- Chore: Removed the OAuth-specific system prompt that was no longer used after the provider architecture change.

## 0.1.14

- Chore: Simplified the release script to a minimal publish flow, making the steps performed during a version release easier to follow.

## 0.1.13

- Fixed: Unknown models now default to a conservative 128K context limit instead of assuming a larger window the provider may not support.
- Added: Updated the DeepSeek model catalog for V4 and its one-million-token context windows, keeping model selection and context accounting aligned with the provider.

## 0.1.12

- Added: A command to turn Enchant prompt refinement on or off without editing configuration files.
- Docs: Translated architecture decision records and reorganized the proxy documentation so contributors can follow the design in English.
- Chore: Removed the obsolete `.reversa` configuration directory from the project.

## 0.1.11

- Chore: Removed private Claude agent directories and refreshed the public demo so the repository presents the shipped DeepSeek Code product.
- Chore: Translated retained agent definitions and removed project-specific skills and task files that were not part of the public distribution.
- Chore: Removed `CLAUDE.md` from the public repository to avoid publishing machine- or workflow-specific instructions.
- Docs: Added `CONTRIBUTING.md` with guidance for outside contributors.
- Docs: Rewrote the README for the public release, covering installation and the project's user-facing capabilities.

## 0.1.10

- Chore: Version bumps now always rebuild the package instead of relying on skip logic, preventing a release from reusing stale generated artifacts.
- Chore: Updated package attribution and added an npm-authentication check before publishing, so release failures are caught before the publish step.

## 0.1.9

- Added: Configurable risk rules for tool actions, allowing permission decisions to account for the operation being requested.
- Enhanced: Approval requests now include the relevant action context, so consent applies to the specific risky operation rather than a vague, reusable permission.

## 0.1.8

- Fixed: Memory synchronization now handles extraction results that are not promises, avoiding runtime errors when a sync implementation returns synchronously.
- Added: An automatic memory-sync step after turns, allowing durable context to be extracted without a separate manual command.
- Chore: Added a build after version changes so published artifacts contain the bumped package metadata.

## 0.1.7

- Fixed: A failed package-manager update no longer interrupts the current CLI session; the failure is handled and the user can continue working.

## 0.1.6

- Fixed: Resolved review findings across the provider and agent paths, including safer AWS credential handling and more reliable Bedrock configuration.
- Fixed: Bedrock now uses environment-based credentials only when both required AWS credentials are present, avoiding partially configured authentication.
- Fixed: Corrected credential resolution and refreshed inference-profile identifiers so supported AWS models can be selected and called reliably.
- Changed: Removed the `medium` effort level because the DeepSeek API maps it to `high`, avoiding a choice that did not produce a distinct provider setting.
- Added: Reusable agent protocols and a skills library, plus the initial Claude-compatible workspace configuration.
- Enhanced: Release preparation now detects untracked files more accurately and reports warnings for the phase that introduced them.

## 0.1.5

- Added: Prompt refinement to improve the wording sent to the model before an agent turn begins.
- Fixed: Prompt-refiner tests now disable the feature after agent initialization, preventing test setup from changing the behavior being measured.
- Fixed: Isolated session-parent tests from `mock.module` state so one test's provider mocks cannot contaminate another.
- Tests: Import session-parent functions directly in focused tests, reducing reliance on broad module mocks.
- Chore: Expanded the release script with explicit options, safety checks and clearer error handling before versioning or publishing.

## 0.1.4

- Added: An effort-command hint and clarified related type names, making the available reasoning-depth control easier to discover.
- Added: A browser-page observer that detects when a DeepSeek response has stopped streaming, plus history formatting and input buffering for the browser proxy's tool-aware conversation flow.
- Chore: Moved public-facing assets into the external public directory used by the project layout.

## 0.1.3

- Changed: Automatic updates install silently in the background; the new CLI version is picked up on the next launch instead of interrupting the current session with an install prompt.
- Changed: Global updates use npm directly rather than trying to infer which package manager installed the CLI.
- Fixed: Update failures are kept out of the active TUI flow, allowing the current session to continue when an update cannot be installed.

## 0.1.2

- Added: Subagent roles are inferred from the task, with role-specific tool permissions so delegated work receives only the tools appropriate to its role
- Added: Subagents retain results from earlier tasks as session memory to provide context for later delegations; that memory resets at the start of each user turn
- Added: Structured subagent results include confidence and metadata; verification can be requested explicitly or triggered for low-confidence file changes and review findings
- Enhanced: Subagent prompts include role descriptions and relevant memory; the TUI shows role and verification status
- Tests: Cover subagent result contracts, memory, permissions, verification and UI status

## 0.1.1

- Added: Agent turns stop after 100 tool-use iterations to prevent an infinite loop, with a notice in the conversation when the limit is reached
- Added: Context can be compacted during a turn when usage crosses its threshold, rather than waiting for the turn to finish
- Added: `/effort` controls reasoning depth with `low`, `medium`, `high` and `max` levels; the selected level adjusts the agent prompt and provider thinking parameters, with `low` disabling thinking and `max` enabling extended reasoning
- Fixed: Rejected tool calls remain consistent in the API conversation; parallel subagents keep the provider and model selected when they started
- Enhanced: WebFetch preserves error context, Bedrock tool-call IDs use UUIDs, and the status bar and theme receive visual refinements

## 0.1.0

- Added: Introduced the agentic tool-use loop and its initial terminal interface, providing the core runtime for asking the model to inspect and change a project.
- Added: Integrated Model Context Protocol (MCP) tools and added theme selection with clearer message rendering in the UI.
- Added: Diff-based file updates so project edits can be applied and reviewed as targeted changes instead of opaque full-file replacements.
- Added: Made project documentation introspectable by the agent and attached the current timestamp to user messages for time-aware work.
