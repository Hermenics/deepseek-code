import { realpathSync } from 'node:fs'
import { resolve, relative, isAbsolute } from 'node:path'
import { setClipboard } from '../ink/termio/osc.js'
import { withInkPaused } from '../ink/root.js'
import { Cursor } from './input/cursor/index.js'
import { endsInQuestion, prepareReplySuggestion } from './input/ghost/index.js'
import { ShellPermission, shellChoices, type PermissionView } from './questions/ShellPermission.js'
import { FollowTranscript, TranscriptSearch } from './messages/TranscriptNavigation.js'
import { resolveKeybindings } from './input/keybindings.js'
import { redactSecrets } from '../orchestration/events.js'
import { ConversationSidebar, sidebarWidth } from './agents/ConversationSidebar.js'
import { TerminalSizeContext } from '../ink/components/TerminalSizeContext.js'
import { previewLine } from '../utils/terminalPreview.js'
import { Activity, useContext, useState, useCallback, useEffect, useInsertionEffect, useLayoutEffect, useMemo, useRef } from 'react'
import useInput from '../ink/hooks/use-input.js'
import useStdin from '../ink/hooks/use-stdin.js'
import type { EventEmitter } from '../ink/events/emitter.js'
import { execa } from 'execa'
import type { Key } from '../ink/events/input-event.js'
import { Agent, type ToolPermissionRequest, type ToolPermissionResult } from '../agent/agent.js'
import { approvalOrigin } from '../permissions/matcher.js'
import { browserActionKind } from '../permissions/browser.js'
import { FullModeBar, MessageList, getDiffPayload } from './messages/MessageList.js'
import { DiffDialog, type DiffContent } from './messages/DiffDialog.js'
import { TodoPanel } from './messages/TodoPanel.js'
import { codeModeTranscriptDetail, isToolError, previewPendingToolArgs, previewToolCallArgs, summarizeToolResult } from './messages/toolDisplay.js'
import { ToolCallTracker } from './messages/toolCallState.js'
import { closeSteps, interruptSteps, openStep } from './messages/steps.js'
import { ignoreFileStatus, writeIgnoreDefaults, hasEditorAssociation, writeEditorAssociation, shouldOfferEditorAssociation, getEditorSettingsPath, IGNORE_FILE_NAME } from '../tools/shared/deepseekignore.js'
import { useSubagents } from './subagent/index.js'
import { useActiveWorkflowRuns, useWorkflowRuns } from './workflows/WorkflowList.js'
import { WorkflowMonitor } from './workflows/WorkflowMonitor.js'
import { ActivityFooter, buildActivityItems } from './activity/index.js'
import { AgentsOverview } from './agents/AgentsOverview.js'
import { liveStatus } from './agents/overview.js'
import { InputBox, LoadingSpinner, type ComposerMemory } from './input/InputBox.js'
import { dequeueWithPriority, dropGoalContinuations, enqueue, getImmediateBtwQuestion, getObjectiveRevision, getSteerInstruction, isObjectiveRevisionDurable, runWithObjectiveRevisionGuard, serializeAsync } from './queueLogic.js'
import { BtwSideQuestion, type BtwState } from './btw/BtwSideQuestion.js'
import { browserIndicator, StatusBar, type BrowserIndicator } from './layout/StatusBar.js'
import { EmptySessionScreen } from './layout/EmptySessionScreen.js'
import { ModelSelector } from './setup/ModelSelector.js'
import { EffortSelector } from './setup/EffortSelector.js'
import { CommandHelp } from './setup/CommandHelp.js'
import { PermissionMenu } from './setup/PermissionMenu.js'
import ConfigMenu from './setup/ConfigMenu.js'
import type { ProviderProfile } from '../utils/providerProfiles.js'
import MobileQRCode from './MobileQRCode.js'
import { resolveCommand, HELP_TEXT, REVIEW_PROMPT } from '../commands.js'
import { FEATURES, isEnabled, loadFeatures, saveFeatures, type FeatureName } from '../features.js'
import { browserService } from '../browser/service.js'
import { formatBrowserStatus } from '../commands/browser/index.js'
import { approveAgent, loadAgentConfig, listAgents, type LoadedAgent } from '../agent/config.js'
import { appendInputHistory, describeWritingStyle, loadWritingStyle } from '../agent/inputHistory.js'
import type { ThemeName, ProviderConfig } from '../types/provider.js'
import type { DeepSeekSettings, InterfaceSettings, SubagentStatusLineSettings } from '../settings/types.js'
import { formatChatError } from '../utils/chatError.js'
import { defaultShell, isWindows, scrubbedEnv, shellCommandArgs } from '../utils/platform.js'
import { createSessionBranch, deleteSession, listSessions, loadSession, saveSession, saveSessionCheckpoint, updateSessionTitle, type SessionData } from '../agent/session.js'
import { getGoal, getElapsedSeconds, resumeGoal, updateGoal, reviseGoal, rollbackFailedGoalRevision, buildContinuationPrompt, buildObjectiveRevisionPrompt, GOAL_MAX_CONTINUATIONS } from '../agent/goal.js'
import { DEFAULT_MODE, nextMode, isBuildMode, isAutoMode, type InteractionMode } from './interactionMode.js'
import Box from '../ink/components/Box.js'
import { ActionBox } from './design-system/ActionBox.js'
import Text from '../ink/components/Text.js'
import ScrollBox, { type ScrollBoxHandle } from '../ink/components/ScrollBox.js'
import { useSelection } from '../ink/hooks/use-selection.js'
import { Scrollbar } from './layout/Scrollbar.js'
import { getThemeColors, STATUS_ICONS } from './theme.js'
import { ThemeProvider, useThemeColors } from './design-system/index.js'
import { PlanApprovalPrompt, type PlanApprovalResult } from './plan/PlanApprovalPrompt.js'
import { newPlanPath, buildPlanModeInjection } from '../agent/planMode.js'
import { readSavedWorkflow, refreshWorkflowCommands } from '../workflows/commands.js'
import { refreshCustomCommands } from '../commands/custom.js'
import { AskUserQuestionsPrompt } from './questions/AskUserQuestions.js'
import type { AskUserAnswers, AskUserQuestion } from '../tools/AskUserQuestions/types.js'
import { bindMcpElicitationInput, bindMcpElicitationPrompt, McpElicitationPrompt, type McpElicitationInputHandler, type McpElicitationPromptState } from './questions/McpElicitationPrompt.js'
import { executeBatchCommand } from '../commands/batch/index.js'
import { BACKGROUND_WORKFLOW_SCRIPT } from '../commands/background/index.js'
import type { SubagentState } from './subagent/types.js'
import type { WorkflowRun } from '../workflows/types.js'
import type { WorkflowManager } from '../workflows/manager.js'
import type { PromptImage, PromptInput } from '../types/input.js'
import { AggregateBudgetWarningTracker } from '../orchestration/aggregateBudget.js'
import { TERMINAL_TASK_STATES } from '../orchestration/lifecycle.js'

export type AgentPhase = 'idle' | 'refining' | 'executing'

interface PendingObjectivePrompt {
  input: PromptInput
  revision: number
  objectiveEpoch: number
  label: string
  prompt: string
  mode: InteractionMode
  ready: Promise<boolean>
  resolveReady(value: boolean): void
  dispatching: boolean
  cancelled: boolean
}

interface PendingSteeringPrompt {
  input: PromptInput
  prompt: string
  objectiveEpoch: number
  mode: InteractionMode
  dispatching: boolean
  cancelled: boolean
}

function persistedGoalSnapshot() {
  const goal = getGoal()
  if (!goal || goal.status !== 'active') return goal ?? undefined
  const now = new Date().toISOString()
  return { ...goal, timeUsedSeconds: getElapsedSeconds(goal), startedAt: now, updatedAt: now }
}

/** Pin the header only when the transcript and TODO area retain more than 21 rows; otherwise it scrolls with the transcript. */
const ACTIVE_SUBAGENT_STATES = new Set<SubagentState['status']>(['queued', 'running', 'blocked'])
const ACTIVE_WORKFLOW_STATES = new Set<WorkflowRun['status']>(['queued', 'running', 'paused'])

function hasOpenTasksInBudgetGroup(agent: Agent, groupId: string): boolean {
  return agent.orchestrator.registry.listTasks().some(task =>
    task.budgetGroupId === groupId && !TERMINAL_TASK_STATES.has(task.state))
}

export type ActivityFocusSelection =
  | { kind: 'main' }
  | { kind: 'subagent'; id: string }

/** Resolves the footer selection into the transcript target; main is always a clear focus. */
export function resolveActivityFocus(
  selection: ActivityFocusSelection,
  agents: readonly Pick<SubagentState, 'id' | 'agentName'>[],
): { id: string; agentName: string | null } | null {
  if (selection.kind === 'main') return null
  const agent = agents.find(candidate => candidate.id === selection.id)
  return { id: selection.id, agentName: agent?.agentName ?? null }
}

/** Only a live agent executor can consume a focused chat message. */
export function canMessageSubagent(agent: Pick<SubagentState, 'status' | 'type'> | null | undefined): boolean {
  return Boolean(agent && (agent.type == null || agent.type === 'agent') && ACTIVE_SUBAGENT_STATES.has(agent.status))
}

/** Counts only activities that can still be managed from the footer. */
export function countActiveActivities(
  agents: readonly Pick<SubagentState, 'workflowRunId' | 'status'>[],
  workflows: readonly Pick<WorkflowRun, 'status'>[],
): number {
  return agents.filter(agent => !agent.workflowRunId && ACTIVE_SUBAGENT_STATES.has(agent.status)).length +
    workflows.filter(run => ACTIVE_WORKFLOW_STATES.has(run.status)).length
}

/** Navigation remains available for recently retained terminal activity rows. */
export function hasActivityToOpen(
  agents: readonly SubagentState[],
  workflows: readonly WorkflowRun[],
  now = Date.now(),
): boolean {
  return buildActivityItems([...agents], [...workflows], now).length > 0
}

/** A workflow action is safe only when this session owns the run's lease. */
export function canControlWorkflowRun(
  run: Pick<WorkflowRun, 'sessionId'>,
  currentSessionId?: string,
): boolean {
  return Boolean(currentSessionId && run.sessionId === currentSessionId)
}

export type WorkflowFooterAction = 'pause' | 'resume' | 'stop'

/** Keeps footer workflow controls mapped to their matching manager operation. */
export async function runWorkflowFooterAction(
  workflows: Pick<WorkflowManager, 'cancel' | 'pause' | 'resume'>,
  runId: string,
  action: WorkflowFooterAction,
): Promise<string> {
  if (action === 'stop') return await workflows.cancel(runId) ? `Workflow ${runId.slice(0, 8)} stopping.` : 'Workflow is not active.'
  if (action === 'resume') return await workflows.resume(runId) ? `Workflow ${runId.slice(0, 8)} resumed.` : 'Workflow is not paused.'
  return await workflows.pause(runId) ? `Workflow ${runId.slice(0, 8)} paused.` : 'Workflow is not running.'
}

/** Runtime alias retained at the UI boundary for the settings contract. */
export type SubagentStatusLineConfig = SubagentStatusLineSettings

export interface SubagentStatusLineTask {
  id: string
  parentTaskId?: string | null
  name?: string | null
  type?: string
  status?: string
  description?: string
  label?: string
  startTime?: number | string
  model?: string | null
  effort?: string | null
  contextWindowSize?: number
  tokenCount?: number
  tokenSamples?: number[]
  cwd?: string
}

export interface SubagentStatusLineInput {
  columns: number
  tasks: SubagentStatusLineTask[]
  [key: string]: unknown
}

/** Converts the current UI activity snapshot into Claude-compatible task context. */
export function buildSubagentStatusLineInput(
  agents: readonly SubagentState[],
  workflows: readonly WorkflowRun[],
  columns: number,
  cwd: string,
  now = Date.now(),
): SubagentStatusLineInput {
  const agentTasks: SubagentStatusLineTask[] = agents.map(agent => ({
    id: agent.id,
    parentTaskId: agent.parentTaskId,
    name: agent.agentName,
    type: agent.workflowRunId ? 'workflow-agent' : agent.type ?? 'agent',
    status: agent.status,
    description: agent.task,
    label: agent.agentName ?? 'Subagent',
    startTime: agent.startedAt,
    model: agent.model,
    tokenCount: agent.tokens ?? undefined,
    cwd: agent.workspace ?? cwd,
  }))
  const workflowTasks: SubagentStatusLineTask[] = workflows.map(run => ({
    id: run.runId,
    name: run.meta.name,
    type: 'workflow',
    status: run.status,
    description: run.meta.description ?? run.phase ?? 'Dynamic Workflow',
    label: run.meta.name,
    startTime: Date.parse(run.startedAt ?? run.createdAt) || now,
    tokenCount: run.usage.tokens,
    cwd: run.projectRoot || cwd,
  }))
  return { columns, tasks: [...agentTasks, ...workflowTasks] }
}

/** Accepts the Claude-compatible command shape without allowing arbitrary values through. */
export function validateSubagentStatusLineConfig(value: unknown): SubagentStatusLineConfig | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const candidate = value as Record<string, unknown>
  if (candidate.type !== 'command' || typeof candidate.command !== 'string' || !candidate.command.trim()) return undefined
  return { type: 'command', command: candidate.command.trim() }
}

/**
 * Extracts a status-line command only from an explicitly supplied user-scope
 * settings object. Project/local callers must not pass their effective merge
 * here; those scopes are removed by the settings repository before runtime.
 */
export function getTrustedUserStatusLineConfig(userSettings: unknown): SubagentStatusLineConfig | undefined {
  if (!userSettings || typeof userSettings !== 'object' || Array.isArray(userSettings)) return undefined
  const candidate = userSettings as Record<string, unknown>
  const interfaceSettings = candidate.interface
  if (!interfaceSettings || typeof interfaceSettings !== 'object' || Array.isArray(interfaceSettings)) return undefined
  return validateSubagentStatusLineConfig((interfaceSettings as Record<string, unknown>).subagentStatusLine)
}

/**
 * Determines trust after the settings UI applies an effective (scope-sanitized)
 * snapshot. The initial render uses the explicit CLI trust bit; only this
 * effective snapshot may opt a command in during a live session.
 */
export function statusLineTrustFromEffectiveSettings(settings: unknown): boolean {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return false
  const interfaceSettings = (settings as Record<string, unknown>).interface
  if (!interfaceSettings || typeof interfaceSettings !== 'object' || Array.isArray(interfaceSettings)) return false
  return validateSubagentStatusLineConfig((interfaceSettings as Record<string, unknown>).subagentStatusLine) !== undefined
}

/** Parses JSONL decorations and filters rows for tasks that still exist in the current registry. */
export function parseSubagentStatusLineOutput(output: string, taskIds?: ReadonlySet<string>): Map<string, string> {
  const decorations = new Map<string, string>()
  for (const line of output.split(/\r?\n/)) {
    if (!line.trim()) continue
    try {
      const value = JSON.parse(line) as unknown
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue
      const row = value as Record<string, unknown>
      if (typeof row.id !== 'string' || typeof row.content !== 'string') continue
      if (taskIds && !taskIds.has(row.id)) continue
      decorations.set(row.id, row.content)
    } catch {
      // A malformed row must not prevent valid decorations from rendering.
    }
  }
  return decorations
}

export interface RunSubagentStatusLineOptions {
  cwd: string
  trusted: boolean
  timeoutMs?: number
}

/** Keep a status-line extension from retaining unbounded command output. */
export const SUBAGENT_STATUS_LINE_MAX_OUTPUT_BYTES = 64 * 1024

interface LimitedStatusLineOutput {
  text: string
  truncated: boolean
}

/** Reads a child stream while retaining only the bounded prefix needed for JSONL parsing. */
async function readLimitedStatusLineOutput(
  stream: ReadableStream<Uint8Array>,
  maxBytes = SUBAGENT_STATUS_LINE_MAX_OUTPUT_BYTES,
  signal?: AbortSignal,
): Promise<LimitedStatusLineOutput> {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let text = ''
  let retainedBytes = 0
  let truncated = false
  const abort = () => { void reader.cancel().catch(() => undefined) }
  signal?.addEventListener('abort', abort, { once: true })
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      if (!value) continue
      const remaining = Math.max(0, maxBytes - retainedBytes)
      const takeBytes = Math.min(value.byteLength, remaining)
      if (takeBytes > 0) {
        text += decoder.decode(value.subarray(0, takeBytes), { stream: true })
        retainedBytes += takeBytes
      }
      if (takeBytes < value.byteLength) truncated = true
    }
    text += decoder.decode()
    return { text, truncated }
  } finally {
    signal?.removeEventListener('abort', abort)
    reader.releaseLock()
  }
}

/** Terminates a status-line command, signalling its whole process group first (non-Windows) so shell children do not outlive the timeout. */
function killStatusLineProcess(child: { pid: number; kill(signal?: number | NodeJS.Signals): void }, processGroup: boolean): void {
  if (processGroup && !isWindows) {
    try { process.kill(-child.pid, 'SIGKILL') } catch { /* the shell may have exited already */ }
  }
  child.kill('SIGKILL')
}

/**
 * Runs a configured status-line command with the same scrubbed environment used by shell tools.
 * Callers must establish workspace trust; untrusted workspaces never spawn the command.
 */
export async function runSubagentStatusLine(
  configValue: unknown,
  input: SubagentStatusLineInput,
  options: RunSubagentStatusLineOptions,
): Promise<Map<string, string>> {
  const config = validateSubagentStatusLineConfig(configValue)
  if (!config || !options.trusted) return new Map()
  const timeoutMs = Math.max(1, Math.min(options.timeoutMs ?? 5_000, 5_000))
  const processGroup = !isWindows
  let child: ReturnType<typeof Bun.spawn> | undefined
  let timedOut = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeoutController = new AbortController()
  try {
    child = Bun.spawn([defaultShell(), ...shellCommandArgs(config.command)], {
      cwd: options.cwd,
      detached: processGroup,
      env: scrubbedEnv(),
      windowsVerbatimArguments: isWindows,
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'ignore',
    })
    const stdin = child.stdin
    const stdout = child.stdout
    if (!stdin || typeof stdin === 'number' || !stdout || typeof stdout === 'number') return new Map()
    const writeInput = async () => {
      try {
        await stdin.write(`${JSON.stringify(input)}\n`)
        await stdin.end()
      } catch (error) {
        // A configured command may exit without reading stdin; on Windows the
        // closed pipe reports EPIPE instead of accepting the unused input.
        if ((error as NodeJS.ErrnoException).code !== 'EPIPE') throw error
      }
    }
    timer = setTimeout(() => {
      timedOut = true
      timeoutController.abort()
      if (child) killStatusLineProcess(child, processGroup)
    }, timeoutMs)
    const [limited, exitCode] = await Promise.all([
      readLimitedStatusLineOutput(stdout, SUBAGENT_STATUS_LINE_MAX_OUTPUT_BYTES, timeoutController.signal),
      child.exited,
      writeInput(),
    ])
    // A truncated response could contain an apparently valid prefix while
    // silently dropping later JSONL rows. Treat the whole extension output as
    // invalid so a partial decoration never reaches the footer.
    if (timedOut || exitCode !== 0 || limited.truncated) return new Map()
    return parseSubagentStatusLineOutput(limited.text, new Set(input.tasks.map(task => task.id)))
  } catch {
    return new Map()
  } finally {
    if (timer) clearTimeout(timer)
    if (timedOut && child) killStatusLineProcess(child, processGroup)
  }
}

export interface SubagentStatusLineSchedulerOptions {
  config: unknown
  cwd: string | (() => string)
  trusted: boolean
  getInput: () => SubagentStatusLineInput
  onUpdate: (decorations: Map<string, string>) => void
  debounceMs?: number
  refreshMs?: number
  execute?: typeof runSubagentStatusLine
}

export interface SubagentStatusLineScheduler {
  start(): void
  notify(): void
  stop(): void
}

/** Schedules the initial 300 ms status-line call and 5 s refreshes without overlapping commands. */
export function createSubagentStatusLineScheduler(options: SubagentStatusLineSchedulerOptions): SubagentStatusLineScheduler {
  const debounceMs = Math.max(0, options.debounceMs ?? 300)
  const refreshMs = Math.max(debounceMs + 1, options.refreshMs ?? 5_000)
  const execute = options.execute ?? runSubagentStatusLine
  let active = false
  let running = false
  let pending = false
  let debounceTimer: ReturnType<typeof setTimeout> | undefined
  let refreshTimer: ReturnType<typeof setInterval> | undefined

  const run = async () => {
    if (!active) return
    if (running) { pending = true; return }
    running = true
    try {
      const decorations = await execute(options.config, options.getInput(), {
        cwd: typeof options.cwd === 'function' ? options.cwd() : options.cwd,
        trusted: options.trusted,
      })
      if (active) options.onUpdate(decorations)
    } finally {
      running = false
      if (pending) {
        pending = false
        schedule()
      }
    }
  }

  const schedule = () => {
    if (!active) return
    if (debounceTimer) clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => {
      debounceTimer = undefined
      void run()
    }, debounceMs)
  }

  return {
    start() {
      if (active) return
      active = true
      schedule()
      refreshTimer = setInterval(schedule, refreshMs)
    },
    notify: schedule,
    stop() {
      active = false
      pending = false
      if (debounceTimer) clearTimeout(debounceTimer)
      if (refreshTimer) clearInterval(refreshTimer)
      debounceTimer = undefined
      refreshTimer = undefined
    },
  }
}

/** Extracts thinking content and cleans response tags from streamed text */
function processStreamedText(text: string): { thinking: string; content: string } {
  let thinking = ''
  const thinkMatch = text.match(/<thinking>([\s\S]*?)<\/thinking>/)
  if (thinkMatch) thinking = thinkMatch[1]!.trim()
  const content = text
    .replace(/<thinking>[\s\S]*?<\/thinking>/g, '')
    .replace(/<thinking>[\s\S]*$/g, '')
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .replace(/<think>[\s\S]*$/g, '')
    .replace(/<step>[\s\S]*?<\/step>/g, '')
    .replace(/<step>[\s\S]*$/g, '')
    .replace(/<tool_call>[\s\S]*?<\/tool_call>/g, '')
    .replace(/<tool_call>[\s\S]*$/g, '')
    .replace(/<response>([\s\S]*?)<\/response>/g, '$1')
    .trim()
  return { thinking, content }
}

export interface Message {
  role: 'user' | 'assistant' | 'tool' | 'terminal' | 'thinking' | 'step'
  content: string
  /** Past-tense label of a running step; absent once the step is done. */
  doneLabel?: string
  /** The step ended by interruption, denial or error instead of finishing. */
  interrupted?: boolean
  thinkingMs?: number
  workedMs?: number
}

export interface ToolStatus {
  name: string
  args: string
  done: boolean
  result?: string
  error?: boolean
  /** Call identity, so a result settles only the card of its own call. */
  id?: string
}

type ConfirmAnswer = boolean | null | 'chat'
interface ConfirmState {
  useCurrentForChat?: () => void
  message: string
  kind?: 'worktree' | 'ignore'
  cancel?: () => void
  resolve: (yes: boolean) => void
}

export interface ToolPermissionState {
  request: ToolPermissionRequest
  resolve: (result: ToolPermissionResult) => void
}

/** Connects Agent permission requests to the host prompt and denies any outstanding request when that host unmounts. */
export function bindToolPermissionPrompt(
  agent: Pick<Agent, 'setToolPermissionHandler'>,
  publish: (state: ToolPermissionState | null) => void,
): () => void {
  const queue: ToolPermissionState[] = []
  let pending: ToolPermissionState | null = null
  let disposed = false
  const publishNext = () => {
    if (disposed || pending) return
    pending = queue.shift() ?? null
    publish(pending)
  }
  agent.setToolPermissionHandler((request, signal) => new Promise(resolve => {
    if (disposed) { resolve('deny'); return }
    if (signal?.aborted) { resolve('reject'); return }
    let settled = false
    let onAbort: (() => void) | undefined
    const state: ToolPermissionState = {
      request,
      resolve: result => {
        if (settled) return
        settled = true
        if (onAbort) signal?.removeEventListener('abort', onAbort)
        if (pending === state) {
          pending = null
          if (result === 'deny') {
            const waiting = queue.splice(0)
            publish(null)
            resolve(result)
            for (const request of waiting) request.resolve(result)
            return
          }
          if (signal?.aborted) publish(null)
          else publishNext()
        } else {
          const index = queue.indexOf(state)
          if (index >= 0) queue.splice(index, 1)
        }
        resolve(result)
      },
    }
    onAbort = () => state.resolve('reject')
    signal?.addEventListener('abort', onAbort, { once: true })
    if (signal?.aborted) { state.resolve('reject'); return }
    queue.push(state)
    publishNext()
  }))
  return () => {
    agent.setToolPermissionHandler(null)
    disposed = true
    const outstanding = [...(pending ? [pending] : []), ...queue]
    pending = null
    queue.length = 0
    publish(null)
    for (const state of outstanding) state.resolve('deny')
  }
}

/** Temporarily removes listeners from a covered screen so the active prompt owns keyboard input. */
export function suspendInputListeners(eventEmitter: EventEmitter): () => void {
  const listeners = eventEmitter.rawListeners('input')
  eventEmitter.removeAllListeners('input')
  const remaining = [...listeners]
  const removeListener = eventEmitter.removeListener
  const suspendedRemoveListener: EventEmitter['removeListener'] = function (this: EventEmitter, eventName, listener) {
    if (eventName === 'input') {
      const index = remaining.lastIndexOf(listener)
      if (index >= 0) {
        remaining.splice(index, 1)
        return this
      }
    }
    return removeListener.call(this, eventName, listener)
  }
  eventEmitter.removeListener = suspendedRemoveListener
  return () => {
    if (eventEmitter.removeListener === suspendedRemoveListener) eventEmitter.removeListener = removeListener
    for (const listener of remaining) eventEmitter.on('input', listener as never)
  }
}

interface AskUserState {
  questions: AskUserQuestion[]
  resolve: (answers: AskUserAnswers | null) => void
}

interface PlanApprovalState {
  planPath: string
  planContent: string
  summary?: string
  resolve(toolResult: string): void
  reject(reason: string): void
}

/** Loads models for the picker without treating a provider error as an empty catalog. */
export async function loadModelCatalog(
  getModels: () => Promise<string[]>,
  setLoading: (loading: boolean) => void,
): Promise<{ models: string[] } | { error: string }> {
  setLoading(true)
  try {
    return { models: await getModels() }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  } finally {
    setLoading(false)
  }
}

/** Root TUI component for an interactive session: owns the conversation, agent loop, input, interaction mode, permission/plan/question prompts, subagent and workflow activity, and its overlay screens (config, model picker, workflow monitor, diff dialog). */
export function App({ initialAgent, initialMessage, initialDirectory, onProviderChange, theme: initialTheme, providerConfig, onThemeChange, onLogout, onExit, language, enchant, sessionId, sessionWrites, initialSession, headerProvider, headerAgent, initialSettings, alternateScreen = false, workspaceTrusted = false, onSwitchSession, openPods }: {
  initialAgent?: LoadedAgent | null
  initialDirectory?: string
  onProviderChange?: (config: ProviderConfig) => void
  initialMessage?: string | null
  theme: ThemeName
  providerConfig?: ProviderConfig | null
  onThemeChange?: (t: ThemeName) => void
  openPods?: (requestSignal: AbortSignal) => Promise<string>
  onLogout?: () => void
  onExit?: () => void
  language?: string | null
  enchant?: boolean
  sessionId?: string
  sessionWrites?: { current: Promise<void> }
  initialSession?: SessionData | null
  headerProvider?: string
  headerAgent?: string | null
  initialSettings?: DeepSeekSettings
  alternateScreen?: boolean
  /** Remounts the app on another saved session, or on a fresh one with null (command center enter / n). */
  onSwitchSession?: (session: SessionData | null, currentDirectory: string) => void | Promise<void>
  /** Remount key: a new session id means a fresh App. */
  key?: React.Key
  /** Allows executable UI extensions only after the host establishes workspace trust. */
  workspaceTrusted?: boolean
}) {
  const { internal_eventEmitter } = useStdin()
  const mcpElicitationInputRef = useRef<McpElicitationInputHandler | null>(null)
  const [podsRequest] = useState(() => new AbortController())
  useEffect(() => () => podsRequest.abort(), [podsRequest])
  const [searchingTranscript, setSearchingTranscript] = useState(false)
  const terminalSize = useContext(TerminalSizeContext)
  const transcriptRef = useRef<ScrollBoxHandle | null>(null)
  const selection = useSelection()
  useEffect(() => {
    if (!alternateScreen) return selection.setScrollTarget(null)
    const target = {
      getViewportTop: () => transcriptRef.current?.getViewportTop() ?? 0,
      getViewportBottom: () => {
        const transcript = transcriptRef.current
        if (!transcript) return -1
        return transcript.getViewportTop() + Math.max(0, transcript.getViewportHeight() - 1)
      },
      scrollBy: (dy: number) => transcriptRef.current?.scrollBy(dy),
    }
    return selection.setScrollTarget(target)
  }, [alternateScreen, selection])
  const initialSessionRef = useRef(initialSession)
  const handleSubmitRef = useRef<((text: string, images?: PromptImage[]) => Promise<void>) | null>(null)
  const runWithPromptRef = useRef<((label: string, prompt: string, mode: InteractionMode, images?: PromptImage[], objectiveEpoch?: number, isSteeringTurn?: boolean) => Promise<void>) | null>(null)
  // Session storage stays anchored to the project when tools move into a disposable checkout.
  const currentFolderForChat = useRef<string | null>(null)
  const projectRootRef = useRef(initialSession?.cwd ?? initialDirectory ?? process.cwd())
  const switchingRef = useRef(false)
  const [switching, setSwitching] = useState(false)
  const [restoring, setRestoring] = useState(Boolean(initialSession?.id || initialSession?.agentMessages?.length))
  const [restoreFailure, setRestoreFailure] = useState<string>()
  const toolStatusClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const toolCallsRef = useRef(new ToolCallTracker())
  const compactBadgeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const aggregateBudgetWarningTrackerRef = useRef(new AggregateBudgetWarningTracker())
  const finishedAggregateBudgetGroupsRef = useRef(new Set<string>())
  const btwAbortRef = useRef<AbortController | null>(null)
  const activeAgentRunRef = useRef<Promise<void> | null>(null)
  const goalContinuationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const queuedSubmitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const localSessionWrites = useRef<Promise<void>>(Promise.resolve())
  const sessionWriteTailRef = sessionWrites ?? localSessionWrites
  const durableGoalRef = useRef<ReturnType<typeof getGoal>>(initialSession?.goal ?? null)
  const sessionTitleRef = useRef<string | null>(initialSession?.title ?? null)
  const titleRequestedRef = useRef(Boolean(initialSession?.title))
  const queueSessionWrite = <T,>(write: () => Promise<T>): Promise<T> => serializeAsync(sessionWriteTailRef, write)
  const queueSessionCheckpoint = (data: SessionData): Promise<void> => queueSessionWrite(async () => {
    await saveSessionCheckpoint({ parentSessionId: initialSession?.parentSessionId, ...data })
    durableGoalRef.current = data.goal ? structuredClone(data.goal) : null
  })
  const queueSessionSave = (data: SessionData): Promise<void> => queueSessionWrite(async () => {
    const snapshotRevision = data.goal ? data.goal.objectiveRevision ?? 0 : undefined
    const durableRevision = durableGoalRef.current ? durableGoalRef.current.objectiveRevision ?? 0 : undefined
    if (!isObjectiveRevisionDurable(snapshotRevision, durableRevision)) return
    await saveSession({ parentSessionId: initialSession?.parentSessionId, ...data })
    durableGoalRef.current = data.goal ? structuredClone(data.goal) : null
  })
  const [messages, renderMessages] = useState<Message[]>([])
  // A provider can finish and the terminal can close before the next render.
  // Checkpoints must observe all message updates in the same callback.
  const messagesRef = useRef(messages)
  const setMessages = useCallback((update: React.SetStateAction<Message[]>) => {
    const next = typeof update === 'function' ? update(messagesRef.current) : update
    messagesRef.current = next
    renderMessages(next)
  }, [])
  const [changesExpanded, setChangesExpanded] = useState(false)
  const [shortcutRequest, openShortcuts] = useState(0)
  const [commandMenuOpenRequest, openCommands] = useState(0)
  const [commandMenuCloseRequest, closeCommands] = useState(0)
  const [suggestionsOpen, setSuggestionsOpen] = useState(false)
  const [lastSession, setLastSession] = useState<SessionData>()
  useEffect(() => {
    if (!onSwitchSession || initialSession || initialMessage || !alternateScreen) return
    let active = true
    void listSessions(projectRootRef.current).then(sessions => {
      if (active) setLastSession(sessions.find(session => session.id !== sessionId))
    }, () => {})
    return () => { active = false }
  }, [sessionId, alternateScreen, initialSession, initialMessage, Boolean(onSwitchSession)])
  const [inputHasDraft, setInputHasDraft] = useState(false)
  const [streamText, setStreamText] = useState('')
  const [thinkingText, setThinkingText] = useState('')
  const [streamRole, setStreamRole] = useState<'assistant' | 'terminal'>('assistant')
  const [isLoading, setIsLoading] = useState(false)
  const [toolStatus, setToolStatus] = useState<ToolStatus | null>(null)
  const [tokenCount, setTokenCount] = useState(0)
  const [contextPct, setContextPct] = useState(0)
  const [activeAgent, setActiveAgent] = useState<string | null>(null)
  const [activeAgentColor, setActiveAgentColor] = useState<string | undefined>(undefined)
  const [toolCallCount, setToolCallCount] = useState(0)
  const [agentPhase, setAgentPhase] = useState<AgentPhase>('idle')
  const [interactionMode, setInteractionMode] = useState<InteractionMode>(initialSettings?.interaction?.defaultMode ?? DEFAULT_MODE)
  type QueuedInput = PromptInput & { goalEpoch?: number }
  const [queuedMessages, renderQueue] = useState<QueuedInput[]>([])
  const queueRef = useRef<QueuedInput[]>([])
  const composerMemory = useRef<ComposerMemory>({})
  // Acceptance is synchronous, even when several inputs arrive in a single React batch.
  const setQueuedMessages = useCallback((action: QueuedInput[] | ((queue: QueuedInput[]) => QueuedInput[])) => {
    queueRef.current = typeof action === 'function' ? action(queueRef.current) : action
    renderQueue(queueRef.current)
  }, [])
  const takeQueuedMessage = (message: PromptInput) => {
    if (!queueRef.current.includes(message)) return false
    setQueuedMessages(queue => queue.filter(entry => entry !== message))
    return true
  }
  const scheduledQueuedInputRef = useRef<QueuedInput | null>(null)
  const pendingObjectivePromptRef = useRef<PendingObjectivePrompt | null>(null)
  const pendingSteeringPromptRef = useRef<PendingSteeringPrompt | null>(null)
  const drainQueuedMessagesRef = useRef<() => void>(() => {})
  const [btw, setBtw] = useState<BtwState | null>(null)
  const agentRef = useRef<Agent | null>(null)
  const activeAgentRef = useRef(activeAgent)
  const sessionCreatedAtRef = useRef(initialSession?.createdAt ?? new Date().toISOString())
  activeAgentRef.current = activeAgent
  const cancelQueuedSubmit = useCallback((restoreQueuedInput: boolean) => {
    if (queuedSubmitTimerRef.current) {
      clearTimeout(queuedSubmitTimerRef.current)
      queuedSubmitTimerRef.current = null
    }
    const scheduled = scheduledQueuedInputRef.current
    scheduledQueuedInputRef.current = null
    if (restoreQueuedInput && scheduled) setQueuedMessages(queue => [scheduled, ...queue])
  }, [])
  const [agent] = useState(() => new Agent(providerConfig ?? undefined, {
    sessionId,
    projectRoot: projectRootRef.current,
    enableMcpFormElicitation: true,
    checkpointHistory: sessionId ? async agentMessages => {
      const currentAgent = agentRef.current
      if (!currentAgent) throw new Error('Cannot checkpoint a session before its Agent is initialized.')
      await queueSessionCheckpoint({
        id: sessionId,
        title: sessionTitleRef.current ?? undefined,
        createdAt: sessionCreatedAtRef.current,
        updatedAt: new Date().toISOString(),
        cwd: projectRootRef.current,
        model: currentAgent.model,
        provider: currentAgent.provider,
        language: languageRef.current,
        activeAgent: activeAgentRef.current,
        agentMessages,
        uiMessages: messagesRef.current,
        filesModified: currentAgent.getFilesModified(),
        goal: persistedGoalSnapshot(),
      })
    } : undefined,
  }))
  agentRef.current = agent
  const pendingProviderSwitchRef = useRef<{ profile: ProviderProfile; completion: Promise<'queued'>; resolve(value: 'queued'): void; reject(error: unknown): void } | null>(null)
  const workflowRuns = useWorkflowRuns(agent.workflows)
  const activeWorkflowRuns = useActiveWorkflowRuns(agent.workflows)
  const [theme, setTheme] = useState<ThemeName>(initialTheme)
  const colors = getThemeColors(theme)
  useEffect(() => {
    selection.setSelectionBgColor(getThemeColors(theme).selectionBg)
  }, [selection, theme])
  const [panel, setPanel] = useState<'help' | 'config' | 'permissions' | 'rules' | null>(null)
  const [showMobileQR, setShowMobileQR] = useState(false)
  const [currentLanguage, setCurrentLanguage] = useState<string | null>(initialSession?.language ?? language ?? null)
  const languageRef = useRef(currentLanguage)
  languageRef.current = currentLanguage
  const subagentsRef = useRef(useSubagents())
  const [subagentTick, setSubagentTick] = useState(0)
  const [taskDecorations, setTaskDecorations] = useState<Map<string, string>>(() => new Map())
  const activeWorkflowRunsRef = useRef(activeWorkflowRuns)
  const statusLineSchedulerRef = useRef<SubagentStatusLineScheduler | null>(null)
  activeWorkflowRunsRef.current = activeWorkflowRuns
  const [showModelSelector, setShowModelSelector] = useState(false)
  const [modelFocus, setModelFocus] = useState<string>()
  const [availableModels, setAvailableModels] = useState<string[]>([])
  const [modelDescriptions, setModelDescriptions] = useState<Record<string, string>>({})
  const [, setAgentReady] = useState(false)
  const [showEffortSelector, setShowEffortSelector] = useState(false)
  const [confirmState, setConfirmStateState] = useState<ConfirmState | null>(null)
  const confirmQueueRef = useRef<ConfirmState[]>([])
  const confirmStateRef = useRef<ConfirmState | null>(null)
  const setConfirmState = useCallback((next: ConfirmState) => {
    if (confirmStateRef.current) confirmQueueRef.current.push(next)
    else {
      // Two requests can arrive before React renders the first one.
      confirmStateRef.current = next
      setConfirmStateState(next)
    }
  }, [])
  const cancelConfirmations = useCallback(() => {
    const pending = [confirmStateRef.current, ...confirmQueueRef.current.splice(0)]
    confirmStateRef.current = null
    setConfirmStateState(null)
    for (const item of pending) {
      if (item?.cancel) item.cancel()
      else item?.resolve(false)
    }
  }, [])
  const [toolPermissionState, setToolPermissionState] = useState<ToolPermissionState | null>(null)
  const [permissionView, setPermissionView] = useState<PermissionView>('compact')
  const [permissionId, setPermissionId] = useState(0)
  const [askUserState, setAskUserState] = useState<AskUserState | null>(null)
  const [mcpElicitationState, setMcpElicitationState] = useState<McpElicitationPromptState | null>(null)
  const [planApprovalState, setPlanApprovalState] = useState<PlanApprovalState | null>(null)
  /** Mode to return to once a plan is approved, so planning from Auto does not drop the session to Build. */
  const planReturnModeRef = useRef<InteractionMode>('build')
  const [vimEnabled, setVimEnabled] = useState(initialSettings?.interface?.vim ?? false)
  const [interfaceSettings, setInterfaceSettings] = useState<InterfaceSettings>(initialSettings?.interface ?? {})
  const [suggestedReply, setSuggestedReply] = useState<string>()
  const suggestedReplyGenerationRef = useRef(0)
  const [featureFlags, setFeatureFlags] = useState(() => loadFeatures())
  const [compactBadge, setCompactBadge] = useState<{ type: 'micro' | 'full'; triggeredAt: number } | null>(null)
  const [diffDialog, setDiffDialog] = useState<(DiffContent & { expanded?: boolean }) | null>(null)
  const [activityOpen, setActivityOpen] = useState(false)
  const [browserStatus, setBrowserStatus] = useState<BrowserIndicator | null>(null)
  const [agentsOpen, setAgentsOpen] = useState(false)
  const [chatsFocused, setChatsFocused] = useState(false)
  const termRows = terminalSize?.rows ?? process.stdout.rows ?? 24
  const windowColumns = terminalSize?.columns ?? process.stdout.columns ?? 80
  // Keep at least 60 columns for the conversation and 46 for the review.
  const canSplit = alternateScreen && windowColumns >= 106 && termRows >= 16
  const rail = alternateScreen && onSwitchSession ? sidebarWidth(windowColumns, termRows) : 0
  const chatRail = diffDialog && windowColumns - rail < 106 ? 0 : rail
  const diffWidth = canSplit && diffDialog && !diffDialog.expanded
    ? Math.min(84, Math.round((windowColumns - chatRail) * 0.43)) : 0
  const termColumns = windowColumns - chatRail - diffWidth
  const chatSize = useMemo(() => chatRail || diffWidth ? { columns: termColumns, rows: termRows } : terminalSize,
    [chatRail, diffWidth, termColumns, termRows, terminalSize])
  const [workflowMonitor, setWorkflowMonitor] = useState<{ runId?: string } | null>(null)
  const [focusedSubagent, setFocusedSubagent] = useState<{ id: string; agentName: string | null } | null>(null)
  const [fullMode, setFullMode] = useState(false)
  const thinkingStartedAtRef = useRef<number | null>(null)
  const turnStartedAtRef = useRef<number | null>(null)
  const askUserResolverRef = useRef<((answers: AskUserAnswers | null) => void) | null>(null)

  const activateProviderProfile = useCallback(async (profile: ProviderProfile): Promise<'active' | 'queued'> => {
    await agent.readyPromise
    if (!isLoading) {
      const config = { ...profile, profileId: profile.id }
      agent.setProviderConfig(config)
      onProviderChange?.(config)
      setContextPct(Math.round((agent.contextUsage / Math.max(1, agent.contextLimit)) * 100))
      return 'active'
    }
    if (pendingProviderSwitchRef.current) throw new Error('A provider switch is already waiting for this turn to finish')
    let resolve!: (value: 'queued') => void
    let reject!: (error: unknown) => void
    const completion = new Promise<'queued'>((complete, fail) => {
      resolve = complete
      reject = fail
    })
    pendingProviderSwitchRef.current = { profile, completion, resolve, reject }
    return completion
  }, [agent, isLoading, onProviderChange])

  useEffect(() => {
    const pending = pendingProviderSwitchRef.current
    if (!pending || isLoading) return
    pendingProviderSwitchRef.current = null
    try {
      const config = { ...pending.profile, profileId: pending.profile.id }
      agent.setProviderConfig(config)
      onProviderChange?.(config)
      setContextPct(Math.round((agent.contextUsage / Math.max(1, agent.contextLimit)) * 100))
      pending.resolve('queued')
    } catch (error) { pending.reject(error) }
  }, [agent, isLoading, onProviderChange])

  useEffect(() => () => {
    const pending = pendingProviderSwitchRef.current
    pendingProviderSwitchRef.current = null
    pending?.reject(new Error('Application closed before the provider switch completed'))
  }, [])

  const statusLineConfig = interfaceSettings.subagentStatusLine
  // The CLI's explicit bit is the only trust source for the initial render.
  // ConfigMenu may replace it with a scope-sanitized effective snapshot below.
  const [statusLineTrusted, setStatusLineTrusted] = useState(workspaceTrusted)
  const canControlWorkflow = useCallback(
    (run: WorkflowRun) => canControlWorkflowRun(run, sessionId),
    [sessionId],
  )

  useEffect(() => {
    const config = validateSubagentStatusLineConfig(statusLineConfig)
    if (!config || !statusLineTrusted) {
      setTaskDecorations(new Map())
      return
    }
    const scheduler = createSubagentStatusLineScheduler({
      config,
      cwd: () => agent.getWorkingDirectory(),
      trusted: statusLineTrusted,
      getInput: () => buildSubagentStatusLineInput(
        subagentsRef.current.agents,
        activeWorkflowRunsRef.current,
        process.stdout.columns ?? 80,
        agent.getWorkingDirectory(),
      ),
      onUpdate: setTaskDecorations,
    })
    statusLineSchedulerRef.current = scheduler
    setTaskDecorations(new Map())
    scheduler.start()
    return () => {
      scheduler.stop()
      if (statusLineSchedulerRef.current === scheduler) statusLineSchedulerRef.current = null
    }
  }, [agent, statusLineConfig, statusLineTrusted])

  useEffect(() => {
    // State callbacks mutate the shared activity snapshot in place; the tick is
    // the explicit invalidation signal for status-line refreshes.
    // The scheduler applies its own 300 ms debounce.
    statusLineSchedulerRef.current?.notify()
  }, [subagentTick])

  useEffect(() => {
    statusLineSchedulerRef.current?.notify()
  }, [activeWorkflowRuns])

  const showCompactBadge = useCallback((type: 'micro' | 'full') => {
    if (compactBadgeTimerRef.current) clearTimeout(compactBadgeTimerRef.current)
    setCompactBadge({ type, triggeredAt: Date.now() })
    const timer = setTimeout(() => {
      if (compactBadgeTimerRef.current !== timer) return
      compactBadgeTimerRef.current = null
      setCompactBadge(null)
    }, 4000)
    compactBadgeTimerRef.current = timer
  }, [])

  const openLatestDiff = () => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const message = messages[i]!
      if (message.role !== 'tool') continue
      const diff = getDiffPayload(message.content)
      if (!diff) continue
      setDiffDialog({ path: diff.path, lines: diff.lines })
      return true
    }
    return false
  }

  // Ctrl+O toggles full mode: expanded thinking and untruncated tool output.
  // Pure display toggle — never aborts the agent.
  useInput((input: string, key: Key, event) => {
    if (diffDialog || !key.ctrl || input !== 'o') return
    event.stopImmediatePropagation()
    setFullMode((v) => !v)
  })

  // Fullscreen replaces the terminal's own scrollback, so the transcript needs
  // its own scroll keys: wheel notches move 3 lines, PageUp/PageDown move half a
  // viewport. stickyScroll re-pins to the bottom once the user scrolls back down.
  useInput((_input, key, event) => {
    if (diffDialog || toolPermissionState || planApprovalState || searchingTranscript || activityOpen || chatsFocused) return
    const transcript = transcriptRef.current
    if (!transcript) return
    const halfPage = Math.max(1, Math.floor(transcript.getViewportHeight() / 2))
    if (key.wheelUp) transcript.scrollBy(-3)
    else if (key.wheelDown) transcript.scrollBy(3)
    else if (key.pageUp) transcript.scrollBy(-halfPage)
    else if (key.pageDown) transcript.scrollBy(halfPage)
    else return
    event.stopImmediatePropagation()
  }, { isActive: alternateScreen })

  // Esc while focused on a subagent returns to the main conversation. InputBox's
  // own Esc handler does not stopImmediatePropagation, so this fires after it.
  useInput((_input, key, event) => {
    if (diffDialog || !key.escape || toolPermissionState || activityOpen) return
    event.stopImmediatePropagation()
    setFocusedSubagent(null)
    setActivityOpen(false)
  }, { isActive: Boolean(focusedSubagent) })

  useEffect(() => {
    agent.interactionMode = interactionMode
  }, [agent, interactionMode])

  useEffect(() => {
    void agent.readyPromise.then(async () => {
      await refreshWorkflowCommands(agent.getWorkingDirectory())
      await refreshCustomCommands(agent.getWorkingDirectory())
      // Settings (model, provider, mode) land asynchronously; without a state change the status
      // bar keeps showing the constructor defaults until the first keypress re-renders it.
      setAgentReady(true)
      if (agent.initErrors.length) {
        setMessages((m) => [...m, { role: 'assistant', content: `⚠ Initialization warnings:\n${agent.initErrors.map(error => `• ${error}`).join('\n')}` }])
      }
    }).catch((error: Error) => {
      setAgentReady(true)
      setMessages((m) => [...m, { role: 'assistant', content: `⚠ Initialization failed: ${error.message}` }])
    })
  }, [agent])

  useEffect(() => {
    const update = () => setBrowserStatus(browserIndicator(browserService.status(), agent.browserContextKey))
    update()
    return browserService.subscribe(update)
  }, [agent])

  useEffect(() => () => {
    btwAbortRef.current?.abort()
    if (compactBadgeTimerRef.current) clearTimeout(compactBadgeTimerRef.current)
    void agent.shutdown()
  }, [agent])

  useEffect(() => {
    const subs = subagentsRef.current
    const findTask = (id: string) => {
      try { return { task: agent.orchestrator.registry.getStatus(id), workflowRunId: null, workflowPhase: null } }
      catch { return agent.workflows.findTask(id) }
    }
    const syncTask = (id: string) => {
      const located = findTask(id)
      if (!located) return false
      const record = located.task
      subs.onSubagentState({
        id, status: record.state, task: String(record.metadata.task ?? record.type),
        startedAt: record.startedAt ? Date.parse(record.startedAt) : null,
        completedAt: record.completedAt ? Date.parse(record.completedAt) : null,
        role: record.metadata.role as string | undefined,
        agentName: record.metadata.agentName as string | undefined,
        mode: record.mode, model: record.metadata.model as string | undefined,
        workspace: record.workspace?.path, workflowRunId: located.workflowRunId,
        parentTaskId: record.parentTaskId,
        type: record.type,
        workflowPhase: located.workflowPhase,
        prompt: typeof record.metadata.prompt === 'string' ? record.metadata.prompt : undefined,
        error: record.error?.message ?? record.blockReason,
      })
      return true
    }
    agent.setSubAgentCallbacks({
      onStart(id: string, task: string, agentName?: string) {
        const located = findTask(id)
        if (!located) return
        const record = located.task
        subs.onSubagentStart({
          id, task, agentName,
          role: record.metadata.role as string | undefined,
          mode: record.mode,
          model: record.metadata.model as string | undefined,
          workspace: record.workspace?.path,
          workflowRunId: located.workflowRunId,
          parentTaskId: record.parentTaskId,
          type: record.type,
          workflowPhase: located.workflowPhase,
          prompt: typeof record.metadata.prompt === 'string' ? record.metadata.prompt : undefined,
        })
        setSubagentTick((t) => t + 1)
      },
      onToolUse(id: string, tool: string, info?: string) {
        subs.onSubagentToolUse({ id, tool, info })
        setSubagentTick((t) => t + 1)
      },
      onTokens(id: string, tokens: number) {
        if (!findTask(id)) return
        subs.onSubagentState({ id, tokens })
        setSubagentTick((t) => t + 1)
      },
      onMessage(id: string, role: 'user' | 'assistant' | 'thinking', content: string) {
        subs.onSubagentMessage({ id, role, content })
        setSubagentTick((t) => t + 1)
      },
      onDone(id: string, result: string, tokens?: number, costUsd?: number) {
        syncTask(id)
        subs.onSubagentDone({ id, result, tokens, costUsd })
        setSubagentTick((t) => t + 1)
      },
      onError(id: string, error: string) {
        if (!syncTask(id)) subs.onSubagentError({ id, error })
        setSubagentTick((t) => t + 1)
      },
    })
    const unsubscribe = agent.workflows.subscribe(event => {
      if (event.taskId && syncTask(event.taskId)) setSubagentTick(tick => tick + 1)
    })
    return () => { unsubscribe(); agent.setSubAgentCallbacks(null) }
  }, [agent])

  useEffect(() => agent.orchestrator.subscribe(event => {
    if (!event.taskId) return
    // Workflow agents live in their own session registry, so fall back to the workflow-aware
    // lookup: a workflow agent first seen through a state change must still carry the run and
    // phase the monitor groups by.
    const taskId = event.taskId
    const located = (() => {
      try { return { task: agent.orchestrator.registry.getStatus(taskId), workflowRunId: null, workflowPhase: null } }
      catch { return agent.workflows.findTask(taskId) }
    })()
    if (!located) return
    const record = located.task
    const budgetGroupId = record.budgetGroupId
    if (budgetGroupId) {
      aggregateBudgetWarningTrackerRef.current.check(budgetGroupId)
      const taskGroupSettled = event.type === 'attempt_finished'
        || event.type === 'completed'
        || event.type === 'cancelled'
        || event.type === 'timeout'
        || event.type === 'error'
      if (taskGroupSettled && finishedAggregateBudgetGroupsRef.current.has(budgetGroupId) && !hasOpenTasksInBudgetGroup(agent, budgetGroupId)) {
        aggregateBudgetWarningTrackerRef.current.clear(budgetGroupId)
        finishedAggregateBudgetGroupsRef.current.delete(budgetGroupId)
        agent.releaseAggregateBudgetUsageGroup(budgetGroupId)
      }
    }
    if (event.type !== 'state_changed') return
    subagentsRef.current.onSubagentState({
      id: record.taskId,
      status: record.state,
      startedAt: record.startedAt ? Date.parse(record.startedAt) : null,
      completedAt: record.completedAt ? Date.parse(record.completedAt) : null,
      workflowRunId: located.workflowRunId,
      workflowPhase: located.workflowPhase,
      task: String(record.metadata.task ?? record.type),
      prompt: typeof record.metadata.prompt === 'string' ? record.metadata.prompt : undefined,
      role: record.metadata.role as string | undefined,
      agentName: record.metadata.agentName as string | undefined,
      mode: record.mode,
      model: record.metadata.model as string | undefined,
      workspace: record.workspace?.path,
      parentTaskId: record.parentTaskId,
      type: record.type,
      error: record.error?.message ?? record.blockReason,
    })
    setSubagentTick(tick => tick + 1)
  }), [agent])

  useEffect(() => {
    agent.setConfirmHandler((message) => {
      if (isBuildMode(interactionMode) || isAutoMode(interactionMode)) {
        return Promise.resolve(true)
      }
      return new Promise<boolean>((resolve) => {
        setConfirmState({ message, resolve })
      })
    })
    return () => agent.setConfirmHandler(null)
  }, [agent, interactionMode])

  useEffect(() => {
    agent.setMcpApprovalHandler((request) => new Promise<boolean>((resolve) => {
      setConfirmState({
        message: `Allow this workspace to start the MCP servers declared by ${request.canonicalPath}?\nExact config hash: ${request.hash.slice(0, 16)}…`,
        resolve,
      })
    }))
    return () => agent.setMcpApprovalHandler(null)
  }, [agent])

  const trustAgent = useCallback((candidate: LoadedAgent): Promise<boolean> => {
    if (candidate.trusted) return Promise.resolve(true)
    return new Promise<boolean>((resolve) => {
      setConfirmState({
        message: `Trust project agent '${candidate.config.name}' from ${candidate.artifact?.canonicalPath ?? candidate.path ?? 'unknown path'}?\nContent hash: ${candidate.artifact?.hash ? `${candidate.artifact.hash.slice(0, 16)}…` : 'unknown'}`,
        resolve: (yes) => {
          if (!yes) { resolve(false); return }
          void approveAgent(candidate, agent.getWorkingDirectory())
            .then(() => resolve(true))
            .catch(error => {
              setMessages(messages => [...messages, { role: 'assistant', content: `⚠ Agent trust failed: ${(error as Error).message}` }])
              resolve(false)
            })
        },
      })
    })
  }, [agent])

  // The built-in defaults already protect a fresh workspace. Only prompt
  // for writes when the user explicitly requests /ignore.
  const setupIgnoreFile = useCallback(() => {
    const note = (content: string) => setMessages(m => [...m, { role: 'assistant', content }])
    const root = agent.getWorkingDirectory()
    const offerEditorAssociation = () => {
      const path = getEditorSettingsPath()
      if (!path || !shouldOfferEditorAssociation(root) || hasEditorAssociation(root)) return
      setConfirmState({
        message: `Enable syntax highlighting for ${IGNORE_FILE_NAME} in your global editor settings (${path})?`,
        resolve(yes) {
          if (!yes) return
          try {
            writeEditorAssociation(root)
            note(`✓ Updated editor settings for ${IGNORE_FILE_NAME}.`)
          } catch { note('⚠ Could not update editor settings.') }
        },
      })
    }
    try {
      const status = ignoreFileStatus(root)
      if (!status.missingDefaults.length) {
        note(`${IGNORE_FILE_NAME} already includes the default ignore entries.`)
        offerEditorAssociation()
        return
      }
      setConfirmState({
        kind: 'ignore',
        message: status.exists
          ? `Append ${status.missingDefaults.length} missing default rules to ${IGNORE_FILE_NAME}?`
          : `Create ${IGNORE_FILE_NAME} to customize ignored files? The defaults already apply.`,
        resolve(yes) {
          if (!yes) return
          try {
            writeIgnoreDefaults(root)
            note(`✓ ${status.exists ? 'Updated' : 'Created'} ${IGNORE_FILE_NAME} with the default ignore entries.`)
            offerEditorAssociation()
          } catch { note(`⚠ Could not update ${IGNORE_FILE_NAME}. Check file permissions and links.`) }
        },
      })
    } catch { note(`⚠ Could not read ${IGNORE_FILE_NAME}. Check file permissions and links.`) }
  }, [agent, setConfirmState])

  useEffect(() => {
    return bindToolPermissionPrompt(agent, state => {
      setPermissionId(id => id + 1)
      setPermissionView('compact')
      setToolPermissionState(state)
      if (state) {
        setSearchingTranscript(false)
        setActivityOpen(false)
      }
    })
  }, [agent])

  useEffect(() => {
    agent.setAskUserHandler((questions, signal) => new Promise<AskUserAnswers | null>((resolve) => {
      askUserResolverRef.current?.(null)
      let settled = false
      const finish = (answers: AskUserAnswers | null) => {
        if (settled) return
        settled = true
        signal?.removeEventListener('abort', onAbort)
        if (askUserResolverRef.current === finish) askUserResolverRef.current = null
        setAskUserState(null)
        resolve(answers)
      }
      const onAbort = () => finish(null)
      askUserResolverRef.current = finish
      if (signal?.aborted) { finish(null); return }
      signal?.addEventListener('abort', onAbort, { once: true })
      setAskUserState({ questions, resolve: finish })
    }))
    return () => {
      agent.setAskUserHandler(null)
      askUserResolverRef.current?.(null)
      askUserResolverRef.current = null
    }
  }, [agent])

  useEffect(() => bindMcpElicitationPrompt(agent, setMcpElicitationState), [agent])

  useEffect(() => {
    agent.setDiffReviewHandler((summary) => new Promise<boolean>((resolve) => {
      setConfirmState({ message: `Review changes before completing this turn:\n\n${summary}\n\nContinue?`, resolve })
    }))
    return () => agent.setDiffReviewHandler(null)
  }, [agent])

  useEffect(() => {
    agent.setVerificationHandler(async (files, signal) => {
      const { detectVerificationCommand } = await import('../agent/verify.js')
      const { runProjectVerificationReadOnly } = await import('../tools/Shell/Shell.js')
      const command = await detectVerificationCommand(agent.getWorkingDirectory())
      if (!command) return
      const approved = await new Promise<boolean>((resolve) => {
        setConfirmState({ message: `Files changed this turn:\n${files.map(file => `  ${file}`).join('\n')}\n\nRun verification?\n\n${command.display}`, resolve })
      })
      if (!approved || signal?.aborted) return
      const result = await runProjectVerificationReadOnly(command, agent.getWorkingDirectory(), { signal })
      setMessages((m) => [...m, { role: 'assistant', content: `${result.ok ? '✓' : '✗'} ${command.display}\n\n${result.output}` }])
      return result
    })
    return () => agent.setVerificationHandler(null)
  }, [agent])

  useEffect(() => {
    agent.setPlanSubmitHandler(async (planPath: string, summary?: string) => {
      const { readFile } = await import('fs/promises')
      let planContent = ''
      try { planContent = await readFile(planPath, 'utf-8') } catch { planContent = '(plan file could not be read)' }
      return new Promise<string>((resolve, reject) => {
        setPlanApprovalState({ planPath, planContent, summary, resolve, reject })
      })
    })
    return () => agent.setPlanSubmitHandler(null)
  }, [agent])

  useEffect(() => {
    process.stdout.write('\x1b]0;deepseek\x07')
    return () => { process.stdout.write('\x1b]0;\x07') }
  }, [])

  useEffect(() => {
    if (isLoading) {
      process.stdout.write('\x1b]0;deepseek — working...\x07')
    } else {
      process.stdout.write('\x1b]0;deepseek\x07')
    }
  }, [isLoading])

  useEffect(() => {
    const init = async () => {
      // Restore the active checkout before loading any tool history or dispatching a prompt.
      await agent.readyPromise
      const saved = initialSessionRef.current
      if (saved?.id) {
        const { chatWorktree } = await import('../agent/worktree.js')
        const checkout = await chatWorktree(saved.cwd, saved.id)
        if (checkout) {
          projectRootRef.current = checkout.originalCwd
          if (checkout.path !== agent.getWorkingDirectory()) await agent.setWorkingDirectory(checkout.path)
          await refreshWorkflowCommands(checkout.path)
          await refreshCustomCommands(checkout.path)
        }
      }
      if (languageRef.current) {
        agent.setLanguage(languageRef.current)
      }
      if (enchant !== undefined) {
        agent.setPromptRefinerEnabled(enchant)
      }
      const session = initialSessionRef.current
      const { setGoal } = await import('../agent/goal.js')
      setGoal(session?.goal)
      durableGoalRef.current = session?.goal ? structuredClone(session.goal) : null
      const fileCheckpoints = session?.agentMessages?.length
        ? await agent.listFileEffectCheckpoints().catch(() => [])
        : []
      const interruptedToolNames = session?.agentMessages?.length
        ? await agent.loadSessionMessages(session.agentMessages, true, { provider: session.provider, model: session.model }, fileCheckpoints)
        : []
      if (session?.uiMessages?.length) {
        setMessages(session.uiMessages)
      }
      setRestoring(false)
      if (interruptedToolNames.length) {
        setMessages(current => [...current, { role: 'assistant', content: `⚠ Previous execution stopped with unknown results for: ${interruptedToolNames.join(', ')}. These actions may have run; inspect their effects before continuing. They were not replayed.` }])
      }
      if (agent.mcpErrors.length > 0) {
        const errMsg = `⚠ MCP connection errors:\n${agent.mcpErrors.map((e) => `  • ${e}`).join('\n')}`
        setMessages((m) => [...m, { role: 'assistant', content: errMsg }])
      }
      let candidate = initialAgent ?? null
      if (!candidate && initialSettings?.agents?.default) {
        try {
          candidate = await loadAgentConfig(initialSettings.agents.default, agent.getWorkingDirectory(), { includeUntrusted: true })
        } catch (error) {
          setMessages(messages => [...messages, { role: 'assistant', content: `⚠ Default agent unavailable: ${(error as Error).message}` }])
        }
      }
      if (candidate) {
        if (!await trustAgent(candidate)) {
          setMessages(m => [...m, { role: 'assistant', content: initialMessage ? 'Agent declined. The initial request was not sent.' : 'Agent declined.' }])
          return
        }
        const { config, source } = candidate
        await agent.applyAgentConfig(config)
        setActiveAgent(config.name)
        setActiveAgentColor(config.color)
        const sourceMsg = source === 'local' ? 'local (overrides global)' : source
        setMessages((m) => [...m, { role: 'assistant', content: `Agent '${config.name}' loaded from ${sourceMsg}.` }])
      }
      if (initialMessage) {
        await handleSubmitRef.current?.(initialMessage)
      }
    }
    void init().catch(error => {
      setRestoring(false)
      setRestoreFailure(previewLine((error as Error).message))
    })
  }, [])

  const shellProcRef = useRef<ReturnType<typeof execa> | null>(null)

  useEffect(() => {
    return () => {
      if (toolStatusClearTimerRef.current) {
        clearTimeout(toolStatusClearTimerRef.current)
        toolStatusClearTimerRef.current = null
      }
      if (queuedSubmitTimerRef.current) {
        clearTimeout(queuedSubmitTimerRef.current)
        queuedSubmitTimerRef.current = null
      }
      scheduledQueuedInputRef.current = null
      if (goalContinuationTimerRef.current) clearTimeout(goalContinuationTimerRef.current)
    }
  }, [])

  const handleAbort = useCallback(() => {
    const pendingObjective = pendingObjectivePromptRef.current
    if (pendingObjective) {
      pendingObjective.cancelled = true
      pendingObjectivePromptRef.current = null
      pendingObjective.resolveReady(false)
    }
    const pendingSteering = pendingSteeringPromptRef.current
    if (pendingSteering) {
      pendingSteering.cancelled = true
      pendingSteeringPromptRef.current = null
    }
    cancelQueuedSubmit(false)
    agent.abort()
    setMessages(interruptSteps)
    if (goalContinuationTimerRef.current) {
      clearTimeout(goalContinuationTimerRef.current)
      goalContinuationTimerRef.current = null
    }
    if (shellProcRef.current) {
      shellProcRef.current.kill()
      shellProcRef.current = null
    }
    setQueuedMessages([])
  }, [agent, cancelQueuedSubmit])

  const runBtw = useCallback((question: string) => {
    if (!question.trim()) {
      setMessages((m) => [...m, { role: 'assistant', content: 'Usage: /btw <question>' }])
      return
    }
    btwAbortRef.current?.abort()
    const controller = new AbortController()
    btwAbortRef.current = controller
    setBtw({ question })
    void agent.askBtw(question, controller.signal).then(
      (response) => !controller.signal.aborted && setBtw((current) => current?.question === question ? { ...current, response } : current),
      (error: unknown) => !controller.signal.aborted && setBtw((current) => current?.question === question ? { ...current, error: (error as Error).message || 'Failed to get response' } : current),
    ).finally(() => {
      if (btwAbortRef.current === controller) btwAbortRef.current = null
    })
  }, [agent])

  const handleQueue = useCallback((msg: string, images: PromptImage[] = []) => {
    if (getObjectiveRevision(msg) !== null || getSteerInstruction(msg) !== null) {
      void handleSubmitRef.current?.(msg, images)
      return
    }
    const question = getImmediateBtwQuestion(msg)
    if (question !== undefined) {
      runBtw(question)
      return
    }
    const queue = queueRef.current
    const accepted = enqueue(dropGoalContinuations(queue), { text: msg, images })
    if (!accepted) return false
    setQueuedMessages([...accepted, ...queue.filter(entry => entry.goalEpoch !== undefined)])
    return true
  }, [runBtw])

  const drainQueuedMessages = useCallback(() => {
    setQueuedMessages((queue) => {
      if (queuedSubmitTimerRef.current) return queue
      const pending = pendingObjectivePromptRef.current
      const steering = pendingSteeringPromptRef.current
      if (pending?.dispatching || steering?.dispatching) return queue
      const priorityInput = pending?.input ?? steering?.input ?? null
      const { next, remaining } = dequeueWithPriority<QueuedInput>(queue, priorityInput)
      if (!next) return queue
      if (pending) pending.dispatching = true
      else if (steering) steering.dispatching = true
      if (!priorityInput) scheduledQueuedInputRef.current = next
      queuedSubmitTimerRef.current = setTimeout(() => {
        queuedSubmitTimerRef.current = null
        if (scheduledQueuedInputRef.current === next) scheduledQueuedInputRef.current = null
        if (next.goalEpoch !== undefined) {
          const goal = getGoal()
          if (agent.getObjectiveEpoch() !== next.goalEpoch || goal?.status !== 'active'
            || goal.continuations >= (goal.maxContinuations ?? GOAL_MAX_CONTINUATIONS)) {
            drainQueuedMessagesRef.current()
            return
          }
          updateGoal({ continuations: goal.continuations + 1, updatedAt: new Date().toISOString() })
        }
        if (!pending && steering) {
          void (async () => {
            while (activeAgentRunRef.current) {
              const activeRun = activeAgentRunRef.current
              await activeRun.catch(() => undefined)
              if (activeAgentRunRef.current === activeRun) break
            }
            if (steering.cancelled || pendingSteeringPromptRef.current !== steering) {
              drainQueuedMessagesRef.current()
              return
            }
            if (agent.getObjectiveEpoch() !== steering.objectiveEpoch) {
              pendingSteeringPromptRef.current = null
              drainQueuedMessagesRef.current()
              return
            }
            pendingSteeringPromptRef.current = null
            await runWithPromptRef.current?.(
              steering.input.text,
              steering.prompt,
              steering.mode,
              steering.input.images,
              steering.objectiveEpoch,
              true,
            )
          })()
          return
        }
        if (!pending) {
          // Local slash commands finish without Agent.onDone. Keep the rest of the queue moving.
          void handleSubmitRef.current?.(next.text, next.images).then(() => {
            if (!activeAgentRunRef.current && queueRef.current.length) drainQueuedMessagesRef.current()
          })
          return
        }
        void pending.ready.then((durable) => {
          if (pending.cancelled) return
          if (pendingObjectivePromptRef.current !== pending) {
            drainQueuedMessagesRef.current()
            return
          }
          if (!durable || (getGoal()?.objectiveRevision ?? 0) !== pending.revision) {
            pendingObjectivePromptRef.current = null
            drainQueuedMessagesRef.current()
            return
          }
          pendingObjectivePromptRef.current = null
          void runWithPromptRef.current?.(pending.label, pending.prompt, pending.mode, pending.input.images, pending.objectiveEpoch)
        })
      }, 0)
      return remaining
    })
  }, [agent])
  drainQueuedMessagesRef.current = drainQueuedMessages

  const scheduleGoalContinuation = useCallback((prompt: string, epoch: number) => {
    if (goalContinuationTimerRef.current) clearTimeout(goalContinuationTimerRef.current)
    goalContinuationTimerRef.current = setTimeout(() => {
      goalContinuationTimerRef.current = null
      if (agent.getObjectiveEpoch() !== epoch || getGoal()?.status !== 'active') return
      setQueuedMessages(queue => [...dropGoalContinuations(queue), { text: prompt, goalEpoch: epoch }])
      // Dispatch through the same dequeue as user input so the next turn cannot replay it.
      if (!activeAgentRunRef.current) drainQueuedMessagesRef.current()
    }, 200)
  }, [agent])

  const handleModeChange = useCallback(() => {
    setInteractionMode((current) => {
      const next = nextMode(current)
      if (next === 'plan') planReturnModeRef.current = current === 'auto' ? 'auto' : 'build'
      return next
    })
  }, [])

  const handleConfirm = useCallback((answer: ConfirmAnswer) => {
    if (!confirmState || confirmStateRef.current !== confirmState) return
    if (answer === 'chat' && !confirmState.useCurrentForChat) return
    const next = confirmQueueRef.current.shift() ?? null
    confirmStateRef.current = next
    setConfirmStateState(next)
    if (answer === 'chat') confirmState.useCurrentForChat?.()
    else if (answer === null && confirmState.cancel) confirmState.cancel()
    else confirmState.resolve(answer === true)
  }, [confirmState])

  useEffect(() => cancelConfirmations, [cancelConfirmations])

  const handleToolPermission = useCallback((result: ToolPermissionResult) => {
    if (!toolPermissionState) return
    toolPermissionState.resolve(result)
  }, [toolPermissionState])

  const handlePlanDecision = useCallback((result: PlanApprovalResult) => {
    if (!planApprovalState) return
    if (result.approved || ('aborted' in result && result.aborted)) {
      if (result.approved) planApprovalState.resolve(JSON.stringify({ approved: true, message: 'Plan accepted. Implement it now.' }))
      else planApprovalState.reject('aborted')
      agent.interactionMode = planReturnModeRef.current
      agent.planFilePath = null
      setInteractionMode(planReturnModeRef.current)
    } else {
      const feedback = 'feedback' in result ? result.feedback : ''
      planApprovalState.resolve(JSON.stringify({
        approved: false,
        feedback,
        message: `Plan rejected. User feedback: ${feedback}. Revise the plan file and call submit_plan again when done.`,
      }))
    }
    setPlanApprovalState(null)
  }, [planApprovalState, agent])

  const runAgent = useCallback(async (prompt: string, images: PromptImage[] = [], expectedObjectiveEpoch = agent.getObjectiveEpoch(), isSteeringTurn = false) => {
    if (expectedObjectiveEpoch !== agent.getObjectiveEpoch()) return
    if (goalContinuationTimerRef.current && !isSteeringTurn) {
      clearTimeout(goalContinuationTimerRef.current)
      goalContinuationTimerRef.current = null
    }
    if (queueRef.current.some(item => item.goalEpoch !== undefined)) setQueuedMessages(dropGoalContinuations)
    const objectiveRevisionAtTurnStart = getGoal()?.objectiveRevision ?? 0
    const suggestionGeneration = ++suggestedReplyGenerationRef.current
    setSuggestedReply(undefined)
    setToolCallCount(0)
    turnStartedAtRef.current = Date.now()
    subagentsRef.current.clearResolved()
    setSubagentTick((tick) => tick + 1)
    const turnStartTokens = agent.tokenCount
    const goalCreatedAt = getGoal()?.createdAt
    let accounted = false
    let tokenBuffer = ''
    let streamTextAccum = ''
    let thinkingAccum = ''
    let aggregateBudgetGroupId: string | undefined
    thinkingStartedAtRef.current = null

    const showAggregateBudgetWarning = () => {
      if (aggregateBudgetGroupId) aggregateBudgetWarningTrackerRef.current.check(aggregateBudgetGroupId)
    }

    const finishAggregateBudgetGroup = () => {
      if (!aggregateBudgetGroupId) return
      finishedAggregateBudgetGroupsRef.current.add(aggregateBudgetGroupId)
      showAggregateBudgetWarning()
      if (!hasOpenTasksInBudgetGroup(agent, aggregateBudgetGroupId)) {
        aggregateBudgetWarningTrackerRef.current.clear(aggregateBudgetGroupId)
        finishedAggregateBudgetGroupsRef.current.delete(aggregateBudgetGroupId)
        agent.releaseAggregateBudgetUsageGroup(aggregateBudgetGroupId)
      }
    }

    const mergeThinking = (next: string) => {
      const trimmed = next.trim()
      if (!trimmed) return
      if (!thinkingAccum) {
        thinkingAccum = trimmed
        return
      }
      if (trimmed.includes(thinkingAccum)) {
        thinkingAccum = trimmed
        return
      }
      if (!thinkingAccum.includes(trimmed)) {
        thinkingAccum = `${thinkingAccum}\n${trimmed}`
      }
    }

    const flushThinkingMessage = () => {
      const finalThinking = thinkingAccum.trim()
      if (!finalThinking) return
      if (thinkingStartedAtRef.current == null) thinkingStartedAtRef.current = Date.now()
      const thinkingMs = Date.now() - thinkingStartedAtRef.current
      thinkingStartedAtRef.current = null
      setMessages((m) => [...m, { role: 'thinking', content: finalThinking, thinkingMs }])
      thinkingAccum = ''
    }

    // Moves the reply streamed so far into the transcript before a step heading or tool line.
    const flushStreamedReply = () => {
      const pending = (streamTextAccum + tokenBuffer).trim()
      tokenBuffer = ''
      streamTextAccum = ''
      setStreamText('')
      if (pending) {
        const { thinking, content } = processStreamedText(pending)
        if (thinking) mergeThinking(thinking)
        flushThinkingMessage()
        setThinkingText('')
        if (content) setMessages((m) => [...m, { role: 'assistant', content }])
      } else {
        flushThinkingMessage()
        setThinkingText('')
      }
    }

    // Live tool call being streamed by the model. Coalesced into the 50ms flush
    // below instead of re-rendering on every argument delta.
    let pendingTool: { name: string; args: string } | null = null

    // Shows a tool as active, cancelling any pending clear from the previous
    // tool — otherwise that 800ms timer would wipe this one's card.
    const showActiveTool = (status: ToolStatus) => {
      if (toolStatusClearTimerRef.current) {
        clearTimeout(toolStatusClearTimerRef.current)
        toolStatusClearTimerRef.current = null
      }
      setToolStatus(status)
    }

    const flushInterval = setInterval(() => {
      if (tokenBuffer) {
        const buf = tokenBuffer
        tokenBuffer = ''
        streamTextAccum += buf
        // Live-process: separate thinking from visible content
        const { thinking, content } = processStreamedText(streamTextAccum)
        if (thinking) {
          if (thinkingStartedAtRef.current == null) thinkingStartedAtRef.current = Date.now()
          mergeThinking(thinking)
          setThinkingText(thinkingAccum)
        }
        setStreamText(content)
      }
      if (pendingTool) {
        const { name, args } = pendingTool
        pendingTool = null
        const preview = toolCallsRef.current.start(name, previewPendingToolArgs(name, args))
        showActiveTool({ name: preview.name, args: preview.args, done: false, id: preview.key })
      }
    }, 50)

    try {
      const activeRun = agent.run(images.length > 0 ? { text: prompt, images } : prompt, {
        onAggregateBudgetGroup(groupId) {
          aggregateBudgetGroupId = groupId
          aggregateBudgetWarningTrackerRef.current.watch(
            groupId,
            () => agent.getAggregateBudgetUsageSnapshot(groupId),
            warning => setMessages(current => [...current, {
              role: 'assistant',
              content: agent.getCurrentAggregateBudgetGroupId() === groupId
                ? warning
                : `Background work from an earlier turn: ${warning}`,
            }]),
          )
        },
        onPhaseChange(phase) { setAgentPhase(phase) },
        onToken(token) { tokenBuffer += token },
        onToolPending(name, argsText) { if (name !== 'step') pendingTool = { name, args: argsText } },
        onThinking(text) {
          if (thinkingStartedAtRef.current == null) thinkingStartedAtRef.current = Date.now()
          thinkingAccum += text
          setThinkingText(thinkingAccum)
        },
        onStep(step) {
          flushStreamedReply()
          setMessages((m) => openStep(m, step))
        },
        onToolCall(name, args, callId) {
          flushStreamedReply()
          if (name === 'step') return
          setToolCallCount((c) => c + 1)
          // Streamed preview is superseded by the real args — drop it so a late
          // flush cannot overwrite them.
          pendingTool = null
          const argsPreview = previewToolCallArgs(name, args as Record<string, unknown>)
          const entry = toolCallsRef.current.start(name, argsPreview, callId)
          showActiveTool({ name: entry.name, args: entry.args, done: false, id: entry.key })
        },
        onToolResult(name, result, args, callId) {
          if (name === 'step') return
          // Only the call that owns the shown card settles it; parallel calls with the same
          // name keep their own identity, so the faster one cannot finish the slower one.
          const settled = toolCallsRef.current.finish(name, callId)
          if (settled) {
            setToolStatus((prev) => prev && prev.id === settled.key ? { ...prev, done: true, result: result.slice(0, 200), error: isToolError(result) } : prev)
            if (toolStatusClearTimerRef.current) {
              clearTimeout(toolStatusClearTimerRef.current)
            }
            const next = toolCallsRef.current.next()
            if (next) showActiveTool({ name: next.name, args: next.args, done: false, id: next.key })
            else {
              toolStatusClearTimerRef.current = setTimeout(() => {
                setToolStatus(null)
                toolStatusClearTimerRef.current = null
              }, 800)
            }
          }
          if (name === 'shell') {
            const cmd = args?.command ?? ''
            const payload = JSON.stringify({ arg: String(cmd), output: result ?? '' })
            const mark = isToolError(result) ? STATUS_ICONS.error : STATUS_ICONS.success
            setMessages((m) => [...m, { role: 'tool', content: `${mark} shell → ${payload}` }])
          } else if (name === 'code_mode') {
            // Keep the script and its final value in the `{arg, output}` shape ctrl+o can expand.
            const script = typeof args?.script === 'string' ? args.script : ''
            const payload = codeModeTranscriptDetail(script, result ?? '')
            const mark = isToolError(result) ? STATUS_ICONS.error : STATUS_ICONS.success
            setMessages((m) => [...m, { role: 'tool', content: `${mark} code_mode → ${payload}` }])
          } else if (name === 'write_file' || name === 'patch_file') {
            // A failure envelope keeps its cause instead of a check mark over the result.
            const failed = isToolError(result)
            const detail = failed ? summarizeToolResult(name, result) : result
            setMessages((m) => [...m, { role: 'tool', content: `${failed ? STATUS_ICONS.error : STATUS_ICONS.success} ${name} → ${detail}` }])
          } else if (name === 'read_file' || name === 'read_folder' || name === 'glob' || name === 'grep') {
            const failed = isToolError(result)
            const argPreview = Array.isArray(args?.paths) ? args.paths.join(', ') : args?.path ?? args?.pattern ?? ''
            const detail = failed ? summarizeToolResult(name, result) : String(argPreview)
            setMessages((m) => [...m, { role: 'tool', content: `${failed ? STATUS_ICONS.error : STATUS_ICONS.success} ${name} → ${detail}` }])
          } else if (name === 'ask_user_questions') {
            setMessages((m) => [...m, { role: 'tool', content: `✓ ${name} → ${summarizeToolResult(name, result)}` }])
          } else if (!name.includes('__')) {
            // Summarize before clipping: cutting JSON mid-way left it unparseable and raw on screen.
            const mark = isToolError(result) ? STATUS_ICONS.error : STATUS_ICONS.success
            setMessages((m) => [...m, { role: 'tool', content: `${mark} ${name} → ${summarizeToolResult(name, result)}` }])
          }
        },
        onDone() {
          clearInterval(flushInterval)
          const workedMs = turnStartedAtRef.current == null ? undefined : Date.now() - turnStartedAtRef.current
          turnStartedAtRef.current = null
          const pending = (streamTextAccum + tokenBuffer).trim()
          tokenBuffer = ''
          streamTextAccum = ''
          pendingTool = null
          toolCallsRef.current.clear()
          setToolStatus(null)
          setStreamText('')
          setMessages(closeSteps)
          if (pending) {
            const { thinking, content } = processStreamedText(pending)
            if (thinking) mergeThinking(thinking)
            flushThinkingMessage()
            setThinkingText('')
            if (content) setMessages((m) => [...m, { role: 'assistant', content, workedMs }])
          } else {
            flushThinkingMessage()
            setThinkingText('')
          }
          setIsLoading(false)
          setSuggestedReply(undefined)
          if (loadFeatures().ghostReplies && agent.getObjectiveEpoch() === expectedObjectiveEpoch && (getGoal()?.objectiveRevision ?? 0) === objectiveRevisionAtTurnStart) {
            const assistantMessage = pending
              ? processStreamedText(pending).content.trim()
              : ''
            if (endsInQuestion(assistantMessage)) {
              void loadWritingStyle().then(style => agent.askBtw(
                `The assistant's last message was:\n${assistantMessage}\n\n` +
                `Suggest one short reply the user could send now. ` +
                `Use the user's language. Reply only with that message, without quotes, Markdown, or explanation. ` +
                `If there is no natural next action, reply only with EMPTY. ` +
                `User style: ${describeWritingStyle(style)}`,
                undefined,
                'background',
              )).then(reply => {
                if (suggestedReplyGenerationRef.current !== suggestionGeneration) return
                setSuggestedReply(prepareReplySuggestion(reply, prompt, assistantMessage))
              }).catch(() => {})
            }
          }
          setAgentPhase('idle')
          setTokenCount(agent.tokenCount)
          finishAggregateBudgetGroup()
          setSubagentTick((t) => t + 1)
          void refreshCustomCommands(agent.getWorkingDirectory()).catch((error: unknown) => {
            const reason = error instanceof Error ? error.message : String(error)
            setMessages((messages) => [...messages, { role: 'assistant', content: `Could not refresh custom commands: ${reason}` }])
          })
          drainQueuedMessagesRef.current()
          const pct = agent.contextLimit > 0 ? Math.round((agent.contextUsage / agent.contextLimit) * 100) : 0
          setContextPct(pct)
          if (sessionId) {
            void queueSessionSave({
              id: sessionId,
              title: sessionTitleRef.current ?? undefined,
              createdAt: sessionCreatedAtRef.current,
              updatedAt: new Date().toISOString(),
              cwd: projectRootRef.current,
              model: agent.model,
              provider: agent.provider,
              language: languageRef.current,
              activeAgent: agent.activeAgent,
              agentMessages: agent.getRawMessages(),
              uiMessages: messagesRef.current,
              filesModified: agent.getFilesModified(),
              goal: persistedGoalSnapshot(),
            }).catch(() => setMessages(m => [...m, { role: 'assistant', content: '⚠ Could not save this chat. Check disk space and permissions in ~/.deepseek/sessions before exiting.' }]))
          }
          // Auto-continuation: if goal is active, schedule next turn
          import('../agent/goal.js').then(({ getGoal, updateGoal, buildContinuationPrompt, recordGoalTurnProgress, GOAL_MAX_CONTINUATIONS }) => {
            const activeGoal = getGoal()
            const maxTurns = activeGoal?.maxContinuations ?? GOAL_MAX_CONTINUATIONS
            if (!activeGoal || activeGoal.createdAt !== goalCreatedAt || accounted || isSteeringTurn || agent.getObjectiveEpoch() !== expectedObjectiveEpoch) return
            accounted = true
            const turnTokens = agent.tokenCount - turnStartTokens
            const now = new Date().toISOString()
            updateGoal({
              tokensUsed: activeGoal.tokensUsed + Math.max(0, turnTokens),
              updatedAt: now,
            })
            if (activeGoal.status !== 'active') return
            if ((getGoal()?.objectiveRevision ?? 0) !== objectiveRevisionAtTurnStart) return
            const stalled = recordGoalTurnProgress(agent.getTurnModifiedFiles().length > 0 || agent.getTurnToolCallCount() > 0)
            if (stalled) {
              updateGoal({ status: 'blocked', blockReason: stalled, updatedAt: new Date().toISOString() })
              setMessages((m) => [...m, { role: 'assistant', content: `⚠ Goal paused: ${stalled}. Use /goal resume to keep going or /goal clear to drop it.` }])
              return
            }
            if (activeGoal.continuations >= maxTurns) {
              updateGoal({ status: 'budget_limited', updatedAt: new Date().toISOString() })
              setMessages((m) => [...m, { role: 'assistant', content: `⚠ Goal turn limit reached (${activeGoal.continuations}/${maxTurns} turns). Goal paused.` }])
              return
            }
            const updated = getGoal()!
            if (updated.tokenBudget !== undefined && updated.tokensUsed >= updated.tokenBudget) {
              updateGoal({ status: 'budget_limited', updatedAt: new Date().toISOString() })
              setMessages((m) => [...m, { role: 'assistant', content: `⚠ Goal budget limit reached (${updated.tokensUsed}/${updated.tokenBudget} tokens). Goal paused.` }])
            } else {
              if (scheduledQueuedInputRef.current?.goalEpoch !== undefined || queueRef.current.some(entry => entry.goalEpoch !== undefined)) return
              const prompt = buildContinuationPrompt(updated, updated.continuations + 1)
              scheduleGoalContinuation(prompt, expectedObjectiveEpoch)
            }
          })
        },
        onDenyAbort() {
          const workedMs = turnStartedAtRef.current == null ? undefined : Date.now() - turnStartedAtRef.current
          turnStartedAtRef.current = null
          setMessages((m) => [...interruptSteps(m), { role: 'assistant', content: '⛔ Execution aborted by user.', workedMs }])
        },
        onMicroCompact() {
          showCompactBadge('micro')
        },
        onAutoCompact(summary) {
          setMessages((m) => [...m, { role: 'assistant', content: `⚡ Context compacted automatically.\n\n${summary}` }])
          showCompactBadge('full')
        },
      }, expectedObjectiveEpoch)
      activeAgentRunRef.current = activeRun
      try {
        await activeRun
      } finally {
        if (activeAgentRunRef.current === activeRun) activeAgentRunRef.current = null
      }
    } catch (e: unknown) {
      clearInterval(flushInterval)
      const workedMs = turnStartedAtRef.current == null ? undefined : Date.now() - turnStartedAtRef.current
      turnStartedAtRef.current = null
      setMessages(interruptSteps)
      const partial = processStreamedText(streamTextAccum + tokenBuffer).content.trim()
      setStreamText('')
      setThinkingText('')
      toolCallsRef.current.clear()
      setToolStatus(null)
      setIsLoading(false)
      setAgentPhase('idle')
      setSubagentTick((t) => t + 1)
      const provider = agent.provider
      const message = e instanceof Error
        ? formatChatError(e, provider)
        : String(e)
      const content = `⚠ Error: ${message}` + (partial ? `\n\nPartial response (interrupted)\n\n${partial}` : '')
      setMessages((m) => [...m, { role: 'assistant', content, workedMs }])
      finishAggregateBudgetGroup()
      
      drainQueuedMessagesRef.current()
    }
  }, [agent, scheduleGoalContinuation, sessionId, language, initialSession, providerConfig, showCompactBadge])

  const generateSessionTitle = useCallback(() => {
    if (!sessionId) return
    void agent.askBtw('Create a concise title for this conversation. Return exactly one plain-text title, in the user language, with 3 to 7 words and no quotes, markdown, prefix, punctuation at the end, or explanation.', undefined, 'background')
      .then(raw => {
        const title = raw.split('\n').map(line => line.trim()).find(Boolean)
          ?.replace(/^[-*#`]+\s*/, '').replace(/^['"]|['"]$/g, '').replace(/[.!?]+$/, '').trim().slice(0, 80)
        if (!title) { titleRequestedRef.current = false; return }
        sessionTitleRef.current = title
        void queueSessionWrite(() => updateSessionTitle(sessionId, title, projectRootRef.current)).catch(() => {})
      })
      .catch(() => { titleRequestedRef.current = false })
  }, [agent, sessionId])

  const runWithPrompt = useCallback(async (
    label: string,
    prompt: string,
    intendedMode: InteractionMode,
    images: PromptImage[] = [],
    expectedObjectiveEpoch = agent.getObjectiveEpoch(),
    isSteeringTurn = false,
  ) => {
    const shouldGenerateTitle = Boolean(sessionId && !sessionTitleRef.current && !titleRequestedRef.current && !agent.getLastUserMessage())
    if (shouldGenerateTitle) titleRequestedRef.current = true
    setIsLoading(true)
    setAgentPhase(agent.promptRefinerEnabled ? 'refining' : 'executing')
    setStreamText('')

    const dispatched = await runWithObjectiveRevisionGuard(
      expectedObjectiveEpoch,
      () => agent.getObjectiveEpoch(),
      async (isCurrent) => {
        // Settings may still be loading when the user submits the first prompt.
        // Wait before choosing worktree policy, but never let a superseded prompt
        // proceed to worktree setup after that wait.
        await agent.readyPromise.catch(() => {})
        if (!isCurrent()) return { ready: true }
        const worktreePolicy = agent.settings.git?.worktree ?? 'ask'
        if ((!isBuildMode(intendedMode) && !isAutoMode(intendedMode)) || worktreePolicy === 'off') return { ready: true }
        try {
          const { createWorktree, getActiveWorktree, isInsideWorktree, isGitRepository } = await import('../agent/worktree.js')
          if (!isCurrent()) return { ready: true }
          const projectRoot = projectRootRef.current
          if (!isGitRepository(projectRoot) || isInsideWorktree(projectRoot, agent.getWorkingDirectory())) return { ready: true }
          const active = await getActiveWorktree(projectRoot, sessionId)
          if (!isCurrent()) return { ready: true }
          if (active && sessionId && active.sessionId === sessionId) {
            if (!isInsideWorktree(projectRoot, active.path) || !isGitRepository(active.path)) {
              throw new Error('The saved worktree is missing or outside this project.')
            }
            await agent.setWorkingDirectory(active.path)
            if (isCurrent()) await refreshCustomCommands(active.path)
            return { ready: true }
          }
          let isolate = worktreePolicy === 'auto'
          if (worktreePolicy === 'ask' && currentFolderForChat.current !== projectRoot) {
            const answer = await new Promise<boolean | null>(resolve => {
              setConfirmState({
                kind: 'worktree',
                useCurrentForChat: () => {
                  if (isCurrent()) currentFolderForChat.current = projectRoot
                  resolve(false)
                },
                message: 'Use an isolated Git worktree for this request?\nIt starts from the last commit without local edits.',
                resolve,
                cancel: () => {
                  // Restore before the editor remounts. Never replace a newer draft.
                  if (isCurrent()) {
                    const memory = composerMemory.current
                    const draft = { cursor: Cursor.fromText(label, 80, label.length), texts: [], images }
                    if (!memory.current?.cursor.text && !memory.current?.images.length) memory.current = draft
                    else if (!memory.saved) memory.saved = draft
                  }
                  resolve(null)
                },
              })
            })
            if (!isCurrent()) return { ready: true }
            if (answer === null) {
              setIsLoading(false)
              setAgentPhase('idle')
              if (shouldGenerateTitle) titleRequestedRef.current = false
              return { ready: false }
            }
            isolate = answer
          }
          if (isolate) {
            const info = await createWorktree(projectRoot, sessionId)
            if (!isCurrent()) return { ready: true }
            await agent.setWorkingDirectory(info.path)
            if (!isCurrent()) return { ready: true }
            await refreshCustomCommands(info.path)
            if (!isCurrent()) return { ready: true }
            setMessages((m) => [...m, { role: 'assistant', content: `Worktree "${info.name}" created on ${info.branch ?? 'an isolated copy'} at ${info.path}.` }])
          }
          return { ready: true }
        } catch (error) {
          if (!isCurrent()) return { ready: true }
          setIsLoading(false)
          setAgentPhase('idle')
          if (shouldGenerateTitle) titleRequestedRef.current = false
          setMessages((m) => [...m, { role: 'assistant', content: `△ Worktree isolation failed; turn aborted: ${(error as Error).message}\n  Use /cwd <path> to change directory, or /worktree exit to clear the stale worktree.` }])
          return { ready: false }
        }
      },
      async (prepared, isCurrent) => {
        if (!prepared.ready) return true
        if (!isCurrent()) return false
        setMessages((m) => [...m, { role: 'user', content: label }])
        if (!isCurrent()) return false
        await runAgent(prompt, images, expectedObjectiveEpoch, isSteeringTurn)
        if (isCurrent() && shouldGenerateTitle) generateSessionTitle()
        return true
      },
      () => {
        setStreamText('')
        setThinkingText('')
        toolCallsRef.current.clear()
        setToolStatus(null)
        setIsLoading(false)
        setAgentPhase('idle')
        if (shouldGenerateTitle) titleRequestedRef.current = false
        drainQueuedMessagesRef.current()
      },
    )
    if (!dispatched) return
  }, [runAgent, agent, generateSessionTitle, sessionId, setConfirmState])
  runWithPromptRef.current = runWithPrompt

  async function saveGoalChange() {
    if (!sessionId) return
    try {
      await queueSessionCheckpoint({
        id: sessionId, createdAt: sessionCreatedAtRef.current, updatedAt: new Date().toISOString(),
        title: sessionTitleRef.current ?? undefined, cwd: projectRootRef.current,
        provider: agent.provider, model: agent.model, activeAgent: agent.activeAgent,
        language: languageRef.current, goal: persistedGoalSnapshot(), agentMessages: agent.getRawMessages(),
        uiMessages: messagesRef.current, filesModified: agent.getFilesModified(),
      })
    } catch (error) {
      setMessages(m => [...m, { role: 'assistant', content: 'Goal changed in memory only. Save failed. ' + String(error) }])
    }
  }

  const handleSubmit = useCallback(async (text: string, images: PromptImage[] = []) => {
    if (!text.trim()) return
    const acceptedObjectiveEpoch = agent.getObjectiveEpoch()
    const revisedObjective = getObjectiveRevision(text)
    const steeringInstruction = getSteerInstruction(text)
    const pendingProviderSwitch = pendingProviderSwitchRef.current?.completion
    if (pendingProviderSwitch && revisedObjective === null && steeringInstruction === null) {
      await pendingProviderSwitch.catch(() => undefined)
      if (agent.getObjectiveEpoch() !== acceptedObjectiveEpoch) {
        handleQueue(text, images)
        return
      }
    }
    if (revisedObjective === null && steeringInstruction === null && agent.getObjectiveEpoch() !== acceptedObjectiveEpoch) {
      handleQueue(text, images)
      return
    }

    // While focused on a subagent, plain text goes to that subagent via its
    // mailbox ('question' messages are drained by the executor each iteration);
    // slash commands and `!` shell lines still hit the main agent.
    // Blocked agents may queue a message for a later resume; terminal and
    // non-agent activities are routed back to the main-agent input path.
    if (focusedSubagent) {
      const msg = text.trim()
      if (!msg.startsWith('/') && !msg.startsWith('!') && images.length === 0) {
        const a = subagentsRef.current.agents.find(x => x.id === focusedSubagent.id)
        if (a && canMessageSubagent(a)) {
          a.messages = [...(a.messages ?? []), { role: 'user', content: msg }]
          setSubagentTick(t => t + 1)
          void agent.controlTask(focusedSubagent.id, 'message', msg)
          return
        }
        // Terminal tasks and non-agent activities (for example background shell
        // commands) have no executor that can consume a mailbox message. Let
        // the normal main-agent path handle the text instead of dropping it.
        setFocusedSubagent(null)
        setActivityOpen(false)
      }
      // Slash command or `!` shell line routes to the MAIN agent — leave
      // subagent focus so the main-agent progress UI is not masked.
      setFocusedSubagent(null)
      setActivityOpen(false)
    }

    if (steeringInstruction !== null) {
      if (!steeringInstruction) {
        setMessages((m) => [...m, { role: 'assistant', content: 'Usage: /steer <instruction>' }])
        return
      }
      if (pendingSteeringPromptRef.current) pendingSteeringPromptRef.current.cancelled = true
      const objectiveEpoch = agent.reviseObjective()
      const steering: PendingSteeringPrompt = {
        input: { text, images },
        prompt: [
          'The user is steering the current task with this correction:',
          steeringInstruction,
          'Apply this correction to the current work. Preserve completed work where it remains relevant, and do not resume superseded goal work.',
        ].join('\n\n'),
        objectiveEpoch,
        mode: interactionMode,
        dispatching: false,
        cancelled: false,
      }
      pendingSteeringPromptRef.current = steering
      if (goalContinuationTimerRef.current) {
        clearTimeout(goalContinuationTimerRef.current)
        goalContinuationTimerRef.current = null
      }
      cancelQueuedSubmit(true)
      setQueuedMessages((queue) => dropGoalContinuations(queue))
      cancelConfirmations()
      if (planApprovalState) {
        setPlanApprovalState(null)
        planApprovalState.reject('aborted')
      }
      drainQueuedMessagesRef.current()
      return
    }

    if (revisedObjective !== null) {
      if (!revisedObjective) {
        setMessages((m) => [...m, { role: 'assistant', content: 'Usage: /revise <new objective>' }])
        return
      }
      const currentGoal = getGoal()
      if (!currentGoal || currentGoal.status === 'complete') {
        setMessages((m) => [...m, { role: 'assistant', content: 'No unfinished goal to revise. Use /goal <objective> to start one.' }])
        return
      }
      if (!sessionId) {
        setMessages((m) => [...m, { role: 'assistant', content: 'This goal has no saved session, so its revision cannot be durably recorded. Save or resume the session before using /revise.' }])
        return
      }

      const revisedGoal = reviseGoal(revisedObjective)
      const revision = revisedGoal.objectiveRevision ?? 1
      const objectiveEpoch = agent.reviseObjective()
      const prompt = buildObjectiveRevisionPrompt(revisedGoal)
      const label = `Objective revision ${revision}`
      let resolveReady!: (value: boolean) => void
      const ready = new Promise<boolean>((resolve) => { resolveReady = resolve })
      const previousPending = pendingObjectivePromptRef.current
      if (previousPending) {
        previousPending.cancelled = true
        previousPending.resolveReady(false)
      }
      const pending: PendingObjectivePrompt = {
        input: { text, images },
        revision,
        objectiveEpoch,
        label,
        prompt,
        mode: interactionMode,
        ready,
        resolveReady,
        dispatching: false,
        cancelled: false,
      }
      pendingObjectivePromptRef.current = pending

      if (goalContinuationTimerRef.current) {
        clearTimeout(goalContinuationTimerRef.current)
        goalContinuationTimerRef.current = null
      }
      cancelQueuedSubmit(true)
      setQueuedMessages((queue) => dropGoalContinuations(queue))

      cancelConfirmations()
      if (planApprovalState) {
        setPlanApprovalState(null)
        planApprovalState.reject('aborted')
      }
      const now = new Date().toISOString()
      const correctionMessages: Message[] = [
        { role: 'user', content: text },
        { role: 'assistant', content: `Objective revision ${revision} requested. The previous turn is being interrupted; replacement work will start only after the revised goal is saved.` },
      ]
      const uiMessages = [...messagesRef.current, ...correctionMessages]
      setMessages(uiMessages)

      try {
        await queueSessionCheckpoint({
          id: sessionId,
          title: sessionTitleRef.current ?? undefined,
          createdAt: sessionCreatedAtRef.current,
          updatedAt: now,
          cwd: projectRootRef.current,
          model: agent.model,
          provider: agent.provider,
          language: languageRef.current,
          activeAgent: agent.activeAgent,
          agentMessages: agent.getRawMessages(),
          uiMessages,
          filesModified: agent.getFilesModified(),
          goal: { ...revisedGoal, timeUsedSeconds: getElapsedSeconds(revisedGoal), startedAt: now, updatedAt: now },
        })
        pending.resolveReady(true)
        if (!isLoading) drainQueuedMessagesRef.current()
      } catch (error) {
        pending.cancelled = true
        pending.resolveReady(false)
        const durableRevision = durableGoalRef.current?.objectiveRevision ?? -1
        const wasCurrentRevisionRolledBack = rollbackFailedGoalRevision(revision, durableGoalRef.current)
        if (pendingObjectivePromptRef.current === pending) pendingObjectivePromptRef.current = null
        if (wasCurrentRevisionRolledBack) {
          setMessages((m) => [...m, { role: 'assistant', content: `⚠ Could not durably save objective revision ${revision}; the previous objective remains active and replacement work was not started. ${(error as Error).message}` }])
        } else if (durableRevision < revision && (getGoal()?.objectiveRevision ?? -1) <= revision) {
          setMessages((m) => [...m, { role: 'assistant', content: `⚠ Could not durably save objective revision ${revision}; replacement work was not started. ${(error as Error).message}` }])
        }
        if (!isLoading) drainQueuedMessagesRef.current()
      }
      return
    }

    if (pendingObjectivePromptRef.current) {
      handleQueue(text, images)
      return
    }

    const cmd = await resolveCommand(text, agent.getWorkingDirectory())
    if (agent.getObjectiveEpoch() !== acceptedObjectiveEpoch) {
      handleQueue(text, images)
      return
    }
    const liveWorkflowControl = cmd?.type === 'config' || cmd?.type === 'workflows' || cmd?.type === 'background' || cmd?.type === 'browser' || (cmd?.type === 'workflow' && ['pause', 'resume', 'stop'].includes(cmd.action))
    if (isLoading && !liveWorkflowControl) {
      if (images.length > 0) handleQueue(text, images)
      return
    }
    if (cmd) {
      switch (cmd.type) {
        case 'quit':
          if (onExit) {
            onExit()
            return
          }
          process.exit(0)
        case 'logout': {
          const { logout } = await import('../utils/credentials.js')
          await logout()
          onLogout?.()
          return
        }
        case 'clear':
          currentFolderForChat.current = null
          agent.clearHistory()
          setMessages([])
          return
        case 'compact': {
          setIsLoading(true)
          try {
            const summary = await agent.compact()
            setMessages([{ role: 'assistant', content: `**Context compacted.** Summary:\n\n${summary}` }])
            showCompactBadge('full')
          } catch (error) {
            const reason = formatChatError(error instanceof Error ? error : new Error(String(error)), agent.provider)
            setMessages(m => [...m, { role: 'assistant', content: `⚠ Could not compact this chat. ${reason}` }])
          } finally {
            setIsLoading(false)
          }
          return
        }
        case 'help':
          if (alternateScreen) { setPanel('help'); return }
          setMessages((m) => [...m, { role: 'assistant', content: HELP_TEXT }])
          return
        case 'model':
          agent.setModel(cmd.model)
          setMessages((m) => [...m, { role: 'assistant', content: `Model switched to ${cmd.model}` }])
          return
        case 'models': {
          const result = await loadModelCatalog(() => agent.getAvailableModels(), setIsLoading)
          if ('error' in result) {
            setMessages((m) => [...m, { role: 'assistant', content: `⚠ Could not load models: ${result.error}` }])
            return
          }
          const { models } = result
          setAvailableModels(models)
          setModelFocus(undefined)
          setModelDescriptions(Object.fromEntries(agent.providerModelDescriptions))
          setShowModelSelector(true)
          return
        }
        case 'config':
          setPanel('config')
          return
        case 'agents': {
          const agents = await listAgents(agent.getWorkingDirectory())
          if (!agents.length) {
            setMessages((m) => [...m, { role: 'assistant', content: 'No agents found. Create .deepseek/agents/<name>.json or ~/.deepseek/agents/<name>.json' }])
          } else {
            const list = agents.map((a) => `  ${a.name} (${a.source})`).join('\n')
            setMessages((m) => [...m, { role: 'assistant', content: `Available agents:\n${list}` }])
          }
          return
        }
        case 'agent': {
          try {
            const loaded = await loadAgentConfig(cmd.name, agent.getWorkingDirectory(), { includeUntrusted: true })
            if (!await trustAgent(loaded)) {
              setMessages((m) => [...m, { role: 'assistant', content: `Agent '${cmd.name}' was not trusted.` }])
              return
            }
            const { config, source } = loaded
            await agent.applyAgentConfig(config)
            setActiveAgent(config.name)
            setActiveAgentColor(config.color)
            const sourceMsg = source === 'local' ? 'local (overrides global)' : 'global'
            setMessages((m) => [...m, { role: 'assistant', content: `Agent '${config.name}' loaded from ${sourceMsg}.` }])
          } catch (e) {
            setMessages((m) => [...m, { role: 'assistant', content: (e as Error).message }])
          }
          return
        }
        case 'undo': {
          let result: string
          if ('action' in cmd && cmd.action === 'all') {
            result = await agent.undoAll()
          } else if ('action' in cmd && cmd.action === 'list') {
            result = await agent.undoList()
          } else {
            result = await agent.undo()
          }
          setMessages((m) => [...m, { role: 'assistant', content: result }])
          return
        }
        case 'retry': {
          const lastPrompt = agent.getLastUserPrompt()
          const last = lastPrompt?.text ?? agent.getLastUserMessage()
          if (!last) {
            setMessages((m) => [...m, { role: 'assistant', content: 'Nothing to retry.' }])
            return
          }
          setMessages((m) => {
            const idx = [...m].reverse().findIndex((msg) => msg.role === 'user')
            if (idx === -1) return m
            return m.slice(0, m.length - 1 - idx)
          })
          await handleSubmit(last, lastPrompt?.images)
          return
        }
        case 'cost': {
          const summary = await agent.getCostReport()
          setMessages((m) => [...m, { role: 'assistant', content: summary }])
          return
        }
        case 'pods': {
          try {
            if (!openPods) throw new Error('Use deepseek pods serve --web to open this workspace.')
            const url = await openPods(podsRequest.signal)
            setMessages(m => [...m, { role: 'assistant', content: 'Opened DeepSeek Pods in your browser at ' + url }])
          } catch (error) {
            setMessages(m => [...m, { role: 'assistant', content: error instanceof Error ? error.message : 'Could not open Pods.' }])
          }
          return
        }
        case 'mobile': {
          setShowMobileQR(true)
          return
        }
        case 'ignore':
          setupIgnoreFile()
          return
        case 'resume':
          setAgentsOpen(true)
          return
        case 'diff': {
          setIsLoading(true)
          try {
            const { readGitChanges } = await import('../commands/diff/review.js')
            const patch = await readGitChanges(agent.getWorkingDirectory())
            setDiffDialog({ path: 'Git changes', patch })
          } catch (error) {
            const message = error instanceof Error ? error.message : 'Unable to inspect the Git repository.'
            setMessages(m => [...m, { role: 'assistant', content: `⚠ ${message}` }])
          } finally {
            setIsLoading(false)
          }
          return
        }
        case 'files': {
          const files = agent.getFilesModified()
          const content = files.length
            ? `Files modified this session:\n${files.map((f) => `  ${f}`).join('\n')}`
            : 'No files modified this session.'
          setMessages((m) => [...m, { role: 'assistant', content: content }])
          return
        }
        case 'tools': {
          const names = agent.getToolNames()
          const builtIn = names.filter((n) => !n.includes('__'))
          const mcp = names.filter((n) => n.includes('__'))
          const lines = [
            `Built-in tools (${builtIn.length}):`,
            ...builtIn.map((n) => `  ${n}`),
            ...(mcp.length ? [`\nMCP tools (${mcp.length}):`, ...mcp.map((n) => `  \`${n}\``)] : []),
          ]
          setMessages((m) => [...m, { role: 'assistant', content: lines.join('\n') }])
          return
        }
        case 'doctor': {
          const { formatDoctorReport, runDoctor } = await import('../doctor.js')
          setIsLoading(true)
          try {
            const report = await runDoctor(agent.getWorkingDirectory())
            setMessages((m) => [...m, { role: 'assistant', content: formatDoctorReport(report) }])
          } finally {
            setIsLoading(false)
          }
          return
        }
        case 'verify': {
          const { detectVerificationCommand } = await import('../agent/verify.js')
          const { runProjectVerificationReadOnly } = await import('../tools/Shell/Shell.js')
          const command = await detectVerificationCommand(agent.getWorkingDirectory())
          if (!command) {
            setMessages((m) => [...m, { role: 'assistant', content: 'No supported project test command found.' }])
            return
          }
          const approved = await new Promise<boolean>((resolve) => {
            setConfirmState({ message: `Run verification?\n\n${command.display}`, resolve })
          })
          if (!approved) return
          setIsLoading(true)
          try {
            const result = await runProjectVerificationReadOnly(command, agent.getWorkingDirectory())
            setMessages((m) => [...m, { role: 'assistant', content: `${result.ok ? '✓' : '✗'} ${command.display}\n\n${result.output}` }])
          } catch (error) {
            setMessages((m) => [...m, { role: 'assistant', content: `✗ ${command.display}\n\n${(error as Error).message}` }])
          } finally {
            setIsLoading(false)
          }
          return
        }
        case 'catalog': {
          const { formatCatalog } = await import('../catalog.js')
          setMessages((m) => [...m, { role: 'assistant', content: formatCatalog(cmd.kind) }])
          return
        }
        case 'system': {
          const summary = agent.getSystemPrompt()
          setMessages((m) => [...m, { role: 'assistant', content: `**Active mode & permissions:**\n\n\`\`\`\n${summary}\n\`\`\`` }])
          return
        }
        case 'checkpoint': {
          if (cmd.action === 'save') {
            const id = await agent.saveCheckpoint(cmd.label)
            setMessages((m) => [...m, { role: 'assistant', content: `Checkpoint saved (id: ${id})` }])
          } else if (cmd.action === 'list') {
            const cps = await agent.listCheckpoints()
            if (!cps.length) {
              setMessages((m) => [...m, { role: 'assistant', content: 'No checkpoints saved.' }])
            } else {
              const list = cps.map((c) => `  ${c.id}  ${c.label}  (${c.filesModified.length} files)`).join('\n')
              setMessages((m) => [...m, { role: 'assistant', content: `Checkpoints:\n${list}` }])
            }
          } else if (cmd.action === 'restore') {
            const result = await agent.restoreCheckpoint(cmd.id)
            setMessages(history => [...(result.ok ? [] : history), { role: 'assistant', content: result.message }])
          }
          return
        }
        case 'sessions': {
          if ('action' in cmd && cmd.action === 'export') {
            try {
              const { exportSession } = await import('../agent/session.js')
              const path = await exportSession(cmd.id, cmd.format, projectRootRef.current)
              setMessages((m) => [...m, { role: 'assistant', content: `Sanitized session export written to ${path}` }])
            } catch (error) {
              setMessages((m) => [...m, { role: 'assistant', content: `✗ ${(error as Error).message}` }])
            }
            return
          }
          const { listSessions } = await import('../agent/session.js')
          const sessions = await listSessions(projectRootRef.current)
          if (!sessions.length) {
            setMessages((m) => [...m, { role: 'assistant', content: 'No saved sessions.' }])
          } else {
            const lines = sessions.slice(0, 10).map((s) => {
              const date = new Date(s.updatedAt).toLocaleString()
              const msgs = s.uiMessages.filter((m) => m.role === 'user').length
              return `  ${s.id}  ${s.title ?? s.uiMessages.find(m => m.role === 'user')?.content?.split('\n')[0] ?? 'New conversation'}  ${date}  ${msgs} messages  ${s.cwd}`
            })
            setMessages((m) => [...m, { role: 'assistant', content: `Recent sessions in this project:\n${lines.join('\n')}\n\nResume: deepseek --resume <id>\nExport: /sessions export <id> [json|md]` }])
          }
          return
        }
        case 'branch': {
          if (!sessionId) {
            setMessages((m) => [...m, { role: 'assistant', content: 'Cannot branch an unsaved session.' }])
            return
          }
          try {
            const saved = await loadSession(sessionId, projectRootRef.current)
            const source: SessionData = saved ?? {
              id: sessionId,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
              cwd: projectRootRef.current,
              model: agent.model,
              provider: agent.provider,
              language: languageRef.current,
              activeAgent: agent.activeAgent,
              agentMessages: agent.getRawMessages(),
              uiMessages: messagesRef.current,
              filesModified: agent.getFilesModified(),
            }
            if (!saved) await queueSessionCheckpoint(source)
            const branch = await createSessionBranch({
              ...source,
              agentMessages: agent.getRawMessages(),
              uiMessages: messagesRef.current,
              cwd: projectRootRef.current,
              model: agent.model,
              provider: agent.provider,
              language: languageRef.current,
              activeAgent: agent.activeAgent,
              filesModified: agent.getFilesModified(),
            }, cmd.title)
            setMessages((m) => [...m, { role: 'assistant', content: `Derived session created: ${branch.id}\nOriginal session ${sessionId} remains unchanged. Resume with: deepseek --resume ${branch.id}` }])
          } catch (error) {
            setMessages((m) => [...m, { role: 'assistant', content: `✗ Could not create derived session: ${(error as Error).message}` }])
          }
          return
        }
        case 'batch': {
          setIsLoading(true)
          try {
            const result = await executeBatchCommand(cmd, {
              workflowManager: agent.workflows,
              startWorkflow: input => agent.startWorkflow(input),
            })
            setMessages((m) => [...m, { role: 'assistant', content: `Batch ${result.status} (${result.runId}):\n${JSON.stringify(result.result, null, 2)}` }])
          } catch (error) {
            setMessages((m) => [...m, { role: 'assistant', content: `✗ Batch failed: ${(error as Error).message}` }])
          } finally {
            setIsLoading(false)
          }
          return
        }
        case 'background': {
          try {
            const handle = await agent.startWorkflow({
              script: BACKGROUND_WORKFLOW_SCRIPT,
              name: 'background',
              args: { prompt: cmd.prompt },
            })
            setMessages((m) => [...m, { role: 'assistant', content: `Background task started: ${handle.runId}\nMonitor with /workflows.` }])
          } catch (error) {
            setMessages((m) => [...m, { role: 'assistant', content: `✗ Background task failed: ${(error as Error).message}` }])
          }
          return
        }
        case 'add-dir': {
          try {
            if (cmd.action === 'list') {
              const directories = agent.listAdditionalDirectories()
              setMessages((m) => [...m, { role: 'assistant', content: directories.length ? `Approved directories:\n${directories.join('\n')}` : 'No additional directories approved.' }])
            } else if (cmd.action === 'remove') {
              const removed = await agent.removeAdditionalDirectory(cmd.path!)
              setMessages((m) => [...m, { role: 'assistant', content: removed ? `Removed approved directory: ${cmd.path}` : `Directory was not approved: ${cmd.path}` }])
            } else {
              const directory = await agent.addAdditionalDirectory(cmd.path!)
              setMessages((m) => [...m, { role: 'assistant', content: `Approved directory for this session: ${directory}` }])
            }
          } catch (error) {
            setMessages((m) => [...m, { role: 'assistant', content: `✗ Directory command failed: ${(error as Error).message}` }])
          }
          return
        }
        case 'plan': {
          if (isLoading) return
          const { mkdir } = await import('fs/promises')
          if (agent.getObjectiveEpoch() !== acceptedObjectiveEpoch) { handleQueue(text, images); return }
          const { dirname } = await import('path')
          if (agent.getObjectiveEpoch() !== acceptedObjectiveEpoch) { handleQueue(text, images); return }
          const planPath = newPlanPath(cmd.task, agent.getWorkingDirectory())
          await mkdir(dirname(planPath), { recursive: true })
          if (agent.getObjectiveEpoch() !== acceptedObjectiveEpoch) { handleQueue(text, images); return }
          // Set plan mode synchronously on both agent and React state
          planReturnModeRef.current = agent.interactionMode === 'auto' ? 'auto' : 'build'
          agent.interactionMode = 'plan'
          agent.planFilePath = planPath
          setInteractionMode('plan')
          const injection = buildPlanModeInjection(cmd.task, planPath)
          const label = `/plan ${cmd.task}`
          setMessages((m) => [...m, { role: 'user', content: label }])
          setIsLoading(true)
          setAgentPhase(agent.promptRefinerEnabled ? 'refining' : 'executing')
          setStreamText('')
          try {
            await runAgent(injection, [], acceptedObjectiveEpoch)
          } finally {
            // The plan file stays assigned so feedback turns revise the same plan; approval clears it.
            setIsLoading(false)
          }
          return
        }
        case 'review': {
          const label = cmd.target ? `/review ${cmd.target}` : '/review'
          const prompt = REVIEW_PROMPT(cmd.target)
          agent.interactionMode = 'review'
          setInteractionMode('review')
          await runWithPrompt(label, prompt, 'review', [], acceptedObjectiveEpoch)
          return
        }
        case 'permissions': {
          if (alternateScreen) { setPanel('permissions'); return }
          const { formatPermissionsReport } = await import('../permissions/index.js')
          const info = agent.getPermissionsInfo()
          setMessages((m) => [...m, { role: 'assistant', content: formatPermissionsReport(info) }])
          return
        }
        case 'btw': {
          runBtw(cmd.question)
          return
        }
        case 'vim': {
          setVimEnabled((v) => {
            const next = !v
            setMessages((m) => [...m, { role: 'assistant', content: `Vim mode ${next ? 'enabled' : 'disabled'}. ${next ? 'Esc = NORMAL, i/a/I/A = INSERT, h/j/k/l/w/b/0/$/x/D to navigate.' : ''}` }])
            return next
          })
          return
        }
        case 'effort': {
          const EFFORT_DESCRIPTIONS: Record<string, string> = {
            low: 'Quick, straightforward responses',
            high: 'Comprehensive responses with extensive thinking',
            max: 'Maximum reasoning depth (best with deepseek-reasoner)',
          }
          if (cmd.action === 'status') {
            setMessages((m) => [...m, { role: 'user', content: text }])
            setShowEffortSelector(true)
          } else {
            setMessages((m) => [...m, { role: 'user', content: text }, { role: 'assistant', content: `Effort: ${cmd.level} — ${EFFORT_DESCRIPTIONS[cmd.level]}` }])
            agent.setEffortLevel(cmd.level)
          }
          return
        }
        case 'stats': {
          const stats = agent.getStats()
          setMessages((m) => [...m, { role: 'assistant', content: stats }])
          return
        }
        case 'memory': {
          await agent.readyPromise.catch(() => {})
          if ((cmd as any).action === 'search') {
            const query = String((cmd as any).query ?? '')
            if (!query.trim() || query.length > 500) {
              setMessages(m => [...m, { role: 'assistant', content: 'Usage: /memory search <1–500 character query>' }])
              return
            }
            const results = (await Promise.all((['agent', 'user'] as const).map(async target =>
              (await agent.orchestrator.memory.search(target, query)).map(entry => ({ ...entry, target }))))).flat()
              .sort((a, b) => b.score - a.score).slice(0, 12)
            setMessages(m => [...m, { role: 'assistant', content: results.length
              ? results.map(entry => `[${entry.target}/${entry.tier}; ${entry.status}; ${entry.id}] ${entry.content.slice(0, 500)}`).join('\n\n')
              : 'No active memory matches. Use the memory tool review action to inspect stale or unconfirmed notes.' }])
          } else if ((cmd as any).action === 'status') {
            const entries = await Promise.all((['agent', 'user'] as const).map(async target => {
              const usage = await agent.orchestrator.memory.capacity(target)
              return `${target}: core ${usage.core.used}/${usage.core.limit} chars; archive ${usage.archive.used}/${usage.archive.limit} chars; ${usage.entries} entries`
            }))
            setMessages(m => [...m, { role: 'assistant', content: entries.join('\n') }])
          } else if ((cmd as any).action === 'clear') {
            const target = (cmd as any).target
            await agent.orchestrator.memory.clear(target)
            setMessages((m) => [...m, { role: 'assistant', content: `Memory cleared${target ? ` (${target})` : ''}.` }])
          } else {
            const [agentEntries, userEntries] = await Promise.all([
              agent.orchestrator.memory.review('agent'),
              agent.orchestrator.memory.review('user'),
            ])
            const lines: string[] = []
            lines.push('**Agent Memory** (' + agentEntries.length + ' entries)')
            if (agentEntries.length) agentEntries.slice(0, 50).forEach((e, i) => lines.push(`  ${i + 1}. [${e.tier}; ${e.status}; ${e.id}] ${e.content.slice(0, 300)}`))
            else lines.push('  (empty)')
            lines.push('')
            lines.push('**User Preferences** (' + userEntries.length + ' entries)')
            if (userEntries.length) userEntries.slice(0, 50).forEach((e, i) => lines.push(`  ${i + 1}. [${e.tier}; ${e.status}; ${e.id}] ${e.content.slice(0, 300)}`))
            else lines.push('  (empty)')
            setMessages((m) => [...m, { role: 'assistant', content: lines.join('\n') }])
          }
          return
        }
        case 'skill': {
          if (cmd.action === 'help') {
            setMessages((m) => [...m, { role: 'assistant', content: `Skill commands:\n  /skill install <owner/repo>  install a skill from GitHub\n  /skill list                  list available skills\n  /skill remove <name>         remove an installed skill\n  /skill update <name>         update a skill to latest` }])
          } else if (cmd.action === 'error') {
            setMessages((m) => [...m, { role: 'assistant', content: `Error: ${cmd.message}` }])
          } else if (cmd.action === 'list') {
            setIsLoading(true)
            try {
              const { listAvailableSkills } = await import('../skills/native.js')
              const skills = await listAvailableSkills(agent.getWorkingDirectory())
              if (!skills.length) {
                setMessages((m) => [...m, { role: 'assistant', content: 'No skills available. Use /skill install <owner/repo> to add one.' }])
              } else {
                const groups = new Map<string, string[]>()
                for (const skill of skills) {
                  if (!groups.has(skill.source)) groups.set(skill.source, [])
                  groups.get(skill.source)!.push(skill.name)
                }
                const lines = [...groups].flatMap(([source, names]) => [
                  `${source} (${names.length}):`,
                  ...Array.from({ length: Math.ceil(names.length / 3) }, (_, index) => `  ${names.slice(index * 3, index * 3 + 3).join(' · ')}`),
                ])
                setMessages((m) => [...m, { role: 'assistant', content: `Available skills (${skills.length}):\n${lines.join('\n')}` }])
              }
            } catch (e) {
              setMessages((m) => [...m, { role: 'assistant', content: `✗ ${(e as Error).message}` }])
            } finally {
              setIsLoading(false)
            }
          } else if (cmd.action === 'install') {
            setMessages((m) => [...m, { role: 'assistant', content: `Installing skill from ${cmd.repo}...` }])
            setIsLoading(true)
            try {
              const { installSkill, listSkills } = await import('../skills/installer.js')
              const { join } = await import('path')
              const cwd = agent.getWorkingDirectory()
              const primary = join(cwd, '.deepseek', 'skills')
              const legacy = join(cwd, '.claude', 'skills')
              const [primarySkills, legacySkills] = await Promise.all([
                listSkills(primary).catch(() => []),
                listSkills(legacy).catch(() => []),
              ])
              const nameFromRepo = cmd.repo.split('/')[1]
              if (nameFromRepo && [...primarySkills, ...legacySkills].some(s => s.name === nameFromRepo)) {
                setMessages((m) => [...m, { role: 'assistant', content: `✗ Skill from '${cmd.repo}' already installed (found in .deepseek/skills or legacy .claude/skills). Use /skill update or remove first.` }])
                setIsLoading(false)
              } else {
                const result = await installSkill(cmd.repo, primary)
                if (result.ok) {
                  await agent.refreshSkillCatalog()
                  setMessages((m) => [...m, { role: 'assistant', content: `✓ Skill '${result.name}' installed successfully.` }])
                } else {
                  setMessages((m) => [...m, { role: 'assistant', content: `✗ ${result.error}` }])
                }
              }
            } catch (e) {
              setMessages((m) => [...m, { role: 'assistant', content: `✗ ${(e as Error).message}` }])
            } finally {
              setIsLoading(false)
            }
          } else if (cmd.action === 'remove') {
            setIsLoading(true)
            try {
              const { removeSkill } = await import('../skills/installer.js')
              const { join } = await import('path')
              const cwd = agent.getWorkingDirectory()
              const primary = join(cwd, '.deepseek', 'skills')
              const legacy = join(cwd, '.claude', 'skills')
              let result = await removeSkill(cmd.name, primary)
              if (!result.ok) result = await removeSkill(cmd.name, legacy)
              if (result.ok) {
                await agent.refreshSkillCatalog()
                setMessages((m) => [...m, { role: 'assistant', content: `✓ Skill '${result.name}' removed.` }])
              } else {
                setMessages((m) => [...m, { role: 'assistant', content: `✗ Skill '${cmd.name}' not found in .deepseek/skills or .claude/skills.` }])
              }
            } catch (e) {
              setMessages((m) => [...m, { role: 'assistant', content: `✗ ${(e as Error).message}` }])
            } finally {
              setIsLoading(false)
            }
          } else if (cmd.action === 'update') {
            setIsLoading(true)
            try {
              const { updateSkill, installSkill, removeSkill } = await import('../skills/installer.js')
              const { join } = await import('path')
              const cwd = agent.getWorkingDirectory()
              const primary = join(cwd, '.deepseek', 'skills')
              const legacy = join(cwd, '.claude', 'skills')
              let result = await updateSkill(cmd.name, primary)
              if (!result.ok) {
                result = await updateSkill(cmd.name, legacy)
                if (result.ok) {
                  const { readRegistry } = await import('../skills/registry.js')
                  const reg = readRegistry(legacy)
                  const entry = reg.skills[cmd.name]
                  if (!entry?.repo) throw new Error(`Cannot migrate skill '${cmd.name}': registry entry is missing.`)
                  const installed = await installSkill(entry.repo, primary)
                  if (!installed.ok) throw new Error(installed.error ?? `Failed to install skill '${cmd.name}' in .deepseek/skills.`)
                  const removed = await removeSkill(cmd.name, legacy)
                  if (!removed.ok) throw new Error(removed.error ?? `Failed to remove legacy skill '${cmd.name}'.`)
                  await agent.refreshSkillCatalog()
                  setMessages((m) => [...m, { role: 'assistant', content: `✓ Skill '${cmd.name}' migrated from .claude/skills to .deepseek/skills and updated.` }])
                  setIsLoading(false)
                  return
                }
              }
              if (result.ok) {
                await agent.refreshSkillCatalog()
                setMessages((m) => [...m, { role: 'assistant', content: `✓ Skill '${result.name}' updated.` }])
              } else {
                setMessages((m) => [...m, { role: 'assistant', content: `✗ ${result.error}` }])
              }
            } catch (e) {
              setMessages((m) => [...m, { role: 'assistant', content: `✗ ${(e as Error).message}` }])
            } finally {
              setIsLoading(false)
            }
          }
          return
        }
        case 'plugin': {
          if (cmd.action === 'help') {
            setMessages((m) => [...m, { role: 'assistant', content: `Plugin commands:\n  /plugin install <owner/repo>  install a plugin from GitHub\n  /plugin list                  list installed plugins\n  /plugin remove <name>         remove a plugin\n  /plugin update <name>         update a plugin to latest` }])
          } else if (cmd.action === 'error') {
            setMessages((m) => [...m, { role: 'assistant', content: `Error: ${cmd.message}` }])
          } else if (cmd.action === 'list') {
            setIsLoading(true)
            try {
              const { loadInstalledPlugins } = await import('../plugins/index.js')
              const plugins = loadInstalledPlugins()
              if (!plugins.length) {
                setMessages((m) => [...m, { role: 'assistant', content: 'No plugins installed. Use /plugin install <owner/repo> to add one.' }])
              } else {
                const lines = plugins.map((p) => {
                  const c = p.entry.components
                  const parts: string[] = []
                  if (c.commands.length) parts.push(`${c.commands.length} cmd`)
                  if (c.agents.length) parts.push(`${c.agents.length} agents`)
                  if (c.skills.length) parts.push(`${c.skills.length} skills`)
                  if (c.hasHooks) parts.push('hooks')
                  return `  ${p.entry.name}  (${p.entry.repo})  [${parts.join(', ')}]`
                })
                setMessages((m) => [...m, { role: 'assistant', content: `Installed plugins:\n${lines.join('\n')}` }])
              }
            } catch (e) {
              setMessages((m) => [...m, { role: 'assistant', content: `✗ ${(e as Error).message}` }])
            } finally {
              setIsLoading(false)
            }
          } else if (cmd.action === 'install') {
            setMessages((m) => [...m, { role: 'assistant', content: `Installing plugin from ${cmd.repo}...` }])
            setIsLoading(true)
            try {
              const { installPlugin } = await import('../plugins/index.js')
              const result = await installPlugin(cmd.repo)
              if (result.ok) {
                await agent.refreshExtensions()
                await refreshCustomCommands(agent.getWorkingDirectory())
                setMessages((m) => [...m, { role: 'assistant', content: `✓ Plugin '${result.name}' installed successfully.` }])
              } else {
                setMessages((m) => [...m, { role: 'assistant', content: `✗ ${result.error}` }])
              }
            } catch (e) {
              setMessages((m) => [...m, { role: 'assistant', content: `✗ ${(e as Error).message}` }])
            } finally {
              setIsLoading(false)
            }
          } else if (cmd.action === 'remove') {
            setIsLoading(true)
            try {
              const { removePlugin } = await import('../plugins/index.js')
              const result = await removePlugin(cmd.name)
              if (result.ok) {
                await agent.refreshExtensions()
                await refreshCustomCommands(agent.getWorkingDirectory())
                setMessages((m) => [...m, { role: 'assistant', content: `✓ Plugin '${result.name}' removed.` }])
              } else {
                setMessages((m) => [...m, { role: 'assistant', content: `✗ ${result.error}` }])
              }
            } catch (e) {
              setMessages((m) => [...m, { role: 'assistant', content: `✗ ${(e as Error).message}` }])
            } finally {
              setIsLoading(false)
            }
          } else if (cmd.action === 'update') {
            setMessages((m) => [...m, { role: 'assistant', content: `Updating plugin '${cmd.name}'...` }])
            setIsLoading(true)
            try {
              const { updatePlugin } = await import('../plugins/index.js')
              const result = await updatePlugin(cmd.name)
              if (result.ok) {
                await agent.refreshExtensions()
                await refreshCustomCommands(agent.getWorkingDirectory())
                setMessages((m) => [...m, { role: 'assistant', content: `✓ Plugin '${result.name}' updated.` }])
              } else {
                setMessages((m) => [...m, { role: 'assistant', content: `✗ ${result.error}` }])
              }
            } catch (e) {
              setMessages((m) => [...m, { role: 'assistant', content: `✗ ${(e as Error).message}` }])
            } finally {
              setIsLoading(false)
            }
          }
          return
        }
        case 'context': {
          const { formatContextBreakdown } = await import('../agent/contextBreakdown.js')
          const breakdown = agent.getContextBreakdown()
          setMessages(m => [...m, { role: 'assistant', content: formatContextBreakdown(breakdown) }])
          return
        }
        case 'features': {
          if (cmd.action === 'error') {
            setMessages(m => [...m, { role: 'assistant', content: `Error: ${cmd.message}` }])
            return
          }

          const flags = loadFeatures()
          if (cmd.action === 'list') {
            const lines = (Object.keys(FEATURES) as FeatureName[])
              .map((flag) => `  ${flags[flag] ? '✓' : '○'} ${flag} — ${FEATURES[flag].description}`)
            setMessages(m => [...m, { role: 'assistant', content: `Experimental features:\n${lines.join('\n')}\n\nUse /features <flag> on|off.` }])
            return
          }

          const flag = cmd.flag as FeatureName
          const value = cmd.action === 'toggle' ? !flags[flag] : cmd.value
          const next = { ...flags, [flag]: value }
          saveFeatures(next)
          setFeatureFlags(next)
          setMessages(m => [...m, { role: 'assistant', content: `Feature ${flag} ${value ? 'enabled' : 'disabled'}.` }])
          return
        }
        case 'browser': {
          if (cmd.action === 'error') {
            setMessages(m => [...m, { role: 'assistant', content: `Error: ${cmd.message}` }])
            return
          }
          try {
            if (cmd.action === 'show' || cmd.action === 'hide') await browserService.setVisible(cmd.action === 'show')
            if (cmd.action === 'close') browserService.closeByUser()
            const note = cmd.action === 'show' ? 'The browser window is open: watch the agent or take over, then keep chatting.\n'
              : cmd.action === 'hide' ? 'The browser is running headless again.\n'
                : cmd.action === 'close' ? 'Browser closed. The agent cannot reopen it until your next message.\n' : ''
            setMessages(m => [...m, { role: 'assistant', content: note + formatBrowserStatus(browserService.status(), agent.browserContextKey, isEnabled('browser', loadFeatures())) }])
          } catch (error) {
            setMessages(m => [...m, { role: 'assistant', content: `Error: ${(error as Error).message}` }])
          }
          return
        }
        case 'goal': {
          const { getGoal, createGoal, setGoal, resumeGoal, updateGoal, buildContinuationPrompt, GOAL_MAX_CONTINUATIONS } = await import('../agent/goal.js')
          if (agent.getObjectiveEpoch() !== acceptedObjectiveEpoch) { handleQueue(text, images); return }
          const goal = getGoal()

          if (cmd.action === 'show') {
            if (!goal) {
              setMessages((m) => [...m, { role: 'assistant', content: 'No goal is currently set. Usage: /goal <objective>' }])
            } else {
              const budgetLine = goal.tokenBudget !== undefined
                ? `\nToken budget: ${goal.tokenBudget}`
                : ''
              const statusLine = goal.status === 'blocked' && goal.blockReason
                ? `blocked (${goal.blockReason})`
                : goal.status
              const maxTurns = goal.maxContinuations ?? GOAL_MAX_CONTINUATIONS
              setMessages((m) => [...m, { role: 'assistant', content: [
                `Goal: ${goal.objective}`,
                `Status: ${statusLine}`,
                `Tokens: ${goal.tokensUsed}${budgetLine}`,
                `Continuations: ${goal.continuations}/${maxTurns}`,
                '',
                goal.status === 'active' ? '/goal pause · /goal edit · /goal clear'
                  : goal.status === 'paused' || goal.status === 'blocked' ? '/goal resume · /goal edit · /goal clear'
                  : goal.status === 'complete' ? '/goal <new objective> · /goal clear'
                  : '/goal clear to start a new goal',
              ].join('\n') }])
            }
            return
          }

          if (cmd.action === 'set') {
            const unfinished = new Set(['active', 'paused', 'blocked', 'budget_limited', 'usage_limited'])
            if (goal && unfinished.has(goal.status)) {
              setMessages((m) => [...m, { role: 'assistant', content: `An unfinished goal already exists: "${goal.objective}" (${goal.status}). Complete or clear it first with /goal clear.` }])
              return
            }
            const maxContinuations = cmd.maxContinuations ?? agent.settings.goal?.maxContinuations
            createGoal(cmd.objective, undefined, maxContinuations)
            const injection = `Execute the following goal: "${cmd.objective}". When every part is achieved, call update_goal with status "complete" and completion_summary that explicitly says the whole goal is done and gives evidence for each part. A separate reviewer using the current model will check the claim; if it rejects completion, continue working. Report each stuck turn once with update_goal status "blocked" and describe the blocker. Three consecutive turns with the same blocker stop the goal.`
            await runWithPrompt(`/goal ${cmd.objective}`, injection, interactionMode, images, acceptedObjectiveEpoch)
            return
          }

          if (cmd.action === 'edit') {
            if (!goal) {
              setMessages((m) => [...m, { role: 'assistant', content: 'No goal to edit. Use /goal <objective> to set one.' }])
            } else {
              setMessages((m) => [...m, { role: 'assistant', content: `Current goal: "${goal.objective}"\nUse /revise <new objective> to correct it and interrupt current work.` }])
            }
            return
          }

          if (cmd.action === 'pause') {
            if (goal?.status !== 'active') {
              setMessages((m) => [...m, { role: 'assistant', content: 'No active goal to pause.' }])
            } else {
              if (goalContinuationTimerRef.current) {
                clearTimeout(goalContinuationTimerRef.current)
                goalContinuationTimerRef.current = null
              }
              updateGoal({ status: 'paused', updatedAt: new Date().toISOString() })
              setQueuedMessages(dropGoalContinuations)
              await saveGoalChange()
              setMessages((m) => [...m, { role: 'assistant', content: `Goal paused: "${goal.objective}"` }])
            }
            return
          }

          if (cmd.action === 'resume') {
            if (!goal) {
              setMessages((m) => [...m, { role: 'assistant', content: 'No goal to resume.' }])
            } else if (goal.status === 'active') {
              setMessages(m => [...m, { role: 'assistant', content: 'Goal is already active.' }])
            } else if (goal.status === 'complete') {
              setMessages((m) => [...m, { role: 'assistant', content: 'Goal is already complete. Use /goal <new objective> to set a new one.' }])
            } else if (goal.status === 'budget_limited' || goal.status === 'usage_limited') {
              setMessages((m) => [...m, { role: 'assistant', content: `Goal is ${goal.status}. Use /goal clear before starting a new goal.` }])
            } else {
              // Enforce the same limits as automatic continuation before resuming.
              const maxTurns = goal.maxContinuations ?? GOAL_MAX_CONTINUATIONS
              if (goal.continuations >= maxTurns) {
                updateGoal({ status: 'budget_limited', updatedAt: new Date().toISOString() })
                setMessages((m) => [...m, { role: 'assistant', content: `⚠ Goal turn limit reached (${goal.continuations}/${maxTurns} turns). Goal paused.` }])
                return
              }
              if (goal.tokenBudget !== undefined && goal.tokensUsed >= goal.tokenBudget) {
                updateGoal({ status: 'budget_limited', updatedAt: new Date().toISOString() })
                setMessages((m) => [...m, { role: 'assistant', content: `⚠ Goal budget limit reached (${goal.tokensUsed}/${goal.tokenBudget} tokens). Goal paused.` }])
                return
              }

              const resumed = resumeGoal()
              const nextTurn = resumed.continuations + 1
              const prompt = buildContinuationPrompt(getGoal() ?? resumed, nextTurn)
              setMessages((m) => [...m, { role: 'assistant', content: `Goal resumed: "${resumed.objective}" (turn ${nextTurn}/${maxTurns})\n\nResuming...` }])
              scheduleGoalContinuation(prompt, acceptedObjectiveEpoch)
            }
            return
          }

          if (cmd.action === 'clear') {
            if (!goal) {
              setMessages((m) => [...m, { role: 'assistant', content: 'No goal to clear.' }])
            } else {
              if (goalContinuationTimerRef.current) {
                clearTimeout(goalContinuationTimerRef.current)
                goalContinuationTimerRef.current = null
              }
              setGoal(null)
              setQueuedMessages(dropGoalContinuations)
              await saveGoalChange()
              setMessages((m) => [...m, { role: 'assistant', content: 'Goal cleared.' }])
            }
            return
          }
          return
        }
        case 'tasks': {
          setMessages(m => [...m, { role: 'assistant', content: agent.formatTasks() }])
          return
        }
        case 'workflows': {
          setActivityOpen(false)
          setWorkflowMonitor({})
          return
        }
        case 'workflow': {
          try {
            if (cmd.action === 'pause') {
              const ok = await agent.workflows.pause(cmd.id)
              setMessages(m => [...m, { role: 'assistant', content: ok ? `Workflow ${cmd.id} paused.` : `Workflow ${cmd.id} is not running.` }])
            } else if (cmd.action === 'resume') {
              const ok = await agent.workflows.resume(cmd.id)
              if (ok) {
                setMessages(m => [...m, { role: 'assistant', content: `Workflow ${cmd.id} resumed.` }])
              } else {
                // Not paused — an interrupted or finished run resumes by relaunching over its journal,
                // so every agent() call it already completed comes back without running again.
                setIsLoading(true)
                try {
                  const handle = await agent.restartWorkflow(cmd.id)
                  const result = await handle.result
                  setMessages(m => [...m, { role: 'assistant', content: `Workflow ${result.runId} ${result.status} (resumed from ${cmd.id}).\n\n${JSON.stringify(result.result, null, 2)}` }])
                } finally { setIsLoading(false) }
              }
            } else if (cmd.action === 'stop') {
              const ok = await agent.workflows.cancel(cmd.id)
              setMessages(m => [...m, { role: 'assistant', content: ok ? `Workflow ${cmd.id} stopping.` : `Workflow ${cmd.id} is not active.` }])
            } else if (cmd.action === 'save') {
              const path = await agent.workflows.save(cmd.id, cmd.name)
              await refreshWorkflowCommands(agent.getWorkingDirectory())
              setMessages(m => [...m, { role: 'assistant', content: `Workflow saved to ${path}` }])
            } else if (cmd.action === 'restart') {
              setIsLoading(true)
              const handle = await agent.restartWorkflow(cmd.id)
              const result = await handle.result
              setMessages(m => [...m, { role: 'assistant', content: `Workflow ${result.runId} ${result.status}.\n\n${JSON.stringify(result.result, null, 2)}` }])
              setIsLoading(false)
            } else if (cmd.action === 'run') {
              setIsLoading(true)
              const handle = await agent.startWorkflow({
                script: await readSavedWorkflow(cmd.name, agent.getWorkingDirectory()),
                name: cmd.name,
                args: cmd.args ? JSON.parse(cmd.args) : {},
              })
              const result = await handle.result
              setMessages(m => [...m, { role: 'assistant', content: `Workflow ${result.runId} ${result.status}.\n\n${JSON.stringify(result.result, null, 2)}` }])
              setIsLoading(false)
            }
          } catch (error) {
            setIsLoading(false)
            setMessages(m => [...m, { role: 'assistant', content: `Workflow error: ${(error as Error).message}` }])
          }
          return
        }
        case 'custom':
          await runWithPrompt(text, cmd.prompt, interactionMode, images, acceptedObjectiveEpoch)
          return
        case 'task': {
          const result = await agent.controlTask(
            cmd.id,
            cmd.action,
            'message' in cmd ? cmd.message : 'evidence' in cmd ? cmd.evidence : undefined,
            'resolution' in cmd ? cmd.resolution : undefined,
          )
          setMessages(m => [...m, { role: 'assistant', content: result }])
          return
        }
        case 'cwd': {
          if (!cmd.path) {
            setMessages(m => [...m, { role: 'assistant', content: `cwd: ${agent.getWorkingDirectory()}` }])
            return
          }
          const { resolve: resolvePath } = await import('path')
          const { statSync } = await import('fs')
          const target = resolvePath(agent.getWorkingDirectory(), cmd.path.replace(/^~/, process.env.HOME ?? ''))
          try {
            const s = statSync(target)
            if (!s.isDirectory()) {
              setMessages(m => [...m, { role: 'assistant', content: `✗ Not a directory: ${target}` }])
              return
            }
          } catch {
            setMessages(m => [...m, { role: 'assistant', content: `✗ Cannot access: ${target}` }])
            return
          }
          try {
            await agent.setWorkingDirectory(target, true)
            currentFolderForChat.current = null
            projectRootRef.current = target
            await refreshWorkflowCommands(target)
            await refreshCustomCommands(target)
            const settings = agent.settings
            setInteractionMode(settings.interaction?.defaultMode ?? DEFAULT_MODE)
            setInterfaceSettings(settings.interface ?? {})
            setVimEnabled(settings.interface?.vim ?? false)
            setTheme(settings.interface?.theme ?? 'dark')
            agent.setLanguage(settings.interface?.language)
            setCurrentLanguage(settings.interface?.language ?? null)
            agent.setPromptRefinerEnabled(settings.promptRefiner?.enabled ?? false)
            setActiveAgent(agent.activeAgent)
            setActiveAgentColor(undefined)
          } catch (error) {
            setMessages(m => [...m, { role: 'assistant', content: `✗ Cannot change directory: ${(error as Error).message}` }])
            return
          }
          setMessages(m => [...m, { role: 'assistant', content: `cwd: ${target}\nModel context restarted. Earlier messages remain visible.` }])
          return
        }
        case 'worktree': {
          const projectRoot = projectRootRef.current
          const { createWorktree, enterWorktree, exitWorktree, listWorktrees, getActiveWorktree } = await import('../agent/worktree.js')
          if (cmd.action === 'create') {
            setIsLoading(true)
            try {
              const info = await createWorktree(projectRoot, sessionId)
              await agent.setWorkingDirectory(info.path)
              await refreshWorkflowCommands(info.path)
              await refreshCustomCommands(info.path)
              setMessages(m => [...m, { role: 'assistant', content: `Worktree "${info.name}" created at ${info.path}\nTool workspace changed to the worktree.` }])
            } catch (e) {
              setMessages(m => [...m, { role: 'assistant', content: `✗ ${(e as Error).message}` }])
            } finally {
              setIsLoading(false)
            }
          } else if (cmd.action === 'enter') {
            if (!cmd.name) {
              setMessages(m => [...m, { role: 'assistant', content: 'Usage: /worktree enter <name>' }])
              return
            }
            setIsLoading(true)
            try {
              const info = await enterWorktree(projectRoot, cmd.name, sessionId)
              await agent.setWorkingDirectory(info.path)
              await refreshWorkflowCommands(info.path)
              await refreshCustomCommands(info.path)
              setMessages(m => [...m, { role: 'assistant', content: `Entered worktree "${info.name}" at ${info.path}` }])
            } catch (e) {
              setMessages(m => [...m, { role: 'assistant', content: `✗ ${(e as Error).message}` }])
            } finally {
              setIsLoading(false)
            }
          } else if (cmd.action === 'exit') {
            setIsLoading(true)
            try {
              const result = await exitWorktree(projectRoot, cmd.keep, sessionId)
              await agent.setWorkingDirectory(projectRoot)
              currentFolderForChat.current = null
              await refreshWorkflowCommands(projectRoot)
              await refreshCustomCommands(projectRoot)
              setMessages(m => [...m, { role: 'assistant', content: result }])
            } catch (e) {
              setMessages(m => [...m, { role: 'assistant', content: `✗ ${(e as Error).message}` }])
            } finally {
              setIsLoading(false)
            }
          } else if (cmd.action === 'list') {
            setIsLoading(true)
            try {
              const worktrees = await listWorktrees(projectRoot)
              if (!worktrees.length) {
                setMessages(m => [...m, { role: 'assistant', content: 'No worktrees found.' }])
              } else {
                const lines = worktrees.map(w => `  ${w.name}  ${w.path}  (${w.isGitWorktree ? 'git' : 'copy'})`)
                setMessages(m => [...m, { role: 'assistant', content: `Worktrees:\n${lines.join('\n')}` }])
              }
            } catch (e) {
              setMessages(m => [...m, { role: 'assistant', content: `✗ ${(e as Error).message}` }])
            } finally {
              setIsLoading(false)
            }
          } else if (cmd.action === 'status') {
            setIsLoading(true)
            try {
              const active = await getActiveWorktree(projectRoot, sessionId)
              if (!active) {
                const content = currentFolderForChat.current === projectRoot && agent.settings.git?.worktree === 'ask'
                  ? 'Using the current folder for this chat. Use /worktree create to isolate future requests.'
                  : 'No active worktree.'
                setMessages(m => [...m, { role: 'assistant', content }])
              } else {
                setMessages(m => [...m, { role: 'assistant', content: `Active worktree: "${active.name}"\nPath: ${active.path}\nCreated: ${active.createdAt}` }])
              }
            } catch (e) {
              setMessages(m => [...m, { role: 'assistant', content: `✗ ${(e as Error).message}` }])
            } finally {
              setIsLoading(false)
            }
          }
          return
        }
        case 'unknown':
          setMessages((m) => [...m, { role: 'assistant', content: cmd.input }])
          return
      }
    }

    void appendInputHistory(text).catch(() => {})

    // Shell execution with !
    if (text.trimStart().startsWith('!')) {
      const shellCmd = text.trimStart().slice(1).trim()
      if (!shellCmd) return
      setMessages((m) => [...m, { role: 'user', content: text }])
      setIsLoading(true)
      setStreamRole('terminal')
      setStreamText('')
      let output = ''
      try {
        const proc = execa(defaultShell(), shellCommandArgs(shellCmd), { cwd: agent.getWorkingDirectory(), reject: false, windowsVerbatimArguments: isWindows })
        shellProcRef.current = proc
        const flush = (chunk: string) => {
          output += chunk
          setStreamText(output)
        }
        proc.stdout?.on('data', (d: Buffer) => flush(d.toString()))
        proc.stderr?.on('data', (d: Buffer) => flush(d.toString()))
        const result = await proc
        shellProcRef.current = null
        const exitInfo = result.exitCode !== 0 ? `\n[exited with code ${result.exitCode}]` : ''
        setMessages((m) => [...m, { role: 'terminal', content: (output || '(no output)') + exitInfo }])
      } catch (e) {
        shellProcRef.current = null
        setMessages((m) => [...m, { role: 'terminal', content: `Error: ${(e as Error).message}` }])
      }
      setStreamText('')
      setStreamRole('assistant')
      setIsLoading(false)
      return
    }

    await runWithPrompt(text, text, interactionMode, images, acceptedObjectiveEpoch)
  }, [agent, alternateScreen, scheduleGoalContinuation, isLoading, onExit, setupIgnoreFile, runWithPrompt, runAgent, runBtw, interactionMode, focusedSubagent, handleQueue, sessionId, language, cancelConfirmations, cancelQueuedSubmit, planApprovalState])

  // Keep ref in sync so the init effect always calls the latest handleSubmit
  handleSubmitRef.current = handleSubmit

  const restartWorkflowFromUi = useCallback(async (runId: string) => {
    setActivityOpen(false)
    setWorkflowMonitor(null)
    try {
      const handle = await agent.restartWorkflow(runId)
      const result = await handle.result
      setMessages(messages => [...messages, { role: 'assistant', content: `Workflow ${result.runId} ${result.status}.\n\n${JSON.stringify(result.result, null, 2)}` }])
    } catch (error) {
      setMessages(messages => [...messages, { role: 'assistant', content: `Workflow error: ${(error as Error).message}` }])
    }
  }, [agent])

  const saveWorkflowFromUi = useCallback(async (runId: string, name: string) => {
    const path = await agent.workflows.save(runId, name)
    await refreshWorkflowCommands(agent.getWorkingDirectory())
    return path
  }, [agent])

  const shellPopup = toolPermissionState?.request.toolName === 'shell' &&
    ['permission', 'agent_config', 'risk'].includes(toolPermissionState.request.reason) &&
    typeof (toolPermissionState.request.args as { command?: unknown }).command === 'string' &&
    !btw && !showModelSelector && !showEffortSelector && !askUserState && !workflowMonitor &&
    !showMobileQR && !diffDialog && !agentsOpen && !panel && !mcpElicitationState && !planApprovalState && !confirmState
  const permissionFocused = shellPopup && permissionView !== 'compact'
  const anotherPromptActive = Boolean(btw || showModelSelector || showEffortSelector || askUserState || toolPermissionState || planApprovalState || confirmState)
  const chatActions = !anotherPromptActive && !diffDialog
  const sidebarAvailable = chatRail > 0 && chatActions && !mcpElicitationState && !activityOpen &&
    !searchingTranscript && !focusedSubagent && !agentsOpen && !showMobileQR && !workflowMonitor && !panel
  const sidebarFocused = sidebarAvailable && chatsFocused
  useLayoutEffect(() => {
    if (!sidebarAvailable) setChatsFocused(false)
  }, [sidebarAvailable])
  const openChats = () => chatRail ? setChatsFocused(true) : setAgentsOpen(true)
  const showMcpElicitationPrompt = Boolean(mcpElicitationState && !anotherPromptActive)
  useLayoutEffect(() => {
    if (!showMcpElicitationPrompt) return
    return bindMcpElicitationInput(internal_eventEmitter, mcpElicitationInputRef)
  }, [internal_eventEmitter, showMcpElicitationPrompt])
  const suspendCoveredScreen = anotherPromptActive && !shellPopup
  // Suspend the previous screen before the incoming prompt registers its layout effects.
  useInsertionEffect(() => {
    if (!suspendCoveredScreen) return
    return suspendInputListeners(internal_eventEmitter)
  }, [suspendCoveredScreen, internal_eventEmitter])
  useInput((_input, key, event) => {
    if (!sidebarFocused && key.escape && changesExpanded && !inputHasDraft && !suggestionsOpen && !isLoading) {
      event.stopImmediatePropagation()
      setChangesExpanded(false)
    }
  }, { isActive: !anotherPromptActive && !activityOpen && !searchingTranscript && !diffDialog && !agentsOpen && !panel })

  const mcpElicitationPrompt = mcpElicitationState ? (
    <Activity mode={showMcpElicitationPrompt ? 'visible' : 'hidden'}>
      <McpElicitationPrompt
        requestId={mcpElicitationState.id}
        request={mcpElicitationState.request}
        onAccept={(content) => mcpElicitationState.resolve({ action: 'accept', content })}
        onDecline={() => mcpElicitationState.resolve({ action: 'decline' })}
        onCancel={() => mcpElicitationState.resolve({ action: 'cancel' })}
        active={showMcpElicitationPrompt}
        inputHandlerRef={mcpElicitationInputRef}
      />
    </Activity>
  ) : null
  const modelPicker = showModelSelector && (
    <ModelSelector
      currentModel={agent.model}
      initialFocus={modelFocus}
      models={availableModels}
      descriptions={modelDescriptions}
      getContextLimit={model => agent.getKnownModelContextLimit(model)}
      acceptsImages={model => agent.modelAcceptsImages(model)}
      onResearch={model => {
        setModelFocus(model)
        setShowModelSelector(false)
        setConfirmState({
          message: `Look up "${model}"? This sends the ID to DuckDuckGo and your provider. It may cost tokens outside the chat total.`,
          resolve: async approved => {
            if (!approved) { setShowModelSelector(true); return }
            setIsLoading(true)
            try {
              const result = await agent.generateDescriptions([model])
              const description = Object.hasOwn(result, model) ? result[model] : undefined
              setModelDescriptions(previous => ({ ...previous, [model]: description || 'No verified description found' }))
            } catch {
              setModelDescriptions(previous => ({ ...previous, [model]: 'Lookup failed. Reopen /model to retry.' }))
            } finally {
              setIsLoading(false)
              setShowModelSelector(true)
            }
          },
        })
      }}
      onSelect={model => {
        agent.setModel(model)
        setMessages(prev => [...prev, { role: 'assistant', content: `Model switched to ${model}` }])
        setShowModelSelector(false)
      }}
      onCancel={() => setShowModelSelector(false)}
    />
  )
  const priorityPrompt = (anotherPromptActive || showMcpElicitationPrompt) && <>
    {mcpElicitationPrompt}
    {btw ? (
    <BtwSideQuestion btw={btw} theme={theme} onDismiss={() => { btwAbortRef.current?.abort(); setBtw(null) }} />
  ) : showModelSelector ? modelPicker : showEffortSelector ? (
    <EffortSelector
      currentLevel={agent.effortLevel}
      onSelect={(level) => {
        const EFFORT_DESCRIPTIONS: Record<string, string> = {
          low: 'Quick, straightforward responses',
          high: 'Comprehensive responses with extensive thinking',
          max: 'Maximum reasoning depth (best with deepseek-reasoner)',
        }
        agent.setEffortLevel(level)
        setMessages((prev) => [...prev, { role: 'assistant', content: `Effort: ${level} — ${EFFORT_DESCRIPTIONS[level]}` }])
        setShowEffortSelector(false)
      }}
      onCancel={() => setShowEffortSelector(false)}
    />
  ) : askUserState ? (
    <AskUserQuestionsPrompt
      questions={askUserState.questions}
      onSubmit={(answers) => askUserState.resolve(answers)}
      onCancel={() => askUserState.resolve(null)}
    />
  ) : toolPermissionState ? (
    <ToolPermissionPrompt
      request={toolPermissionState.request}
      onDecide={handleToolPermission}
    />
  ) : planApprovalState ? (
    <PlanApprovalPrompt
      planContent={planApprovalState.planContent}
      planSummary={planApprovalState.summary}
      theme={theme}
      onDecide={handlePlanDecision}
    />
  ) : confirmState ? (
    <ConfirmPrompt
      request={confirmState}
      onConfirm={handleConfirm}
    />
  ) : null}
  </>

  if (workflowMonitor) {
    return (
      <ThemeProvider value={theme}>
        <Activity mode={priorityPrompt ? 'hidden' : 'visible'}>
          <WorkflowMonitor
            runs={workflowRuns}
            agents={subagentsRef.current.agents}
            initialRunId={workflowMonitor.runId}
            theme={theme}
            onClose={() => setWorkflowMonitor(null)}
            onPause={runId => agent.workflows.pause(runId)}
            onResume={runId => agent.workflows.resume(runId)}
            onStop={runId => agent.workflows.cancel(runId)}
            onRestart={restartWorkflowFromUi}
            onSave={saveWorkflowFromUi}
            canControlWorkflow={canControlWorkflow}
          />
        </Activity>
        {priorityPrompt}
      </ThemeProvider>
    )
  }

  if (showMobileQR) {
    return (
      <ThemeProvider value={theme}>
        <Activity mode={priorityPrompt ? 'hidden' : 'visible'}>
          <MobileQRCode onClose={() => setShowMobileQR(false)} theme={theme} />
        </Activity>
        {priorityPrompt}
      </ThemeProvider>
    )
  }

  if (diffDialog && (!alternateScreen || priorityPrompt)) {
    return (
      <ThemeProvider value={theme}>
        <Activity mode={priorityPrompt ? 'hidden' : 'visible'}>
          <DiffDialog {...diffDialog} theme={theme} onClose={() => setDiffDialog(null)} />
        </Activity>
        {priorityPrompt}
      </ThemeProvider>
    )
  }

  const pendingChatInput = () => queueRef.current.length || scheduledQueuedInputRef.current
    ? 'Finish the current turn'
    : inputHasDraft || composerMemory.current.current?.cursor.text || composerMemory.current.current?.images.length || composerMemory.current.saved
      ? 'Finish your draft first' : undefined

  const switchChat = async (session: SessionData | null) => {
    if (!onSwitchSession || switchingRef.current || pendingChatInput()) return
    switchingRef.current = true
    try {
      const next = onSwitchSession(session, projectRootRef.current)
      if (next && typeof next.then === 'function') {
        setSwitching(true)
        await next
      }
    } catch (error) {
      setAgentsOpen(false)
      setChatsFocused(false)
      const message = previewLine((error as Error).message)
      if (restoreFailure) setRestoreFailure(message)
      else setMessages(items => [...items, { role: 'assistant', content: `Could not open chat. ${message} Your current chat is still open.` }])
    } finally {
      switchingRef.current = false
      setSwitching(false)
    }
  }

  if (switching || restoring) return <Text dimColor>Opening chat…</Text>
  if (restoreFailure) return <SessionFailure message={restoreFailure} onNew={onSwitchSession ? () => void switchChat(null) : undefined} onExit={onExit} />

  if (agentsOpen) {
    const now = new Date().toISOString()
    const live: SessionData = {
      id: sessionId ?? 'current',
      title: sessionTitleRef.current ?? undefined,
      createdAt: initialSession?.createdAt ?? now,
      updatedAt: now,
      cwd: projectRootRef.current,
      model: agent.model,
      provider: agent.provider,
      language: currentLanguage,
      activeAgent: agent.activeAgent,
      agentMessages: [],
      uiMessages: messages,
      filesModified: [],
    }
    const status = liveStatus({
      loading: isLoading,
      waitingOnUser: Boolean(toolPermissionState || askUserState || mcpElicitationState || planApprovalState || confirmState),
      subagents: subagentsRef.current.agents.map(subagent => subagent.status),
    })
    return (
      <ThemeProvider value={theme}>
        <Activity mode={priorityPrompt ? 'hidden' : 'visible'}>
          <AgentsOverview
            current={{ session: live, status }}
            blocked={pendingChatInput()}
            listSaved={() => listSessions()}
            theme={theme}
            onClose={() => setAgentsOpen(false)}
            onOpen={session => void switchChat(session)}
            onNew={() => void switchChat(null)}
            onRename={async (session, title) => {
              if (session.id === sessionId) {
                sessionTitleRef.current = title
                titleRequestedRef.current = true
              }
              await updateSessionTitle(session.id, title, session.cwd)
            }}
            onDelete={session => deleteSession(session)}
          />
        </Activity>
        {priorityPrompt}
      </ThemeProvider>
    )
  }

  if (panel === 'permissions' || panel === 'help') {
    return (
      <ThemeProvider value={theme}>
        <Activity mode={priorityPrompt ? 'hidden' : 'visible'}>
          {panel === 'help' ? <CommandHelp
            onClose={() => setPanel(null)}
            onInsert={command => {
              const text = command + ' '
              const memory = composerMemory.current
              if (!memory.current?.cursor.text && !memory.current?.images.length) {
                memory.current = { cursor: Cursor.fromText(text, windowColumns, text.length), images: [], texts: [] }
              }
              setPanel(null)
            }}
          /> : <PermissionMenu
            info={{ ...agent.getPermissionsInfo(), mode: interactionMode }}
            onClose={() => setPanel(null)}
            onConfig={() => setPanel('rules')}
            onMode={mode => {
              if (mode === 'plan' && interactionMode !== 'plan') planReturnModeRef.current = interactionMode === 'auto' ? 'auto' : 'build'
              setInteractionMode(mode)
              setPanel(null)
            }}
          />}
        </Activity>
        {priorityPrompt}
      </ThemeProvider>
    )
  }

  if (panel === 'config' || panel === 'rules') {
    return (
      <ThemeProvider value={theme}>
        <Activity mode={priorityPrompt ? 'hidden' : 'visible'}>
          <ConfigMenu
            initialCategory={panel === 'rules' ? 'permissions' : undefined}
            cwd={agent.getWorkingDirectory()}
            onClearMemory={async () => {
              const memory = agent.orchestrator.memory
              if (!memory.isEnabled()) throw new Error('Memory is disabled')
              await memory.clear()
            }}
            currentTheme={theme}
            currentLanguage={currentLanguage}
            enchantEnabled={agent.promptRefinerEnabled}
            onThemeSelect={(nextTheme) => { setTheme(nextTheme); onThemeChange?.(nextTheme) }}
            onLanguageSet={(nextLanguage) => { agent.setLanguage(nextLanguage); setCurrentLanguage(nextLanguage) }}
            onEnchantToggle={(enabled) => agent.setPromptRefinerEnabled(enabled)}
            onSettingsChanged={async (settings, latestSnapshot) => {
              await agent.applySettings(settings)
              setInterfaceSettings(settings.interface ?? {})
              setStatusLineTrusted(getTrustedUserStatusLineConfig(latestSnapshot.levels.user.data) !== undefined)
              const nextTheme = settings.interface?.theme
              if (nextTheme) { setTheme(nextTheme); onThemeChange?.(nextTheme) }
              agent.setLanguage(settings.interface?.language)
              setCurrentLanguage(settings.interface?.language ?? null)
              if (settings.interface?.vim !== undefined) setVimEnabled(settings.interface.vim)
            }}
            onTestConnection={() => agent.getAvailableModels()}
            onActivateProviderProfile={activateProviderProfile}
            onTestProviderProfile={profile => agent.testProviderConfig(profile, agent.settings.provider?.timeoutMs ?? 10_000)}
            onPreviewRefiner={async (prompt) => {
              const preview = await agent.previewPromptRefiner(prompt)
              if (preview.status === 'skip') return `SKIP · original preserved: ${preview.original}`
              if (preview.status === 'error') return `Error · ${preview.error}`
              return `Refined · ${preview.refined}`
            }}
            onClearApprovals={() => agent.clearSessionApprovals()}
            onPermissionsHelp={() => {
              const info = agent.getPermissionsInfo()
              return `${info.mode} · allow ${info.permissions?.allow?.length ?? 0} · deny ${info.permissions?.deny?.length ?? 0} · session ${info.sessionApproved.length}`
            }}
            onClose={() => setPanel(null)}
            onThemeChange={onThemeChange}
          />
        </Activity>
        {priorityPrompt}
      </ThemeProvider>
    )
  }

  const shellPrompt = shellPopup && toolPermissionState ? (
    <ShellPermission key={permissionId} request={toolPermissionState.request} cwd={agent.getWorkingDirectory()}
      columns={termColumns} rows={termRows} fullscreen={alternateScreen} view={permissionView}
      setView={setPermissionView} onDecide={handleToolPermission} />
  ) : null
  const overlayReview = alternateScreen && permissionView === 'review'
  const largerPromptActive = Boolean(showModelSelector || showEffortSelector || askUserState || toolPermissionState || planApprovalState || confirmState || mcpElicitationState)
  const activityCount = countActiveActivities(subagentsRef.current.agents, activeWorkflowRuns)
  const activityAvailable = hasActivityToOpen(subagentsRef.current.agents, activeWorkflowRuns)
  const focusedAgent = focusedSubagent ? subagentsRef.current.agents.find(a => a.id === focusedSubagent.id) ?? null : null
  const bindings = resolveKeybindings(interfaceSettings.keybindings ?? initialSettings?.keybindings)
  const visibleMessages = focusedSubagent ? (focusedAgent?.messages ?? [])
    : interfaceSettings.showThoughts === false ? messages.filter(message => message.role !== 'thinking') : messages
  const userQueue = dropGoalContinuations(queuedMessages)
  const chatStatus = liveStatus({
    loading: isLoading,
    waitingOnUser: Boolean(toolPermissionState || askUserState || mcpElicitationState || planApprovalState || confirmState),
    subagents: subagentsRef.current.agents.map(subagent => subagent.status),
  })
  const switchBlock = () => !sidebarAvailable ? 'Return to chat first'
    : chatStatus !== 'ready' || queuedMessages.length ? 'Finish the current turn'
    : pendingChatInput()
  const emptySessionActive = !focusedSubagent && !isLoading && !streamText && !thinkingText && !toolStatus && !btw && queuedMessages.length === 0 && !largerPromptActive

  // Fullscreen has no native scrollback: the root is pinned to exactly termRows
  // and the transcript lives in a ScrollBox that keeps itself pinned to the
  // bottom as content grows. Outside fullscreen the terminal scrolls for us, so
  // the transcript stays a plain Box and grows past the viewport as before.
  const TranscriptArea = alternateScreen ? ScrollBox : Box
  const transcriptProps = alternateScreen
    ? { stickyScroll: true, flexDirection: 'column' as const, width: '100%', ref: transcriptRef }
    : {}

  return (
    <ThemeProvider value={theme}>
    <Box flexDirection="row" width="100%" height={alternateScreen ? termRows : undefined}>
    {(!diffDialog || diffWidth > 0) && <>
    {chatRail > 0 && onSwitchSession && (
      <ConversationSidebar width={chatRail} rows={termRows} currentId={sessionId ?? 'current'}
        title={sessionTitleRef.current || messages.find(message => message.role === 'user')?.content}
        cwd={projectRootRef.current} status={chatStatus} focused={sidebarFocused} blocked={switchBlock}
        onBlur={() => setChatsFocused(false)} onAll={() => setAgentsOpen(true)} onSwitch={switchChat} />
    )}
    <TerminalSizeContext.Provider value={chatSize}>
    <Box flexDirection="column" width={chatRail || diffWidth ? termColumns : '100%'} height={alternateScreen ? termRows : undefined}
      onClick={sidebarFocused ? () => setChatsFocused(false) : undefined}>
      <Box flexDirection="row" flexGrow={1}>
      <TranscriptArea flexGrow={1} {...transcriptProps}>
        <Box flexDirection="column" flexGrow={alternateScreen ? 1 : 0}>
          <MessageList
            cwd={agent.getWorkingDirectory()}
            columns={termColumns}
            actionsFocusable={!diffDialog && !sidebarFocused && !inputHasDraft && !largerPromptActive && !activityOpen}
            messages={visibleMessages}
            sessionTitle={sessionTitleRef.current}
            changesExpanded={changesExpanded}
            onChangesExpandedChange={setChangesExpanded}
            onCopyReply={async content => {
              const raw = await setClipboard(content)
              if (raw) process.stdout.write(raw)
            }}
            onOpenFile={workspaceTrusted ? async path => {
              try {
                const editor = process.env.VISUAL || process.env.EDITOR
                if (!editor) throw new Error('Set $VISUAL or $EDITOR to open a file.')
                const root = realpathSync(agent.getWorkingDirectory())
                const target = realpathSync(resolve(root, path))
                const local = relative(root, target)
                if (local.startsWith('..') || isAbsolute(local)) throw new Error('File outside this workspace.')
                await withInkPaused(() => execa(editor, [target], { stdio: 'inherit' }).then(() => undefined))
              } catch (error) {
                setMessages(m => [...m, { role: 'assistant', content: 'Editor error: ' + (error as Error).message }])
              }
            } : undefined}
            streamText={focusedSubagent ? '' : streamText}
            assistantWorking={!focusedSubagent && isLoading && turnStartedAtRef.current !== null}
            reducedMotion={interfaceSettings.reducedMotion === true}
            thinkingText={focusedSubagent ? '' : (interfaceSettings.showThoughts === false ? '' : thinkingText)}
            streamRole={streamRole}
            liveTool={focusedSubagent ? null : toolStatus}
            approvalFor={toolPermissionState?.request.toolName}
            theme={theme}
            activeAgent={focusedSubagent ? (focusedSubagent.agentName ?? 'subagent') : activeAgent}
            headerAgent={focusedSubagent ? '@' + (focusedSubagent.agentName ?? 'subagent') : headerAgent}
            showToolCalls={interfaceSettings.showToolCalls}
            showDiffs={interfaceSettings.showDiffs}
            showWordDiff={featureFlags.wordDiff}
            density={interfaceSettings.density}
            onOpenDiff={(diff) => setDiffDialog(diff)}
            fullMode={fullMode}
            thinkingStartedAt={thinkingStartedAtRef.current}
          />
          {alternateScreen && messages.length === 0 && (
            <EmptySessionScreen
              active={emptySessionActive && !suggestionsOpen}
              mode={interactionMode}
              modeKey={bindings.cycleMode[0]}
              onResumeLast={lastSession && onSwitchSession && chatStatus === 'ready' && !pendingChatInput() ? () => void switchChat(lastSession) : undefined}
              draftActive={inputHasDraft}
              reducedMotion={interfaceSettings.reducedMotion === true}
              columns={termColumns}
              rows={termRows}
              theme={theme}
            />
          )}
          {focusedSubagent && focusedAgent && (focusedAgent.status === 'running' || focusedAgent.status === 'queued' || focusedAgent.status === 'blocked') && (
            <Text color={colors.textDim}>
              {`  ◌ ${focusedAgent.lastToolInfo ? `⚙ ${focusedAgent.lastToolInfo} · ` : ''}${focusedAgent.toolCount} tools${focusedAgent.tokens != null ? ` · ↓ ${focusedAgent.tokens >= 1000 ? `${(focusedAgent.tokens / 1000).toFixed(1)}k` : focusedAgent.tokens} tok` : ''}`}
            </Text>
          )}
          {btw && <BtwSideQuestion btw={btw} theme={theme} onDismiss={() => { btwAbortRef.current?.abort(); setBtw(null) }} />}
        </Box>
      </TranscriptArea>
      {alternateScreen && !diffDialog && (
        <Scrollbar
          target={transcriptRef}
          revision={`${messages.length}:${streamText.length}:${thinkingText.length}:${toolCallCount}:${queuedMessages.length}`}
        />
      )}
      </Box>

      {/* Footer */}
      <Box flexDirection="column" flexShrink={0}>
        {alternateScreen && !diffDialog && !largerPromptActive && <FollowTranscript target={transcriptRef} count={visibleMessages.length} shortcut={bindings.followTranscript[0]} />}
        {!focusedSubagent && isLoading && !largerPromptActive && (
          <LoadingSpinner toolCallCount={toolCallCount} phase={agentPhase} activeTool={toolStatus && !toolStatus.done ? toolStatus.name : null}
            reducedMotion={interfaceSettings.reducedMotion} abortKey={bindings.abort[0]} startedAt={turnStartedAtRef.current} />
        )}
        {!focusedSubagent && (!largerPromptActive || termRows >= 24) && <TodoPanel />}
        {searchingTranscript && !diffDialog && !largerPromptActive && !btw && <TranscriptSearch messages={visibleMessages} onClose={() => setSearchingTranscript(false)} />}
        {mcpElicitationPrompt}
        {!overlayReview && shellPrompt}
        {btw ? (
          <Text dimColor>{isLoading ? 'The main agent is still working.' : 'Side question active.'}</Text>
        ) : showModelSelector ? modelPicker : showEffortSelector ? (
          <EffortSelector
            currentLevel={agent.effortLevel}
            onSelect={(level) => {
              const EFFORT_DESCRIPTIONS: Record<string, string> = {
                low: 'Quick, straightforward responses',
                high: 'Comprehensive responses with extensive thinking',
                max: 'Maximum reasoning depth (best with deepseek-reasoner)',
              }
              agent.setEffortLevel(level)
              setMessages((prev) => [...prev, { role: 'assistant', content: `Effort: ${level} — ${EFFORT_DESCRIPTIONS[level]}` }])
              setShowEffortSelector(false)
            }}
            onCancel={() => setShowEffortSelector(false)}
          />
        ) : askUserState ? (
          <AskUserQuestionsPrompt
            questions={askUserState.questions}
            onSubmit={(answers) => askUserState.resolve(answers)}
            onCancel={() => askUserState.resolve(null)}
          />
        ) : toolPermissionState && !shellPopup ? (
          <ToolPermissionPrompt
            request={toolPermissionState.request}
            onDecide={handleToolPermission}
          />
        ) : planApprovalState ? (
          <PlanApprovalPrompt
            planContent={planApprovalState.planContent}
            planSummary={planApprovalState.summary}
            theme={theme}
            onDecide={handlePlanDecision}
          />
        ) : confirmState ? (
          <ConfirmPrompt
            request={confirmState}
            onConfirm={handleConfirm}
          />
        ) : !mcpElicitationState ? (
          <InputBox
            onSubmit={handleSubmit}
            isLoading={isLoading}
            toolCallCount={toolCallCount}
            onAbort={handleAbort}
            onSearchTranscript={shellPopup ? undefined : () => setSearchingTranscript(true)}
            onFollowTranscript={() => transcriptRef.current?.scrollToBottom()}
            memory={composerMemory.current}
            queue={focusedSubagent ? [] : userQueue}
            onTakeQueued={takeQueuedMessage}
            onQueue={focusedSubagent ? (t, queuedImages) => void handleSubmit(t, queuedImages) : handleQueue}
            phase={agentPhase}
            contextPct={contextPct}
            agentLabel={focusedSubagent ? '@' + (focusedSubagent.agentName ?? 'subagent') : (activeAgent ?? 'deepseek')}
            agentColor={activeAgentColor}
            interactionMode={interactionMode}
            onModeChange={shellPopup ? undefined : handleModeChange}
            sessionId={sessionId}
            vimEnabled={vimEnabled}
            workingDirectory={agent.getWorkingDirectory()}
            fuzzyFileSearch={featureFlags.fuzzyFileSearch}
            activityAvailable={!shellPopup && activityAvailable}
            onActivityOpen={() => setActivityOpen(true)}
            onAgentsOpen={shellPopup || focusedSubagent || !onSwitchSession ? undefined : openChats}
            isActive={!diffDialog && !sidebarFocused && !activityOpen && !searchingTranscript && !permissionFocused}
            suppressSuggestions={Boolean(shellPopup)}
            commandMenuOpenRequest={commandMenuOpenRequest}
            shortcutRequest={shortcutRequest}
            commandMenuCloseRequest={commandMenuCloseRequest}
            onSuggestionsOpenChange={setSuggestionsOpen}
            onLatestDiff={openLatestDiff}
            onExit={onExit}
            placeholderOverride={focusedSubagent ? `Message @${focusedSubagent.agentName ?? 'subagent'}…` : undefined}
            keybindings={interfaceSettings.keybindings ?? initialSettings?.keybindings}
            suggestedReply={suggestedReply}
            onSuggestedReplyDismiss={() => {
              suggestedReplyGenerationRef.current++
              setSuggestedReply(undefined)
            }}
            onDraftChange={setInputHasDraft}
          />
        ) : null}
        {fullMode && <FullModeBar theme={theme} />}
        <StatusBar
          onModeChange={chatActions && !isLoading ? () => setPanel('permissions') : undefined}
          onModelOpen={chatActions && !isLoading ? () => void handleSubmit('/model') : undefined}
          onContextOpen={chatActions && !isLoading ? () => void handleSubmit('/context') : undefined}
          onChangesCollapse={changesExpanded && chatActions && !inputHasDraft && !isLoading ? () => setChangesExpanded(false) : undefined}
          onBranchOpen={chatActions && !isLoading && workspaceTrusted ? async () => {
            const result = await execa('git', ['--no-optional-locks', 'status', '--short', '--branch'], {
              cwd: agent.getWorkingDirectory(), reject: false, env: { GIT_TERMINAL_PROMPT: '0' },
            })
            setMessages(prev => [...prev, { role: 'terminal', content: result.stdout || result.stderr || 'No Git status available.' }])
          } : undefined}
          onCommandsOpen={chatActions && !inputHasDraft ? () => openCommands(n => n + 1) : undefined}
          onShortcutsOpen={chatActions && !inputHasDraft && !isLoading && !vimEnabled ? () => openShortcuts(n => n + 1) : undefined}
          onSuggestionsClose={() => closeCommands(n => n + 1)}
          suggestionsOpen={suggestionsOpen}
          onPermissionFocus={shellPopup ? () => setPermissionView(permissionFocused ? 'compact' : 'review') : undefined}
          permissionFocused={permissionFocused}
          onActivityOpen={activityAvailable && chatActions ? () => setActivityOpen(true) : undefined}
          onAgentsOpen={!chatRail && !inputHasDraft && chatActions && onSwitchSession && !focusedSubagent ? openChats : undefined}
          cwd={agent.getWorkingDirectory()} tokenCount={tokenCount} model={agent.model} activeAgent={activeAgent} provider={agent.provider} contextPct={contextPct} interactionMode={interactionMode} theme={theme} items={interfaceSettings.statusBar} narrowPriority={interfaceSettings.narrowPriority} compactBadge={compactBadge} activityCount={activityCount} agentsHint={Boolean(onSwitchSession) && !focusedSubagent} browser={browserStatus} />
      </Box>
        {(activityOpen || !alternateScreen || taskDecorations.size > 0) && !diffDialog && !btw && !showModelSelector && !showEffortSelector && !askUserState && !toolPermissionState && !planApprovalState && !confirmState && !mcpElicitationState && (
          <Box flexDirection="column" {...(activityOpen && alternateScreen ? { position: 'absolute', width: '100%', height: '100%', top: 0, left: 0, opaque: true } : {})}>
          <ActivityFooter
            viewport={alternateScreen ? { columns: termColumns, rows: termRows, cwd: agent.getWorkingDirectory() } : undefined}
            agents={subagentsRef.current.agents}
            workflows={activeWorkflowRuns}
            open={activityOpen}
            onClose={() => setActivityOpen(false)}
            onOpenWorkflow={runId => { setActivityOpen(false); setWorkflowMonitor({ runId }) }}
            onOpenSubagent={(id) => {
              setActivityOpen(false)
              setFocusedSubagent(resolveActivityFocus({ kind: 'subagent', id }, subagentsRef.current.agents))
            }}
            onSelectMain={() => { setFocusedSubagent(null); setActivityOpen(false) }}
            onTaskAction={(taskId, action) => agent.controlTask(taskId, action)}
            onWorkflowAction={(runId, action) => runWorkflowFooterAction(agent.workflows, runId, action)}
            canControlWorkflow={canControlWorkflow}
            taskDecorations={taskDecorations}
            theme={theme}
            mainLabel={activeAgent ?? 'main'}
          />
          </Box>
        )}
      {overlayReview && shellPrompt}
    </Box>
    </TerminalSizeContext.Provider>
    {/* A click behind the review returns to chat without firing the covered action. */}
    {diffDialog && <Box position="absolute" left={0} top={0} width={windowColumns - diffWidth}
      height={termRows} onClick={() => setDiffDialog(null)} />}
    </>}
    {diffDialog && (
      <Box width={diffWidth || windowColumns} height={termRows} flexShrink={0} flexDirection="column"
        borderStyle={diffWidth ? 'single' : undefined} borderColor={colors.rule}
        borderTop={false} borderRight={false} borderBottom={false}>
        <TerminalSizeContext.Provider value={{ columns: diffWidth ? diffWidth - 1 : windowColumns, rows: termRows }}>
          <DiffDialog {...diffDialog} theme={theme} onClose={() => setDiffDialog(null)}
            split={diffWidth > 0}
            onToggleSize={canSplit ? () => setDiffDialog({ ...diffDialog, expanded: !diffDialog.expanded }) : undefined} />
        </TerminalSizeContext.Provider>
      </Box>
    )}
    </Box>
    </ThemeProvider>
  )
}

function ConfirmPrompt({ request, onConfirm }: { request: ConfirmState; onConfirm: (answer: ConfirmAnswer) => void }) {
  const colors = useThemeColors()
  useInput((input: string, key: Key) => {
    if (key.isPasted) return
    if (key.escape || (key.ctrl && input === 'c')) { onConfirm(null); return }
    if (key.ctrl || key.meta) return
    if (input.toLowerCase() === 'y') onConfirm(true)
    else if (input.toLowerCase() === 'n') onConfirm(false)
    else if (input.toLowerCase() === 'c' && request.useCurrentForChat) onConfirm('chat')
  })

  const worktree = request.kind === 'worktree'
  const optional = request.kind === 'ignore'
  const actions: [string, ConfirmAnswer][] = worktree
    ? [['[y] isolate', true], ['[n] current folder once', false], ['[c] current for chat', 'chat'], ['[Esc] cancel', null]]
    : [[optional ? '[y] write file' : '[y] confirm', true], [optional ? '[n/Esc] skip' : '[n/Esc] cancel', false]]
  return (
    <Box flexDirection="column" marginY={1}>
      <Box border borderStyle="rounded" borderColor={colors.rule} paddingX={1}>
        <Text color={worktree || optional ? colors.text : colors.warning}>{request.message}</Text>
      </Box>
      <Box paddingX={2} gap={2} flexWrap="wrap">
        {actions.map(([label, answer]) => (
          <ActionBox key={label} onClick={event => { if (!event.cellIsBlank) onConfirm(answer) }}>
            <Text color={colors.primary}>{label}</Text>
          </ActionBox>
        ))}
      </Box>
    </Box>
  )
}

function requiresOneCallRiskApproval(request: ToolPermissionRequest): boolean {
  if (request.reason !== 'risk') return false
  return ['write_file', 'edit_file', 'patch_file'].includes(request.toolName) ||
    request.toolName === 'browser' && browserActionKind(request.args as Record<string, unknown>) === 'type'
}

/** Explanation shown for a tool permission request. */
export function toolPermissionReason(request: ToolPermissionRequest): string {
  if (request.reason === 'outside_workspace') {
    return `This action accesses a directory outside the project.${request.riskDescription ? ` ${request.riskDescription}` : ''}`
  }
  if (requiresOneCallRiskApproval(request)) {
    const detail = request.riskDescription ?? (request.toolName === 'browser'
      ? 'This sends text or files to a public page.'
      : 'This high-risk file change can replace existing content.')
    const args = request.args as Record<string, unknown>
    const uploads = args.action === 'upload' || args.action === 'batch' && Array.isArray(args.steps) &&
      args.steps.some(step => step && typeof step === 'object' && !Array.isArray(step) && (step as Record<string, unknown>).action === 'upload')
    return request.toolName === 'browser'
      ? `${detail} Approval covers this invocation only.${uploads ? ' Uploads are sent only if file contents still match the digest captured before confirmation.' : ''}`
      : `${detail} Approval covers this invocation only; even identical file arguments need a new approval.`
  }
  return request.riskDescription ?? {
    permission: 'The current permission policy requires confirmation for this action.',
    agent_config: 'The current agent configuration requires confirmation for this action.',
    workflow: 'Running this workflow requires confirmation.',
    risk: 'This action requires confirmation because it is high risk.',
    outside_workspace: 'This action accesses a directory outside the project.',
    interrupted_replay: 'The previous session result for this exact call was lost. Its effects may already have occurred, so retrying requires a fresh one-call approval.',
  }[request.reason]
}

/** Numbered choices for a permission request: the UI distinguishes skipping one action from stopping the turn; workflow requests keep their separate run/view/allow/deny choices. */
export function permissionOptions(request: ToolPermissionRequest) {
  if (request.reason === 'interrupted_replay') {
    return [
      { key: '1', label: 'Retry this exact action once', result: 'once' as ToolPermissionResult },
      { key: '2', label: 'Deny this action and continue', result: 'reject' as ToolPermissionResult },
      { key: '3', label: 'Deny and stop this turn', result: 'deny' as ToolPermissionResult },
    ]
  }
  if (request.reason === 'workflow') {
    return [
      { key: '1', label: 'Execute this workflow once', result: 'once' as ToolPermissionResult },
      { key: '2', label: 'View workflow code' },
      { key: '3', label: 'Always allow this exact script', result: 'always' as ToolPermissionResult },
      { key: '4', label: 'Deny', result: 'deny' as ToolPermissionResult },
    ]
  }
  if (request.toolName === 'shell' && ['permission', 'agent_config', 'risk'].includes(request.reason) &&
    typeof (request.args as { command?: unknown }).command === 'string') {
    return shellChoices(request).map((choice, i) => ({ ...choice, key: String(i + 1) }))
  }
  if (requiresOneCallRiskApproval(request)) {
    return [
      { key: '1', label: 'Allow this action once', result: 'once' as ToolPermissionResult },
      { key: '2', label: 'Deny this action and continue', result: 'reject' as ToolPermissionResult },
      { key: '3', label: 'Deny and stop this turn', result: 'deny' as ToolPermissionResult },
    ]
  }
  const externalDirectory = request.reason === 'outside_workspace' ? request.externalDirectory : undefined
  const origin = approvalOrigin(request.toolName, request.args as Record<string, unknown>)
  const gitPull = request.toolName === 'git' && (request.args as Record<string, unknown>).action === 'pull'
  const sessionLabel = gitPull
    ? 'Allow git pull from the configured upstream this session (remote contents may change)'
    : externalDirectory
      ? `Allow file actions in ${externalDirectory} this session`
      : origin
        ? `Allow ${request.toolName} on ${origin} this session`
        : request.toolName === 'dev_server'
          ? 'Allow starting this server this session (asks again if its launch.json entry changes)'
          : request.reason === 'risk'
            ? 'Do not ask again for this action this session'
            : `Allow ${request.toolName} in this project this session`
  const options = [
    { key: '1', label: 'Allow this action', result: 'once' as ToolPermissionResult },
    { key: '2', label: sessionLabel, result: (externalDirectory ? 'directory' : 'session') as ToolPermissionResult },
    { key: '3', label: 'Deny and stop this turn', result: 'deny' as ToolPermissionResult },
  ]
  if (request.reason === 'permission') {
    options.push({ key: '4', label: origin ? `Always allow ${request.toolName} on ${origin}` : `Always allow ${request.toolName}`, result: 'always' as ToolPermissionResult })
  }
  options.push({ key: request.reason === 'permission' ? '5' : '4', label: 'Deny this action and continue', result: 'reject' as ToolPermissionResult })
  return options
}

/** One-line description of the action awaiting permission: the workflow name, `$ command`, or the tool with its URL, path, cwd or action. */
export function toolPermissionSummary({ toolName, args }: ToolPermissionRequest): string {
  const input = args as Record<string, unknown>
  if (toolName === 'workflow' && typeof input.script === 'string') {
    const name = /"name"\s*:\s*"([^"]+)"/.exec(input.script)?.[1]
    return name ? `Dynamic Workflow → ${name}` : 'Dynamic Workflow'
  }
  if (toolName === 'web_search' && typeof input.query === 'string') return `web_search → ${previewToolCallArgs(toolName, input)}`
  if (toolName !== 'browser' && typeof input.command === 'string') return `$ ${input.command}`
  if (typeof input.url === 'string' && (toolName !== 'browser' || input.action === 'navigate')) return `${toolName} → ${typeof input.action === 'string' ? `${input.action} ` : ''}${input.url}`
  if (toolName === 'browser' && typeof input.action === 'string') {
    // Show what would be typed: on a public page that text leaves the machine.
    const typed = typeof input.text === 'string' ? ` "${input.text.length > 60 ? `${input.text.slice(0, 59)}…` : input.text}"` : ''
    const steps = input.action === 'batch' && Array.isArray(input.steps) ? ` (${input.steps.length} steps): ${input.steps.map((step: unknown) => {
      if (!step || typeof step !== 'object') return 'unknown'
      const item = step as Record<string, unknown>
      return [item.action, item.url, item.text, ...(Array.isArray(item.paths) ? item.paths : [])].filter(value => typeof value === 'string').join(' ')
    }).join('\n')}`
      : Array.isArray(input.paths) ? ` ${input.paths.join(', ')}` : ''
    return `browser → ${input.action}${steps}${typed}${typeof input.__origin === 'string' ? ` on ${input.__origin}` : ''}`
  }
  if (toolName === 'dev_server' && typeof input.__command === 'string') return `dev_server → start $ ${input.__command}`
  if (typeof input.path === 'string') return `${toolName} → ${input.path}`
  if (typeof input.cwd === 'string') return `${toolName} → ${input.cwd}`
  if (typeof input.action === 'string') return `${toolName} → ${input.action}`
  return toolName
}

/** Confirmation box for a tool call that needs approval, with keyboard-selectable options (number keys, arrows + Enter) and an inline workflow-code viewer; Esc and Ctrl+C deny. */
export function ToolPermissionPrompt({
  request,
  onDecide,
}: {
  request: ToolPermissionRequest
  onDecide: (result: ToolPermissionResult) => void
}) {
  const colors = useThemeColors()
  const [selected, setSelected] = useState(0)
  const [details, setDetails] = useState(false)
  const size = useContext(TerminalSizeContext)
  const rows = size?.rows ?? process.stdout.rows ?? 24
  const narrow = rows < 22 || (size?.columns ?? process.stdout.columns ?? 80) < 72
  const batchDetailsRef = useRef<ScrollBoxHandle | null>(null)
  const isBrowserBatch = request.toolName === 'browser' && (request.args as Record<string, unknown>).action === 'batch'
  const options = permissionOptions(request)
  const rejectKey = options.find(option => option.result === 'reject')?.key

  const choose = (option: typeof options[number]) => {
    if (!('result' in option) || !option.result) { setDetails(true); return }
    onDecide(option.result)
  }

  useInput((input: string, key: Key, event) => {
    if (key.ctrl && input === 'c') { onDecide('deny'); return }
    if (key.isPasted) return
    if (key.escape) { onDecide('deny'); return }
    if (input === 'v' || (details && key.return)) { setDetails(!details); return }
    if (batchDetailsRef.current && key.pageUp) { batchDetailsRef.current?.scrollBy(-3); event.stopImmediatePropagation(); return }
    if (batchDetailsRef.current && key.pageDown) { batchDetailsRef.current?.scrollBy(3); event.stopImmediatePropagation(); return }
    if (details) {
      if (key.upArrow || key.downArrow) batchDetailsRef.current?.scrollBy(key.upArrow ? -1 : 1)
      return
    }
    const option = options.find(option => option.key === input)
    if (option) { choose(option); return }
    if (key.upArrow) { setSelected((i) => (i - 1 + options.length) % options.length); return }
    if (key.downArrow) { setSelected((i) => (i + 1) % options.length); return }
    if (key.return) { choose(options[selected]!); return }
  })

  const summary = String(redactSecrets(toolPermissionSummary(request)))
  const reason = String(redactSecrets(toolPermissionReason(request)))
  if (details) {
    const payload = JSON.stringify(redactSecrets(request.args), null, 2)
    return <Box flexDirection="column" paddingX={1}>
      <Text bold color={colors.primary} wrap="truncate-end">Review · {request.toolName}</Text>
      <ScrollBox ref={batchDetailsRef} height={Math.max(1, Math.min(rows - 6, 22))} flexDirection="column">
        <Text wrap="wrap">{reason + '\n' + payload}</Text>
      </ScrollBox>
      <Text color={colors.textDim}>↑↓ PgUp/Dn · v back · Esc deny</Text>
    </Box>
  }
  if (narrow) {
    return <Box flexDirection="column" paddingX={1}>
      <Text bold color={colors.warning} wrap="truncate-end">Confirm · {request.toolName}</Text>
      {isBrowserBatch && rows >= 14
        ? <ScrollBox ref={batchDetailsRef} height={4} flexDirection="column">
            {summary.split('\n').map((line, i) => <Text key={i}>{line}</Text>)}
          </ScrollBox>
        : <Text wrap="truncate-middle">{summary.replace(/\s+/g, ' ')}</Text>}
      {rows >= 12 && <Text color={colors.warning} wrap="truncate-end">{reason}</Text>}
      {options.map((option, index) => <Text key={option.key} color={index === selected ? colors.primary : colors.text} wrap="truncate-end">
        {index === selected ? '› ' : '  '}[{option.key}] {option.label}
      </Text>)}
      <Text color={colors.textDim}>↑↓ · Enter · v details · Esc deny</Text>
    </Box>
  }

  return (
    <Box flexDirection="column" marginTop={1} marginBottom={1}>
      <Box border borderStyle="rounded" borderColor={colors.primary} paddingLeft={2} paddingRight={2} flexDirection="column">
        <Text color={colors.primary}>{'◆ Confirmation required'}</Text>
        <Box marginTop={1} flexDirection="row" gap={1}>
          <Text color={colors.textDim}>tool:</Text>
          <Text color={colors.warning}>{request.toolName}</Text>
        </Box>
        <Box flexDirection="row" gap={1}>
          <Text color={colors.textDim}>action:</Text>
          {isBrowserBatch ? <ScrollBox ref={batchDetailsRef} height={4} flexGrow={1} flexDirection="column">{summary.split('\n').map((line, index) => <Text key={index} color={colors.textDim} wrap="wrap">{line}</Text>)}</ScrollBox> : <Text color={colors.textDim} wrap="truncate-middle">{summary}</Text>}
        </Box>
        <Text color={colors.warning}>{reason}</Text>
      </Box>
      <Box flexDirection="column" marginTop={1} marginLeft={2}>
        {options.map((opt, i) => (
          <ActionBox key={opt.key} flexDirection="row" gap={2} onClick={() => choose(opt)}>
            <Text color={i === selected ? colors.primary : colors.text}>
              {i === selected ? '❯' : ' '} [{opt.key}]
            </Text>
            <Text color={i === selected ? colors.primary : colors.textDim}>
              {opt.label}
            </Text>
          </ActionBox>
        ))}
      </Box>
      <Box marginLeft={2}>
        <Text color={colors.textDim}>{`  v full details · ↑↓ navigate${isBrowserBatch ? '  ·  PgUp/PgDn details' : ''}  ·  Enter confirm  ·  Esc stop turn  ·  [${options.find(o => o.result === 'deny')?.key}] stop turn${rejectKey ? `  ·  [${rejectKey}] skip action and continue` : ''}`}</Text>
      </Box>
    </Box>
  )
}

/** Do not attach a new prompt to partially restored history or overwrite the failed session. */
function SessionFailure({ message, onNew, onExit }: { message: string; onNew?: () => void; onExit?: () => void }) {
  useInput((input, key) => {
    if (key.isPasted) return
    if (input === 'n') onNew?.()
    else if (key.escape || input === 'q' || (key.ctrl && input === 'c')) onExit?.()
  })
  return <Box flexDirection="column">
    <Text>Could not open chat. {message}</Text>
    <Text dimColor>{onNew ? 'n new chat · ' : ''}Esc quit</Text>
  </Box>
}
