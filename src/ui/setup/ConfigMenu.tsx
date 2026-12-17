import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { execa } from 'execa'
import { mkdir, writeFile } from 'fs/promises'
import { basename, dirname, join } from 'path'
import useInput from '../../ink/hooks/use-input.js'
import type { Key } from '../../ink/events/input-event.js'
import { invalidateInkFrame, withInkPaused } from '../../ink/root.js'
import type { ProviderConfig, ThemeName } from '../../types/provider.js'
import type { DeepSeekSettings, SettingOrigin, SettingsLevel, SettingsSnapshot } from '../../settings/types.js'
import { DEFAULT_SETTINGS, SettingsRepository, getCredentialsPath, resolveSetting } from '../../settings/repository.js'
import { assertProjectConfigPath } from '../../settings/projectPath.js'
import { previewLine } from '../../utils/terminalPreview.js'
import { getThemeColors } from '../theme.js'
import { shouldFilterKey } from '../input/keyFilter.js'
import { TerminalSizeContext } from '../../ink/components/TerminalSizeContext.js'
import Box from '../../ink/components/Box.js'
import Text from '../../ink/components/Text.js'
import AgentLibrary from './AgentLibrary.js'
import HookLibrary from './HookLibrary.js'
import { editPromptMarkdown } from './promptEditor.js'
import { resolvePermission } from '../../permissions/index.js'
import ProviderProfiles from './ProviderProfiles.js'
import { BUDGET_LEVELS, budgetProfile, isBudgetLevel } from '../../settings/budget.js'
import type { ProviderProfile } from '../../utils/providerProfiles.js'

type Kind = 'boolean' | 'enum' | 'number' | 'text' | 'list' | 'json' | 'action'

interface SettingDefinition {
  path: string
  label: string
  description: string
  kind: Kind
  options?: string[]
  aliases?: string[]
  restart?: boolean
  action?: 'provider-profiles' | 'test-provider' | 'preview-refiner' | 'preview-permission' | 'agents' | 'permissions-help' | 'clear-approvals' | 'hooks' | 'clear-memory' | 'clear-sessions-project' | 'clear-sessions-global' | 'reload' | 'open-scope' | 'open-credentials' | 'export' | 'reset-scope' | 'diagnostics'
}

const MODEL_SETTING_PATHS = new Set(['model.default', 'promptRefiner.model', 'agents.subagentModel'])

interface Category {
  id: string
  label: string
  short: string
  description: string
  items: SettingDefinition[]
}

const CATEGORIES: Category[] = [
  {
    id: 'provider', label: 'Provider & Model', short: 'Provider', description: 'Named provider connections and model defaults.',
    items: [
      { path: '$action.provider-profiles', label: 'Provider profiles', description: 'Add, edit, test and switch between private named provider configurations.', kind: 'action', action: 'provider-profiles' },
      { path: 'model.default', label: 'Legacy default model', description: 'Model fallback for configurations that do not use a saved provider profile. Set a preferred model on each profile instead.', kind: 'enum', aliases: ['llm'] },
      { path: 'provider.timeoutMs', label: 'Connection timeout', description: 'Maximum provider request time in milliseconds.', kind: 'number' },
      { path: '$action.test-provider', label: 'Test connection', description: 'Checks latency and asks the active provider for available models.', kind: 'action', action: 'test-provider' },
    ],
  },
  {
    id: 'behavior', label: 'Agent Behavior', short: 'Behavior', description: 'Spending level, default interaction mode and prompt refinement.',
    items: [
      { path: 'budget', label: 'Spending level', description: 'How much this session may spend on itself. Moves thinking depth, delegation width, review and compaction together. Anything you set by hand still wins.', kind: 'enum', options: [...BUDGET_LEVELS], aliases: ['budget', 'cost', 'tokens', 'money', 'broke', 'cheap'] },
      { path: 'interaction.defaultMode', label: 'Default mode', description: 'Build, Plan, Review or Auto. Auto may only be set at User scope.', kind: 'enum', options: ['build', 'plan', 'review', 'auto'] },
      { path: 'promptRefiner.enabled', label: 'Prompt refinement', description: 'Refine sufficiently long coding requests before execution.', kind: 'boolean' },
      { path: 'promptRefiner.model', label: 'Refiner model', description: 'Optional model override; empty inherits the primary model.', kind: 'enum' },
      { path: 'promptRefiner.minimumLength', label: 'Minimum length', description: 'Messages shorter than this character count are never refined.', kind: 'number' },
      { path: 'promptRefiner.excludeTypes', label: 'Never refine', description: 'Comma-separated message types, such as command and follow-up.', kind: 'list' },
      { path: 'goal.maxContinuations', label: 'Default goal turns', description: 'Maximum auto-continuation turns for /goal. Default 10. A goal also pauses after 2 turns in a row without tool calls or file changes. Override per-goal with --turns.', kind: 'number' },
      { path: 'permissions.autoApproveLowRisk', label: 'Autoapprove low risk', description: 'Allow low-risk operations without a prompt. Deny and high-risk checks remain mandatory.', kind: 'boolean' },
      { path: '$action.preview-refiner', label: 'Refiner preview', description: 'Use the current conversation model to compare original and refined prompts.', kind: 'action', action: 'preview-refiner' },
    ],
  },
  {
    id: 'context', label: 'Context & Compaction', short: 'Context', description: 'Automatic context compaction policy.',
    items: [
      { path: 'compaction.enabled', label: 'Auto-compact', description: 'Automatically summarizes context near the configured threshold. Manual compaction remains /compact.', kind: 'boolean' },
      { path: 'compaction.threshold', label: 'Threshold', description: 'Context utilization ratio from 0.70 to 0.95. Default is 0.90.', kind: 'number' },
    ],
  },
  {
    id: 'permissions', label: 'Permissions & Risk', short: 'Permissions', description: 'Allow/deny rules, inheritance and risk checks.',
    items: [
      { path: 'permissions.allow', label: 'Allow rules', description: 'Trusted approvals such as Shell(git *) or ReadFile. User scope only.', kind: 'list', aliases: ['whitelist'] },
      { path: 'permissions.deny', label: 'Deny rules', description: 'Mandatory deny rules. Higher scopes cannot suppress them.', kind: 'list', aliases: ['block blacklist'] },
      { path: 'permissions.suppress', label: 'Suppress inherited allow', description: 'Exact inherited allow rules to hide at this scope.', kind: 'list' },
      { path: 'risk.enabled', label: 'Risk analysis', description: 'Keep high-risk checks active. Only User scope can disable medium-risk checks.', kind: 'boolean' },
      { path: 'risk.thresholds.largeFileLines', label: 'Large file threshold', description: 'Line count that marks an overwrite as high risk.', kind: 'number' },
      { path: 'risk.thresholds.burstCount', label: 'Edit burst threshold', description: 'Number of writes that activates burst risk.', kind: 'number' },
      { path: 'risk.rules', label: 'Custom risk rules', description: 'Add rules by ID. Only User scope can override built-in rules.', kind: 'json' },
      { path: '$action.preview-permission', label: 'Preview rule match', description: 'Enter a tool name and optional JSON arguments to see allow, deny or ask.', kind: 'action', action: 'preview-permission' },
      { path: '$action.permissions-help', label: 'Explain permissions', description: 'Show the same effective policy explained by /permissions.', kind: 'action', action: 'permissions-help' },
      { path: '$action.clear-approvals', label: 'Clear session approvals', description: 'Forget approvals granted for this running session.', kind: 'action', action: 'clear-approvals' },
    ],
  },
  {
    id: 'agents', label: 'Agents', short: 'Agents', description: 'Unified primary/subagent registry and delegation policy.',
    items: [
      { path: '$action.agents', label: 'Agent library', description: 'Create, edit, duplicate, disable or restore scoped JSON agents.', kind: 'action', action: 'agents' },
      { path: 'agents.default', label: 'Default agent', description: 'Primary agent selected for the next session.', kind: 'text', restart: true },
      { path: 'agents.basePrompt', label: 'Subagent base prompt', description: 'Editable prompt composed before each specialization. The executor protocol remains protected.', kind: 'text' },
      { path: 'agents.subagentModel', label: 'Subagent model', description: 'Default model for delegated work.', kind: 'enum' },
      { path: 'agents.concurrency', label: 'Concurrency', description: 'Maximum concurrent subagents, from 1 to 16.', kind: 'number' },
      { path: 'agents.maxAggregateTokens', label: 'Turn token budget', description: 'Target for reported tokens across primary and delegated model calls in one turn. Output is capped; prompt-token overshoot is detected after dispatch.', kind: 'number' },
      { path: 'agents.maxAggregateCostUsd', label: 'Turn cost budget', description: 'Estimated USD spend across primary and delegated model calls in one turn. Output is capped when pricing is verified; prompt-cost overshoot is detected after dispatch.', kind: 'number' },
      { path: 'agents.permissionPolicy', label: 'Permission policy', description: 'Inherit parent rules or isolate allow rules. Parent deny and risk rules always remain.', kind: 'enum', options: ['inherit', 'isolated'] },
      { path: 'agents.additionalDirectories', label: 'Additional directories', description: 'Comma-separated agent library paths.', kind: 'list' },
      { path: 'agents.disabledBuiltins', label: 'Disabled built-ins', description: 'Built-ins disabled by name. Restore removes the scoped override.', kind: 'list' },
    ],
  },
  {
    id: 'memory', label: 'Memory & Sessions', short: 'Memory', description: 'Memory scope, retention, resume and safe export.',
    items: [
      { path: 'memory.enabled', label: 'Memory', description: 'Enable durable agent and user memory.', kind: 'boolean' },
      { path: 'memory.scope', label: 'Memory scope', description: 'Store memory globally for the user or within this project.', kind: 'enum', options: ['user', 'project'] },
      { path: 'sessions.retention', label: 'Session retention', description: 'Maximum chats across all projects. User scope only. Default is 50.', kind: 'number' },
      { path: 'sessions.autoResume', label: 'Auto-resume', description: 'Off or resume the last session for this project. Explicit CLI flags always win.', kind: 'enum', options: ['off', 'project-last'], restart: true },
      { path: '$action.clear-memory', label: 'Clear active memory', description: 'Clear the effective User or Project memory directory after confirmation.', kind: 'action', action: 'clear-memory' },
      { path: '$action.clear-sessions-project', label: 'Clear project sessions', description: 'Delete saved sessions whose working directory is this project.', kind: 'action', action: 'clear-sessions-project' },
      { path: '$action.clear-sessions-global', label: 'Clear all sessions', description: 'Delete all saved sessions globally. Requires explicit confirmation.', kind: 'action', action: 'clear-sessions-global' },
      { path: '$action.export', label: 'Export settings', description: 'Save redacted settings only. Excludes chats and memory.', kind: 'action', action: 'export' },
    ],
  },
  {
    id: 'git', label: 'Git & Worktrees', short: 'Git', description: 'Checkpoints, isolated work and mutation review.',
    items: [
      { path: 'git.checkpoint', label: 'Automatic checkpoint', description: 'Checkpoint files before mutating tools edit them.', kind: 'boolean' },
      { path: 'git.worktree', label: 'Worktree policy', description: 'Disable, ask, or automatically isolate work in a worktree.', kind: 'enum', options: ['off', 'ask', 'auto'] },
      { path: 'git.branchPattern', label: 'Branch pattern', description: 'Template for worktree branches. Supports {slug} and {shortId}.', kind: 'text' },
      { path: 'git.reviewDiff', label: 'Review diff', description: 'Review the diff before releasing a final response after mutations.', kind: 'boolean' },
      { path: 'git.verifyAfterEdit', label: 'Verify after edit', description: 'Offer the detected project test command after an agent changes files.', kind: 'boolean' },
      { path: 'git.generatedPatterns', label: 'Generated files', description: 'Patterns excluded from checkpoints, tracking and review, but still editable.', kind: 'list' },
    ],
  },
  {
    id: 'interface', label: 'Interface', short: 'Interface', description: 'Theme, language, density and information visibility.',
    items: [
      { path: 'interface.theme', label: 'Theme', description: 'Color theme for the TUI.', kind: 'enum', options: ['dark', 'light', 'dark-daltonized', 'light-daltonized', 'dark-ansi', 'light-ansi'] },
      { path: 'interface.language', label: 'Language', description: 'Preferred response language.', kind: 'text' },
      { path: 'interface.vim', label: 'Vim input', description: 'Persist Vim-style input mode.', kind: 'boolean' },
      { path: 'interface.density', label: 'Density', description: 'Compact or comfortable vertical spacing.', kind: 'enum', options: ['compact', 'comfortable'] },
      { path: 'interface.reducedMotion', label: 'Reduced motion', description: 'Disable non-essential shimmer and motion.', kind: 'boolean' },
      { path: 'interface.alternateScreen', label: 'Fullscreen', description: 'Run the TUI in the terminal alternate buffer, pinning the input to the bottom. On by default. Turn it off to keep native scrollback. Applies next session.', kind: 'boolean', restart: true },
      { path: 'interface.showThoughts', label: 'Show thoughts', description: 'Show or hide reasoning panels without deleting history data.', kind: 'boolean' },
      { path: 'interface.showToolCalls', label: 'Show tool calls', description: 'Show tool call details in the transcript.', kind: 'boolean' },
      { path: 'interface.showDiffs', label: 'Show diffs', description: 'Show diffs while preserving their history records.', kind: 'boolean' },
      { path: 'interface.statusBar', label: 'Status bar order', description: 'Order of mode, model, workspace, tokens, branch and context. Separate with commas.', kind: 'list' },
      { path: 'interface.narrowPriority', label: 'Narrow priorities', description: 'Truncation priority for status items in narrow terminals.', kind: 'list' },
      { path: 'interface.subagentStatusLine', label: 'Subagent status line', description: 'Optional trusted User-scoped command. Project and Local values are ignored. Receives task JSON on stdin and returns JSONL rows with id and content.', kind: 'json' },
    ],
  },
  {
    id: 'hooks', label: 'Hooks', short: 'Hooks', description: 'User-scoped executable lifecycle hooks.',
    items: [
      { path: '$action.hooks', label: 'Hook library', description: 'Create, edit, enable, disable, test and remove hooks. Project hooks are shown as ignored.', kind: 'action', action: 'hooks' },
      { path: 'hooks.PreToolUse', label: 'PreToolUse hooks', description: 'User-only matcher/command hooks run before tools.', kind: 'json' },
      { path: 'hooks.PostToolUse', label: 'PostToolUse hooks', description: 'User-only matcher/command hooks run after tools.', kind: 'json' },
      { path: 'hooks.PermissionRequest', label: 'PermissionRequest hooks', description: 'User-only matcher/command hooks can allow or deny permission requests.', kind: 'json' },
      { path: 'hooks.UserPromptSubmit', label: 'UserPromptSubmit hooks', description: 'User-only command hooks run before a prompt is processed.', kind: 'json' },
      { path: 'hooks.Stop', label: 'Stop hooks', description: 'User-only command hooks run when a turn is ready to stop.', kind: 'json' },
      { path: 'hooks.SessionStart', label: 'SessionStart hooks', description: 'User-only matcher hooks; match source: startup, resume, clear, or compact.', kind: 'json' },
      { path: 'hooks.SessionEnd', label: 'SessionEnd hooks', description: 'User-only matcher hooks; match reason: clear, logout, prompt_input_exit, or other.', kind: 'json' },
      { path: 'hooks.PreCompact', label: 'PreCompact hooks', description: 'User-only matcher hooks before compaction; match trigger: manual or auto.', kind: 'json' },
      { path: 'hooks.PostCompact', label: 'PostCompact hooks', description: 'User-only matcher hooks after compaction; match trigger: manual or auto.', kind: 'json' },
      { path: 'hooks.SubagentStart', label: 'SubagentStart hooks', description: 'User-only matcher/command hooks run when a subagent starts.', kind: 'json' },
      { path: 'hooks.SubagentStop', label: 'SubagentStop hooks', description: 'User-only matcher/command hooks run when a subagent stops.', kind: 'json' },
      { path: 'hooks.Setup', label: 'Setup hooks', description: 'User-only matcher hooks; match trigger: init or maintenance.', kind: 'json' },
      { path: 'hooks.InstructionsLoaded', label: 'InstructionsLoaded hooks', description: 'User-only matcher hooks run when project instructions are loaded.', kind: 'json' },
      { path: 'hooks.UserPromptExpansion', label: 'UserPromptExpansion hooks', description: 'User-only matcher hooks run when a command expands into a prompt.', kind: 'json' },
      { path: 'hooks.MessageDisplay', label: 'MessageDisplay hooks', description: 'User-only command hooks run when assistant text is displayed.', kind: 'json' },
      { path: 'hooks.PostToolUseFailure', label: 'PostToolUseFailure hooks', description: 'User-only matcher hooks run after a tool fails.', kind: 'json' },
      { path: 'hooks.PostToolBatch', label: 'PostToolBatch hooks', description: 'User-only command hooks run after a tool batch resolves.', kind: 'json' },
      { path: 'hooks.PermissionDenied', label: 'PermissionDenied hooks', description: 'User-only matcher hooks run when automatic permission denies a tool.', kind: 'json' },
      { path: 'hooks.Notification', label: 'Notification hooks', description: 'User-only matcher hooks run when the CLI emits a notification.', kind: 'json' },
      { path: 'hooks.TaskCreated', label: 'TaskCreated hooks', description: 'User-only command hooks run when a task is created.', kind: 'json' },
      { path: 'hooks.TaskCompleted', label: 'TaskCompleted hooks', description: 'User-only command hooks run when a task completes.', kind: 'json' },
      { path: 'hooks.StopFailure', label: 'StopFailure hooks', description: 'User-only matcher hooks run when a turn ends with an API failure.', kind: 'json' },
      { path: 'hooks.TeammateIdle', label: 'TeammateIdle hooks', description: 'User-only command hooks run when a teammate becomes idle.', kind: 'json' },
      { path: 'hooks.ConfigChange', label: 'ConfigChange hooks', description: 'User-only matcher hooks run when settings change.', kind: 'json' },
      { path: 'hooks.CwdChanged', label: 'CwdChanged hooks', description: 'User-only command hooks run when the working directory changes.', kind: 'json' },
      { path: 'hooks.DirectoryAdded', label: 'DirectoryAdded hooks', description: 'User-only matcher hooks run when a directory is added.', kind: 'json' },
      { path: 'hooks.FileChanged', label: 'FileChanged hooks', description: 'User-only matcher hooks run when a watched file changes.', kind: 'json' },
      { path: 'hooks.WorktreeCreate', label: 'WorktreeCreate hooks', description: 'User-only command hooks run before a worktree is created.', kind: 'json' },
      { path: 'hooks.WorktreeRemove', label: 'WorktreeRemove hooks', description: 'User-only command hooks run when a worktree is removed.', kind: 'json' },
      { path: 'hooks.Elicitation', label: 'Elicitation hooks', description: 'User-only matcher hooks run when an MCP server requests input.', kind: 'json' },
      { path: 'hooks.ElicitationResult', label: 'ElicitationResult hooks', description: 'User-only matcher hooks run after an MCP elicitation response.', kind: 'json' },
    ],
  },
  {
    id: 'advanced', label: 'Advanced', short: 'Advanced', description: 'Paths, reload, diagnostics, reset and raw files.',
    items: [
      { path: '$action.reload', label: 'Reload settings', description: 'Re-read all scopes and apply compatible values without restarting.', kind: 'action', action: 'reload' },
      { path: '$action.open-scope', label: 'Open scope file', description: 'Pause the TUI and open the selected scope JSON in $VISUAL or $EDITOR.', kind: 'action', action: 'open-scope' },
      { path: '$action.open-credentials', label: 'Open legacy credentials', description: 'Open ~/.deepseek/config.json. Edit current keys in Provider profiles.', kind: 'action', action: 'open-credentials' },
      { path: '$action.diagnostics', label: 'Diagnostics', description: 'Show scope paths, validation issues and unknown top-level keys.', kind: 'action', action: 'diagnostics' },
      { path: 'lsp.servers', label: 'Language servers', description: 'User-scoped JSON array of trusted LSP commands and file extensions.', kind: 'json' },
      { path: 'lsp.timeoutMs', label: 'LSP timeout', description: 'Maximum language-server request time in milliseconds.', kind: 'number' },
      { path: 'mcp.enabled', label: 'Enable project MCP servers', description: 'User opt-in only. Each workspace and exact .deepseek/mcp.json hash still requires a separate confirmation.', kind: 'boolean', restart: true },
      { path: '$action.reset-scope', label: 'Reset scope', description: 'Remove all known and unknown settings overrides from the selected scope.', kind: 'action', action: 'reset-scope' },
      { path: '$action.export', label: 'Export effective settings', description: 'Save redacted settings in .deepseek. Excludes chats and memory.', kind: 'action', action: 'export' },
    ],
  },
]

export type SettingsLayout = 'wide' | 'medium' | 'narrow'
/** Breakpoints for the settings menu: wide at 110+ columns, medium at 72+, narrow below. */
export function getSettingsLayout(width: number): SettingsLayout {
  return width >= 110 ? 'wide' : width >= 72 ? 'medium' : 'narrow'
}

/** The category list holds short labels; 25 columns already fits them all. */
const CATEGORY_COLUMN = 25

/**
 * How much room the settings list gets in the wide layout.
 *
 * This was pinned at 38 columns, which is where a roomy terminal still
 * clipped "Legacy default model" and cut a category description off
 * mid-word while a third of the screen sat empty. It follows the terminal
 * now, but only so far: the rows are laid out with `space-between`, so
 * every extra column goes into the gap between a label and its value, and
 * past a point the two stop reading as one row. The ceiling covers the
 * longest label in the menu (26 characters) plus a generous value.
 */
export function itemsColumnWidth(terminalWidth: number): number {
  // Outer padding, the category column and the divider are already spoken for.
  const available = terminalWidth - CATEGORY_COLUMN - 4
  return Math.max(38, Math.min(60, available))
}
/** Leave room for the stacked detail, header and footer on smaller screens. */
export function getSettingsNavigationHeight(height: number): number {
  return Math.max(6, height - 15)
}
export { CATEGORIES as SETTINGS_CATEGORIES }

const USER_ONLY_FIELDS = new Set([
  'interface.subagentStatusLine', 'permissions.autoApproveLowRisk', 'permissions.allow', 'sessions.retention',
  'provider.name', 'provider.endpoint', 'provider.region', 'provider.profile', 'provider.projectId', 'provider.location',
  'provider.activeProfileId', 'mcp.enabled',
])

interface ConfigMenuProps {
  cwd?: string
  initialCategory?: string
  onClearMemory?(): Promise<void>
  currentTheme: ThemeName
  currentLanguage: string | null
  enchantEnabled: boolean
  onThemeSelect(t: ThemeName): void
  onLanguageSet(lang: string): void
  onEnchantToggle(enabled: boolean): void
  onClose(): void
  onThemeChange?(t: ThemeName): void
  onSettingsChanged?(settings: DeepSeekSettings, snapshot: SettingsSnapshot): void | Promise<void>
  onTestConnection?(): Promise<string[]>
  onActivateProviderProfile?(profile: ProviderProfile): Promise<'active' | 'queued'>
  onTestProviderProfile?(profile: ProviderConfig): Promise<string[]>
  onClearApprovals?(): void
  onPermissionsHelp?(): string
  onPreviewRefiner?(prompt: string): Promise<string>
}

/** Formats a setting value for the list: `—` when unset, ON/OFF for booleans, comma-joined arrays, JSON for objects. */
function displayValue(value: unknown): string {
  if (value === undefined || value === null || value === '') return '—'
  if (typeof value === 'boolean') return value ? 'ON' : 'OFF'
  if (Array.isArray(value)) return value.length ? previewLine(value.map(item => typeof item === 'string' ? item : JSON.stringify(item)).join(', ')) : '[]'
  return previewLine(typeof value === 'object' ? JSON.stringify(value) : String(value))
}

/** Reads a dotted path (e.g. `interface.theme`) out of the settings object, returning undefined when any segment is missing. */
function valueAt(settings: DeepSeekSettings, path: string): unknown {
  return path.split('.').reduce<unknown>((value, key) => value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined, settings)
}

/** Visible page of settings rows that only scrolls once the selection passes the last visible row, with flags for hidden rows above and below. */
export function getSettingsWindow<T>(items: T[], selected: number, max: number): { before: boolean; after: boolean; start: number; values: T[] } {
  if (items.length <= max) return { before: false, after: false, start: 0, values: items }
  // Keep the current page still until the selection reaches its last visible row.
  // Centering on every key press makes terminal renderers repaint and compress rows.
  const start = Math.max(0, Math.min(selected - max + 1, items.length - max))
  return { before: start > 0, after: start + max < items.length, start, values: items.slice(start, start + max) }
}

/** Cycles to the option after the current value, wrapping around (and starting at the first when the value is not an option). */
export function getNextSettingOption(current: unknown, options: string[]): string {
  return options[(options.indexOf(String(current ?? '')) + 1) % options.length] ?? ''
}

/** The `/config` settings screen: browses setting categories per scope (user, project or local) with search, inline editing and actions, and opens the agent, hook and provider-profile libraries; layout adapts to wide, medium and narrow terminals. */
export default function ConfigMenu(props: ConfigMenuProps) {
  const cwd = props.cwd ?? process.cwd()
  const repository = useMemo(() => new SettingsRepository(cwd), [cwd])
  const [snapshot, setSnapshot] = useState<SettingsSnapshot | null>(null)
  const [scope, setScope] = useState<SettingsLevel>('user')
  const initialCategory = Math.max(0, CATEGORIES.findIndex(category => category.id === props.initialCategory))
  const [categoryIndex, setCategoryIndex] = useState(initialCategory)
  const [itemIndex, setItemIndex] = useState(0)
  const [focus, setFocus] = useState<'categories' | 'items'>('categories')
  const [showDetail, setShowDetail] = useState(false)
  const narrowPage = showDetail ? 'detail' : focus
  const [searching, setSearching] = useState(false)
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<SettingDefinition | null>(null)
  const [editorValue, setEditorValue] = useState('')
  const [status, setStatus] = useState('Loading settings…')
  const [busy, setBusy] = useState(false)
  const [apiModels, setApiModels] = useState<string[]>([])
  const [confirmAction, setConfirmAction] = useState<'reset-scope' | 'clear-memory' | 'clear-sessions-project' | 'clear-sessions-global' | null>(null)
  const [library, setLibrary] = useState<'agents' | 'hooks' | 'profiles' | null>(null)
  const firstPaint = useRef(true)

  const terminal = useContext(TerminalSizeContext)
  const width = terminal?.columns ?? (process.stdout.columns || 80)
  const height = terminal?.rows ?? (process.stdout.rows || 24)
  const layout = getSettingsLayout(width)
  useEffect(() => { if (layout !== 'narrow') setShowDetail(false) }, [layout])
  const categoryColumn = layout === 'wide' ? CATEGORY_COLUMN : 17
  // Keep enough space for both a readable value and a wrapped explanation.
  const sideDetail = width >= 132
  const available = width - categoryColumn - 3
  const itemsColumn = sideDetail ? Math.round((available - 1) / 2) : available
  const colors = getThemeColors(props.currentTheme)

  const reload = async (message = 'Settings reloaded') => {
    setBusy(true)
    try {
      const next = await repository.reload()
      setSnapshot(next)
      await props.onSettingsChanged?.(next.effective, next)
      const problem = next.issues.find(issue => issue.severity === 'error')
      setStatus(problem ? `Check ${problem.level} · ${problem.path || 'JSON file'} · ${problem.message}` : message)
    } catch (error) {
      setStatus(`Error: ${(error as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => { void reload('Ready') }, [repository])

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase()
    if (!query) return CATEGORIES
    return CATEGORIES.map(category => ({
      ...category,
      items: category.items.filter(item => [item.label, item.description, category.label, ...(item.aliases ?? [])].join(' ').toLowerCase().includes(query)),
    })).filter(category => category.items.length > 0)
  }, [search])
  useEffect(() => { setCategoryIndex(search ? 0 : initialCategory); setItemIndex(0) }, [search, initialCategory])
  useEffect(() => {
    // The settings list changes styles and occasionally its visible window on
    // the same keypress. Force full damage so shorter/reordered terminal rows
    // cannot inherit cells from the previous frame.
    invalidateInkFrame(process.stdout, firstPaint.current)
    firstPaint.current = false
  }, [categoryIndex, itemIndex, focus, scope, search, width, height])

  const category = filtered[Math.min(categoryIndex, Math.max(0, filtered.length - 1))]
  const item = category?.items[Math.min(itemIndex, Math.max(0, category.items.length - 1))]
  const effectiveValue = item && snapshot
    ? valueAt(snapshot.effective, item.path)
    : undefined

  const saveValue = async (definition: SettingDefinition, raw: string) => {
    try {
      setBusy(true)
      if (definition.path === '$preview') {
        setStatus(await props.onPreviewRefiner?.(raw) ?? 'Refiner preview unavailable')
      } else if (definition.path === '$permission-preview') {
        const separator = raw.indexOf(' ')
        const tool = (separator < 0 ? raw : raw.slice(0, separator)).trim()
        let args: Record<string, unknown> = {}
        if (separator >= 0 && raw.slice(separator + 1).trim()) args = JSON.parse(raw.slice(separator + 1)) as Record<string, unknown>
        const decision = resolvePermission(snapshot?.effective.permissions, tool, args)
        setStatus(`Permission preview · ${tool}: ${decision.toUpperCase()}`)
      } else {
        let value: unknown = raw
        if (definition.kind === 'boolean') value = raw === 'true'
        if (definition.kind === 'number') value = Number(raw)
        if (definition.kind === 'list') value = raw.split(',').map(entry => entry.trim()).filter(Boolean)
        if (definition.kind === 'json') value = raw.trim() ? JSON.parse(raw) : []
        const next = raw === '' && definition.kind === 'text'
          ? await repository.unset(scope, definition.path)
          : await repository.set(scope, definition.path, value)
        setSnapshot(next)
        await props.onSettingsChanged?.(next.effective, next)
        if (definition.path === 'interface.theme') props.onThemeSelect(next.effective.interface?.theme ?? 'dark')
        if (definition.path === 'interface.language') {
          const language = valueAt(next.effective, definition.path)
          if (typeof language === 'string') props.onLanguageSet(language)
        }
        if (definition.path === 'promptRefiner.enabled') props.onEnchantToggle(next.effective.promptRefiner?.enabled === true)
        const issue = next.issues.find(item => item.level === scope && item.path === definition.path)
        const origin = resolveSetting(next, definition.path).origin
        if (issue) setStatus(`Saved · ${issue.message}`)
        else if (origin !== scope) setStatus(`Saved · ${origin} scope takes priority`)
        else setStatus(definition.restart ? 'Saved · active next session' : 'Saved · active now')
      }
    } catch (error) {
      setStatus(`Error: ${(error as Error).message}`)
    } finally {
      setBusy(false)
      setEditing(null)
      setEditorValue('')
    }
  }

  const openExternal = async (path: string) => {
    const editor = process.env.VISUAL || process.env.EDITOR
    if (!editor) { setStatus('Set $VISUAL or $EDITOR first'); return }
    await mkdir(dirname(path), { recursive: true })
    try {
      await withInkPaused(() => execa(editor, [path], { stdio: 'inherit' }).then(() => undefined))
    } catch (error) {
      setStatus(`Editor error: ${(error as Error).message}`)
    } finally { await reload('File closed · settings reloaded') }
  }

  const runAction = async (definition: SettingDefinition) => {
    try { switch (definition.action) {
      case 'reload': await reload(); break
      case 'test-provider': {
        if (!props.onTestConnection) { setStatus('Connection test unavailable'); break }
        setBusy(true)
        const started = Date.now()
        try {
          const models = await props.onTestConnection()
          setApiModels(models)
          setStatus(`Connected in ${Date.now() - started}ms · ${models.length} model${models.length === 1 ? '' : 's'} found`)
        } catch (error) { setStatus(`Connection failed: ${(error as Error).message}`) }
        finally { setBusy(false) }
        break
      }
      case 'preview-refiner':
        setEditing({ ...definition, path: '$preview', kind: 'text', label: 'Prompt to preview' })
        setEditorValue('')
        setStatus('Type a prompt and press Enter')
        break
      case 'preview-permission':
        setEditing({ ...definition, path: '$permission-preview', kind: 'text', label: 'Tool and JSON arguments' })
        setEditorValue('shell {"command":"git status"}')
        setStatus('Format: tool_name {"argument":"value"}')
        break
      case 'permissions-help': setStatus(props.onPermissionsHelp?.().replace(/\n/g, ' · ').slice(0, Math.max(40, width - 12)) ?? 'Use /permissions for the effective policy'); break
      case 'clear-approvals': props.onClearApprovals?.(); setStatus('Session approvals cleared'); break
      case 'open-scope':
        if (snapshot) {
          const path = snapshot.levels[scope].path
          if (scope !== 'user') await assertProjectConfigPath(cwd, path)
          await openExternal(path)
        }
        break
      case 'open-credentials': await openExternal(getCredentialsPath()); break
      case 'diagnostics': {
        const paths = snapshot ? (['user', 'project', 'local'] as SettingsLevel[]).map(level => `${level}: ${snapshot.levels[level].path}`).join(' · ') : 'paths unavailable'
        const issues = snapshot?.issues.length ? snapshot.issues.map(issue => `${issue.level ?? 'effective'}:${issue.path || 'JSON'} ${issue.message}`).join(' · ') : 'no validation issues'
        const unknown = snapshot?.unknownPaths.length ? snapshot.unknownPaths.join(', ') : 'none'
        setStatus(`${paths} · Unknown keys: ${unknown} · ${issues}`)
        break
      }
      case 'export': {
        const bundle = await repository.export()
        const path = join(cwd, '.deepseek', `settings-export-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
        await assertProjectConfigPath(cwd, path)
        await mkdir(dirname(path), { recursive: true, mode: 0o700 })
        await writeFile(path, `${JSON.stringify(bundle, null, 2)}\n`, { mode: 0o600, flag: 'wx' })
        setStatus(`Settings exported · review before sharing · .deepseek/${basename(path)}`)
        break
      }
      case 'reset-scope': setConfirmAction('reset-scope'); setStatus(`Press y to reset all ${scope} overrides, or n to cancel`); break
      case 'clear-memory': setConfirmAction('clear-memory'); setStatus(`Press y to clear ${snapshot?.effective.memory?.scope === 'project' ? 'project' : 'user'} memory · n cancels`); break
      case 'clear-sessions-project': setConfirmAction('clear-sessions-project'); setStatus(`Press y to delete chats in ${previewLine(basename(cwd))} · n cancels`); break
      case 'clear-sessions-global': setConfirmAction('clear-sessions-global'); setStatus('Press y to delete ALL saved sessions, or n to cancel'); break
      case 'agents': setLibrary('agents'); break
      case 'hooks': setLibrary('hooks'); break
      case 'provider-profiles': setLibrary('profiles'); break
      default: setStatus('Unknown settings action')
    } } catch (error) { setStatus(`Error: ${(error as Error).message}`) }
  }

  const activate = async (definition: SettingDefinition) => {
    if (!snapshot || busy) return
    if (USER_ONLY_FIELDS.has(definition.path) && scope !== 'user') {
      setStatus('Ignored outside User scope · switch to User to edit')
      return
    }
    if (definition.path === 'agents.basePrompt') {
      try { await saveValue(definition, await editPromptMarkdown('subagent-base-prompt', String(effectiveValue ?? ''))) }
      catch (error) { setStatus(`Editor error: ${(error as Error).message}`) }
      return
    }
    if (definition.kind === 'action') { await runAction(definition); return }
    if (definition.kind === 'boolean') {
      const current = Boolean(valueAt(snapshot.effective, definition.path))
      await saveValue(definition, String(!current))
      return
    }
    if (definition.kind === 'enum') {
      let options = definition.options ?? []
      if (MODEL_SETTING_PATHS.has(definition.path)) {
        let models = apiModels
        if (!models.length) {
          setBusy(true)
          setStatus('Loading provider models…')
          try { models = await props.onTestConnection?.() ?? [] }
          catch (error) { setStatus(`Model list failed: ${(error as Error).message}`); return }
          finally { setBusy(false) }
          if (!models.length) { setStatus('No models found · check Provider › Test connection'); return }
          setApiModels(models)
        }
        options = definition.path === 'model.default' ? models : ['', ...models]
      }
      await saveValue(definition, getNextSettingOption(effectiveValue, options))
      return
    }
    setEditing(definition)
    if (definition.kind === 'json') setEditorValue(effectiveValue ? JSON.stringify(effectiveValue) : '[]')
    else setEditorValue(Array.isArray(effectiveValue) ? effectiveValue.join(', ') : effectiveValue === undefined ? '' : String(effectiveValue))
  }

  useInput((input: string, key: Key, event) => {
    if (key.wheelUp || key.wheelDown || shouldFilterKey(event.keypress)) return
    if (key.isPasted && !editing && !searching) return
    if (confirmAction) {
      if (input.toLowerCase() === 'y') {
        const action = confirmAction
        setConfirmAction(null)
        void (async () => {
          try {
            if (action === 'reset-scope') {
              const next = await repository.reset(scope)
              setSnapshot(next); await props.onSettingsChanged?.(next.effective, next); setStatus(`${scope} scope reset`)
            } else if (action === 'clear-memory') {
              if (!props.onClearMemory) throw new Error('Memory unavailable')
              await props.onClearMemory()
              setStatus('Active memory cleared')
            } else {
              const { clearSessions } = await import('../../agent/session.js')
              const count = await clearSessions(action === 'clear-sessions-global' ? 'global' : 'project', cwd)
              setStatus(`${count} session${count === 1 ? '' : 's'} deleted`)
            }
          } catch (error) { setStatus(`Error: ${(error as Error).message}`) }
        })()
      } else if (input.toLowerCase() === 'n' || key.escape) { setConfirmAction(null); setStatus('Destructive action cancelled') }
      return
    }
    if (editing) {
      if (key.escape) { setEditing(null); setEditorValue(''); setStatus('Edit cancelled'); return }
      if (key.return) { void saveValue(editing, editorValue); return }
      if (key.backspace || key.delete) { setEditorValue(value => value.slice(0, -1)); return }
      if (input && !key.ctrl && !key.meta) setEditorValue(value => value + input)
      return
    }
    if (searching) {
      if (key.escape) { setSearching(false); setSearch(''); setCategoryIndex(0); setItemIndex(0); return }
      if (key.return) { setSearching(false); setCategoryIndex(0); setItemIndex(0); setShowDetail(false); setFocus(filtered.length ? 'items' : 'categories'); return }
      if (key.backspace || key.delete) { setSearch(value => value.slice(0, -1)); return }
      if (input && !key.ctrl && !key.meta) setSearch(value => value + input)
      return
    }
    if (key.tab) {
      const scopes: SettingsLevel[] = ['user', 'project', 'local']
      setScope(current => scopes[(scopes.indexOf(current) + (key.shift ? scopes.length - 1 : 1)) % scopes.length]!)
      return
    }
    if (input === '/') { setSearching(true); return }
    if (key.escape && search) { setSearch(''); return }
    if (key.escape || input === 'q') {
      if (layout === 'narrow' && narrowPage !== 'categories') {
        if (narrowPage === 'detail') { setShowDetail(false); setFocus('items') }
        else { setShowDetail(false); setFocus('categories') }
      } else props.onClose()
      return
    }
    if (key.leftArrow && layout !== 'narrow') { setFocus('categories'); return }
    if (key.rightArrow && layout !== 'narrow') { if (category?.items.length) setFocus('items'); return }
    if (key.upArrow || input === 'k') {
      if (focus === 'categories' || (layout === 'narrow' && narrowPage === 'categories')) {
        if (filtered.length === 0) return
        setCategoryIndex(index => (index - 1 + filtered.length) % filtered.length); setItemIndex(0)
      } else if (category?.items.length) setItemIndex(index => (index - 1 + category.items.length) % category.items.length)
      return
    }
    if (key.downArrow || input === 'j') {
      if (focus === 'categories' || (layout === 'narrow' && narrowPage === 'categories')) {
        if (filtered.length === 0) return
        setCategoryIndex(index => (index + 1) % filtered.length); setItemIndex(0)
      } else if (category?.items.length) setItemIndex(index => (index + 1) % category.items.length)
      return
    }
    if (key.return) {
      if (layout === 'narrow' && narrowPage === 'categories') { if (category) { setShowDetail(false); setFocus('items') } return }
      if (layout === 'narrow' && narrowPage === 'items') { if (item) setShowDetail(true); return }
      if (focus === 'categories') { if (category?.items.length) setFocus('items'); return }
      if (item) void activate(item)
      return
    }
    if ((input === 'e' || input === ' ') && item && (focus === 'items' || layout === 'narrow')) void activate(item)
    if (input === 'r' && item && snapshot && !item.path.startsWith('$')) {
      void repository.unset(scope, item.path).then(async next => {
        setSnapshot(next)
        await props.onSettingsChanged?.(next.effective, next)
        setStatus(USER_ONLY_FIELDS.has(item.path) && scope !== 'user'
          ? 'Ignored override removed · User scope controls this setting'
          : 'Override removed · inherited value active')
      }).catch(error => setStatus(`Error: ${error.message}`))
    }
  }, { isActive: library === null })

  const resolution = item && snapshot && !item.path.startsWith('$') ? resolveSetting(snapshot, item.path) : null
  const origin: SettingOrigin | undefined = resolution?.origin
  const scopeValue = item && snapshot && !item.path.startsWith('$') ? valueAt(snapshot.levels[scope].data, item.path) : undefined
  const defaultValue = item && !item.path.startsWith('$') ? valueAt(DEFAULT_SETTINGS, item.path) : undefined
  const invalidScope = snapshot?.levels[scope].error
  const userOnly = USER_ONLY_FIELDS.has(item?.path ?? '') && scope !== 'user'

  const bodyHeight = Math.max(1, height - 5 - Number(!!invalidScope) - Number(!!editing))
  const stackedHeight = layout === 'medium' ? Math.max(6, height - 11) : getSettingsNavigationHeight(height)
  const navigationHeight = layout === 'narrow' || sideDetail ? bodyHeight :
    Math.min(bodyHeight, stackedHeight, Math.max(filtered.length + 2, (category?.items.length ?? 0) + 5))
  // A list that fits without the down arrow should use that last row.
  const capacity = (count: number, rows: number) => Math.max(1, count <= rows ? rows : rows - 1)
  const categoryWindow = getSettingsWindow(filtered, categoryIndex, capacity(filtered.length, navigationHeight - 1))
  const items = category?.items ?? []
  const itemWindow = getSettingsWindow(items, itemIndex, capacity(items.length, navigationHeight - 4))
  const showSummaries = sideDetail && itemsColumn >= 68 && navigationHeight >= 4 + items.length * 3
  const divider = <Text color={colors.textInactive}>{'│\n'.repeat(navigationHeight - 1)}│</Text>

  const Header = () => (
    <Box flexDirection="column" flexShrink={0}>
      <Box justifyContent="space-between">
        <Text bold color={colors.primary}>DeepSeek Code · Settings</Text>
        <Text dimColor>{busy ? 'Loading…' : `Scope: ${scope[0]!.toUpperCase()}${scope.slice(1)}`}</Text>
      </Box>
      <Box justifyContent="space-between">
        <Text dimColor>{layout === 'narrow' ? `Settings / ${category?.short ?? 'Search'}${narrowPage === 'detail' && item ? ` / ${item.label}` : ''}` : 'User < Project < Local · per-field save'}</Text>
        <Text wrap="truncate-end" color={searching || search ? colors.primary : colors.textDim}>/{searching ? search + '█' : search || ' search'}</Text>
      </Box>
      {invalidScope ? <Text color={colors.error}>Invalid JSON · saves blocked: {invalidScope}</Text> : null}
      {width < 40 || height < 12 ? <Text color={colors.warning}>Terminal too small · use at least 40×12 for safe editing</Text> : null}
    </Box>
  )

  const Categories = () => (
    <Box flexDirection="column" width={layout === 'narrow' ? '100%' : categoryColumn} paddingRight={1}>
      <Text dimColor>{categoryWindow.before ? '  ↑ more' : ' '}</Text>
      {categoryWindow.values.map((entry, offset) => {
        const index = categoryWindow.start + offset
        const selected = index === categoryIndex && (layout === 'narrow' ? narrowPage === 'categories' : focus === 'categories')
        const label = layout === 'medium' ? entry.short.padEnd(13) : entry.label
        return <Text key={entry.id} bold={selected} color={index === categoryIndex ? colors.primary : colors.text} wrap={layout === 'medium' ? 'truncate-end' : 'wrap'}>{selected ? '› ' : '  '}{label}</Text>
      })}
      {categoryWindow.after && <Text dimColor>  ↓ more</Text>}
    </Box>
  )

  const Items = () => category ? (
    <Box flexDirection="column" width={layout === 'narrow' ? '100%' : itemsColumn} paddingX={layout === 'wide' ? 1 : 0}>
      <Text bold flexShrink={0}>{category.label}</Text>
      <Box height={2} flexShrink={0}><Text dimColor wrap="wrap">{category.description}</Text></Box>
      <Box flexDirection="column" flexShrink={0}>
        <Text dimColor flexShrink={0}>{itemWindow.before ? `  ↑ ${itemWindow.start} above` : ' '}</Text>
        {itemWindow.values.map((entry, offset) => {
          const index = itemWindow.start + offset
          const selected = index === itemIndex && (layout === 'narrow' ? narrowPage === 'items' : focus === 'items')
          const rawValue = snapshot ? valueAt(snapshot.effective, entry.path) : undefined
          const value = entry.kind === 'action' ? 'open'
            : entry.path === 'budget' && isBudgetLevel(rawValue) ? budgetProfile(rawValue).label
            : entry.path === 'interface.subagentStatusLine' && scope !== 'user' ? 'ignored'
            : displayValue(snapshot ? valueAt(snapshot.effective, entry.path) : undefined)
          return (
            <Box key={entry.path} flexDirection="column" flexShrink={0} marginBottom={showSummaries ? 1 : 0}>
              <Box width={layout === 'wide' ? Math.min(itemsColumn - 2, itemsColumnWidth(width)) : '100%'} justifyContent="space-between" flexShrink={0}>
                <Text bold={selected} color={selected ? colors.primary : colors.text} wrap="truncate-end" flexShrink={1}>{selected ? '› ' : '  '}{entry.label}</Text>
                {/* A long label and its value can meet exactly at the row edge
                    and read as one word ("Legacy default modeldeepseek-flash").
                    The gutter lives in the string rather than in a margin
                    because the layout engine drops margins and padding once a
                    row is tight, which is the case that needs it most; two
                    leading characters survive, since truncation eats the end.
                    Measured in tests/ink/settings-row-gutter.test.tsx. */}
                <Box maxWidth="50%" flexShrink={0}><Text color={selected ? colors.primary : colors.textDim} wrap="truncate-end">{`  ${value}`}</Text></Box>
              </Box>
              {showSummaries && <Text color={colors.textDim} wrap="truncate-end">{`  ${entry.description.split(/(?<=\.) /, 1)[0]}`}</Text>}
            </Box>
          )
        })}
        {itemWindow.after && <Text dimColor flexShrink={0}>{`  ↓ ${category.items.length - itemWindow.start - itemWindow.values.length} below`}</Text>}
      </Box>
    </Box>
  ) : <Text dimColor>No matches. Esc clears the search.</Text>

  const Detail = () => item ? (
    <Box flexDirection="column" flexGrow={1} width="100%">
      <Text bold color={colors.primary}>{item.label}</Text>
      <Box marginTop={layout === 'medium' ? 0 : 1}><Text wrap={layout === 'medium' ? 'truncate-end' : 'wrap'}>{item.description}</Text></Box>
      <Box marginTop={layout === 'medium' ? 0 : 1} flexDirection="column">
        {userOnly ? <Text color={colors.warning}>Ignored outside User scope · only a User value can be active</Text> : resolution ? <Text dimColor>{layout === 'narrow'
          ? `Effective: ${displayValue(effectiveValue)} · ${scope}${scopeValue === undefined ? ' inherited' : ' override'}`
          : `Effective: ${displayValue(effectiveValue)} · Origin: ${origin} · editing: ${scope}${scopeValue === undefined ? ' (inherited)' : ' (override)'}`}</Text> : <Text dimColor>{`Effective: ${displayValue(effectiveValue)}`}</Text>}
        {layout !== 'medium' && defaultValue !== undefined ? <Text dimColor>Default: {displayValue(defaultValue)}</Text> : null}
        {layout !== 'medium' && resolution && resolution.overrides.length > 1 ? <Text dimColor>Chain: {resolution.overrides.map(entry => entry.level).join(' → ')}</Text> : null}
        {userOnly ? null : item.restart ? <Text color={colors.warning}>△ Applies next session</Text> : item.kind !== 'action' ? <Text color={colors.success}>✓ Applies immediately</Text> : null}
      </Box>
      {item.path === 'budget' ? (() => {
        const profile = budgetProfile(isBudgetLevel(effectiveValue) ? effectiveValue : undefined)
        return (
          <Box marginTop={layout === 'medium' ? 0 : 1} flexDirection="column">
            <Text color={colors.primary}>{profile.label} — {profile.tagline}</Text>
            {profile.effects.length === 0
              ? <Text dimColor>Nothing is held back at this level.</Text>
              : profile.effects.map(effect => <Text key={effect} dimColor wrap="wrap">{`  · ${effect}`}</Text>)}
          </Box>
        )
      })() : null}
      {layout !== 'medium' && item.path === 'agents.basePrompt' ? (
        <Box marginTop={1} flexDirection="column">
          <Text dimColor>Protected executor protocol</Text>
          <Text color={colors.textDim}>JSON result fields: summary, confidence, filesRead, filesChanged, issuesFound, suggestions, metadata.</Text>
        </Box>
      ) : null}
      <Box marginTop={layout === 'medium' ? 0 : 1}><Text dimColor>{item.kind === 'boolean' ? 'Enter toggles' : MODEL_SETTING_PATHS.has(item.path) ? (apiModels.length ? `Enter cycles: ${item.path === 'model.default' ? '' : 'inherit · '}${apiModels.join(' · ')}` : 'Enter loads and cycles provider models') : item.path === 'agents.basePrompt' ? 'Enter opens Markdown editor · r restores inherited value' : item.path === 'budget' ? `Enter cycles: ${BUDGET_LEVELS.map(level => budgetProfile(level).label).join(' · ')}`
        : item.kind === 'enum' ? `Enter cycles: ${item.options?.join(' · ')}` : item.kind === 'action' ? 'Enter runs action' : 'Enter edits · r restores inherited value'}</Text></Box>
    </Box>
  ) : <Text dimColor>No matches. Esc clears the search.</Text>

  const Footer = () => (
    <Box flexDirection="column" flexShrink={0}>
      {editing ? (
        <Box flexDirection="column">
          <Text color={colors.primary}>{`Edit ${editing.label}`}</Text>
          <Text>{editorValue}<Text color={colors.primary}>█</Text></Text>
          <Text dimColor>Enter save · Esc cancel</Text>
        </Box>
      ) : (
        <>
          <Text color={status.startsWith('Error') || status.includes('failed') ? colors.error : colors.textDim} wrap="truncate-end">{previewLine(status)}</Text>
          <Text dimColor wrap="truncate-end">{searching ? 'Enter matches · Esc clear search' : confirmAction ? 'y confirm · n or Esc cancel' : width < 56 ? '↑↓ move · Enter edit · Esc back'
            : width < 86 ? '↑↓ move · Enter edit · / search · Tab scope · Esc back'
            : '↑↓ navigate · Enter select/edit · / search · Tab scope · r inherit · Esc back/close'}</Text>
        </>
      )}
    </Box>
  )

  if (library === 'agents') {
    return <AgentLibrary cwd={cwd} scope={scope} theme={props.currentTheme} onBack={() => { setLibrary(null); void reload('Agent registry reloaded') }} onChanged={() => undefined} />
  }
  if (library === 'hooks') {
    return <HookLibrary cwd={cwd} scope={scope} theme={props.currentTheme} onBack={() => { setLibrary(null); void reload('Hooks reloaded') }} />
  }
  if (library === 'profiles') {
    return <ProviderProfiles
      theme={props.currentTheme}
      activeProfileId={snapshot?.effective.provider?.activeProfileId}
      onBack={() => { setLibrary(null); void reload('Provider profiles reloaded') }}
      onActivate={async profile => {
        if (!props.onActivateProviderProfile) throw new Error('Provider switching is unavailable')
        return props.onActivateProviderProfile(profile)
      }}
      onTest={async profile => {
        if (!props.onTestProviderProfile) throw new Error('Provider connection test is unavailable')
        return props.onTestProviderProfile(profile)
      }}
    />
  }

  return (
    <Box flexDirection="column" width={width} height={height} paddingX={1}>
      <Header />
      <Box marginTop={1} flexGrow={1} minHeight={0}>
        {sideDetail ? (
          <>
            <Categories />{divider}<Items />{divider}
            <Box flexGrow={1} flexBasis={0} paddingLeft={2} overflow="hidden"><Detail /></Box>
          </>
        ) : layout !== 'narrow' ? (
          <Box flexDirection="column" width="100%">
            <Box height={navigationHeight} flexShrink={0}><Categories />{divider}<Items /></Box>
            <Box marginTop={1} flexGrow={1} minHeight={0} width="100%" overflow="hidden"><Detail /></Box>
          </Box>
        ) : narrowPage === 'categories' ? <Categories /> : narrowPage === 'items' ? <Items /> : <Detail />}
      </Box>
      <Footer />
    </Box>
  )
}
