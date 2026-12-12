import React from 'react'
import type { Message, ToolStatus } from '../App.js'
import { ToolUseDisplay } from './ToolUseDisplay.js'
import { DiffView } from './DiffView.js'
import { DiffFileList, type DiffFileSummary } from './DiffFileList.js'
import type { DiffLine } from './DiffDialog.js'
import { summarizeAskUserPayload, summarizeToolPayload, TOOL_DISPLAY } from './toolDisplay.js'
import { ToolLabel } from './ToolLabel.js'
import { MarkdownText } from './MarkdownText.js'
import { DIVIDER_CHAR, getThemeColors, STATUS_ICONS } from '../theme.js'
import type { ThemeName } from '../theme.js'
import pkg from '../../../package.json' with { type: 'json' }
import Box from '../../ink/components/Box.js'
import Text from '../../ink/components/Text.js'
import { DeepSeekMascot } from '../layout/WelcomeScreen.js'
import { useClock } from '../clock.js'
import { isFullscreenActive } from '../../utils/fullscreen.js'
import { stepToolFlags } from './steps.js'
import { collapseToolGroups, ToolGroupLine } from './toolGroups.js'
import { safeGraphemeEnd } from '../../utils/textBoundaries.js'

/** The first non-empty line of a script, which identifies a Code Mode run in the collapsed transcript. */
function firstScriptLine(script: string): string {
  return script.split('\n').map(line => line.trim()).find(Boolean) ?? ''
}

/** Splits a stored tool message into display name, argument preview and raw output; JSON `{arg, output}` details are unpacked, other JSON is summarized, and previews are clipped to 60 chars unless `full`. `body` carries the untruncated Code Mode script for full-mode inspection. */
export function formatToolLine(rawName: string, detail: string, full = false): { display: string; arg: string; output: string; body: string } {
  const display = TOOL_DISPLAY[rawName] ?? rawName
  if (rawName === 'ask_user_questions') {
    return { display, arg: summarizeAskUserPayload(detail), output: '', body: '' }
  }
  let arg = ''
  let output = ''
  let body = ''
  const truncate = (value: string) => (!full && value.length > 60) ? value.slice(0, safeGraphemeEnd(value, 60)) + '...' : value
  try {
    const parsed = JSON.parse(detail)
    if (parsed && typeof parsed === 'object' && 'arg' in parsed) {
      const rawArg = String(parsed.arg ?? '')
      arg = truncate(rawName === 'code_mode' ? firstScriptLine(rawArg) : rawArg)
      output = String(parsed.output ?? '')
      if (rawName === 'code_mode' && full) body = rawArg
    } else if (parsed && typeof parsed === 'object') {
      arg = summarizeToolPayload(rawName, detail)
    } else {
      arg = truncate(detail)
    }
  } catch {
    arg = truncate(detail)
  }
  return { display, arg, output, body }
}

/** Mirrors Codex: divide only a final reply that follows concrete tool work. */
export function shouldShowWorkDivider(messages: Message[], index: number): boolean {
  if (messages[index]?.role !== 'assistant') return false
  for (let previous = index - 1; previous >= 0; previous--) {
    const role = messages[previous]!.role
    if (role === 'tool') return true
    if (role === 'user' || role === 'assistant') return false
  }
  return false
}

export const WORK_TRUNCATED_LABEL = 'Work truncated (ctrl+o to expand)'

/** Formats elapsed work time as `12s`, `3m 5s` or `1h 2m 3s`. */
export function formatWorkedDuration(workedMs: number): string {
  const totalSeconds = Math.max(0, Math.round(workedMs / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`
  if (minutes > 0) return `${minutes}m ${seconds}s`
  return `${seconds}s`
}

/** `∿∿ 1m 5s · 2 tools ∿∿∿∿` sonar wave (preceded by a blank line) filling `width` columns; the tool count is omitted when zero. */
export function workedLine(workedMs: number, width = transcriptWidth(), toolCount = 0): string {
  const tools = toolCount > 0 ? ` · ${toolCount} tool${toolCount === 1 ? '' : 's'}` : ''
  // Clip the label on narrow terminals so the row never wraps.
  const label = `  ∿∿ ${formatWorkedDuration(workedMs)}${tools} `.slice(0, Math.max(0, width))
  return '\n' + label + '∿'.repeat(Math.max(0, width - label.length))
}

/** Columns the transcript can draw into: the whole terminal, minus the fullscreen scrollbar column. */
function transcriptWidth(): number {
  return (process.stdout.columns ?? 80) - (isFullscreenActive() ? 1 : 0)
}

/** Number of tool messages in the turn that ends at `index` (back to the previous user message). */
export function turnToolCount(messages: Message[], index: number): number {
  let count = 0
  for (let i = index - 1; i >= 0 && messages[i]!.role !== 'user'; i--) {
    if (messages[i]!.role === 'tool') count++
  }
  return count
}

/** Full-width horizontal rule with an optional label centered in it. */
export function dividerLine(label = '', width = process.stdout.columns ?? 80): string {
  const targetWidth = Math.max(1, width - 1)
  const visibleLabel = label.slice(0, targetWidth)
  if (!visibleLabel) return DIVIDER_CHAR.repeat(targetWidth)
  const dashes = Math.max(0, targetWidth - visibleLabel.length)
  const left = Math.ceil(dashes / 2)
  return `${DIVIDER_CHAR.repeat(left)}${visibleLabel}${DIVIDER_CHAR.repeat(dashes - left)}`
}

type DisplayMessage = { kind: 'message'; message: Message; index: number } | { kind: 'truncated'; index: number }

function isWorkMessage(message: Message): boolean {
  return message.role === 'tool' || message.role === 'terminal'
}

/** Keeps the user's request and final reply visible while Ctrl+O expands the work transcript. */
export function getNormalMessageItems(messages: Message[]): DisplayMessage[] {
  const result: DisplayMessage[] = []
  let cursor = 0
  while (cursor < messages.length) {
    if (messages[cursor]!.role !== 'user') {
      result.push({ kind: 'message', message: messages[cursor]!, index: cursor++ })
      continue
    }
    const nextUser = messages.findIndex((message, index) => index > cursor && message.role === 'user')
    const end = nextUser < 0 ? messages.length : nextUser
    const lastAssistant = messages.slice(cursor + 1, end).reduce((last, message, offset) => message.role === 'assistant' ? cursor + 1 + offset : last, -1)
    const hasWork = messages.slice(cursor + 1, end).some(isWorkMessage)
    result.push({ kind: 'message', message: messages[cursor]!, index: cursor })
    if (hasWork && lastAssistant > cursor && messages[lastAssistant]!.workedMs != null) {
      result.push({ kind: 'truncated', index: lastAssistant })
      result.push({ kind: 'message', message: messages[lastAssistant]!, index: lastAssistant })
      cursor = end
    } else {
      for (let index = cursor + 1; index < end; index++) result.push({ kind: 'message', message: messages[index]!, index })
      cursor = end
    }
  }
  return result
}

const ELLIPSIS_FRAMES = ['.  ', '.. ', '...']

/** Running-step dots for a clock tick: `.` → `..` → `...`, one frame per 400ms (five 80ms ticks), padded so the row never shifts. */
export function ellipsisFrame(tick: number): string {
  return ELLIPSIS_FRAMES[Math.floor(tick / 5) % ELLIPSIS_FRAMES.length]!
}

/** Only mounted while a step runs, so finished transcripts never subscribe to the clock. */
function AnimatedEllipsis() {
  return <>{ellipsisFrame(useClock())}</>
}

/** Bold step heading: present tense with animated dots while running, past tense with a check once done, present tense with a cross when interrupted. */
function StepHeading({ message, reducedMotion = false, theme }: { message: Message; reducedMotion?: boolean; theme: ThemeName }) {
  const colors = getThemeColors(theme)
  const running = message.doneLabel != null
  const icon = running ? STATUS_ICONS.pending : message.interrupted ? STATUS_ICONS.error : STATUS_ICONS.success
  const iconColor = running ? colors.primary : message.interrupted ? colors.warning : colors.success
  return (
    <Box flexDirection="row" paddingLeft={2} gap={1} marginTop={1}>
      <Text color={iconColor}>{icon}</Text>
      <Text bold color={colors.text}>{message.content}{running && (reducedMotion ? '...' : <AnimatedEllipsis />)}</Text>
      {message.interrupted && <Text color={colors.textSubtle}>{'· interrupted'}</Text>}
    </Box>
  )
}

function WorkDivider({ theme }: { theme: ThemeName }) {
  const colors = getThemeColors(theme)
  return <Box marginTop={1}><Text color={colors.textSubtle}>{dividerLine()}</Text></Box>
}

export interface DiffPayload {
  path: string
  added: number
  removed: number
  firstChanged: number
  lines: DiffLine[]
}

/** Parses the diff JSON embedded in a `✓ write_file →` / `✓ patch_file →` tool message, returning null unless it is a well-formed `__diff` payload. */
export function getDiffPayload(content: string): DiffPayload | null {
  const prefix = content.startsWith('✓ write_file →') ? '✓ write_file → '
    : content.startsWith('✓ patch_file →') ? '✓ patch_file → '
    : null
  if (!prefix) return null

  try {
    const diff: unknown = JSON.parse(content.slice(prefix.length))
    if (!diff || typeof diff !== 'object') return null
    const payload = diff as Record<string, unknown>
    const validNumber = (value: unknown) => typeof value === 'number' && Number.isFinite(value)
    const validLine = (line: unknown) => {
      if (!line || typeof line !== 'object') return false
      const value = line as Record<string, unknown>
      return (value.type === 'added' || value.type === 'removed' || value.type === 'context')
        && typeof value.text === 'string'
        && validNumber(value.lineNo)
    }
    if (payload.__diff !== true || typeof payload.path !== 'string'
      || !validNumber(payload.added) || !validNumber(payload.removed) || !validNumber(payload.firstChanged)
      || !Array.isArray(payload.lines) || !payload.lines.every(validLine)) return null
    return payload as unknown as DiffPayload
  } catch {
    return null
  }
}

/** Renders one transcript message by role (user, tool call with output preview and optional diff, terminal, thinking, assistant markdown); `fullMode` shows complete tool output and thinking. */
function MessageItem({ message: m, theme, agentLabel: _agentLabel, showDiffs = true, showWordDiff = true, compact = false, fullMode = false, reducedMotion = false, onOpenDiff }: {
  message: Message
  theme: ThemeName
  agentLabel: string
  showDiffs?: boolean
  showWordDiff?: boolean
  compact?: boolean
  fullMode?: boolean
  reducedMotion?: boolean
  onOpenDiff?: (diff: Pick<DiffPayload, 'path' | 'lines'>) => void
  key?: React.Key
}) {
  const colors = getThemeColors(theme)
  const marginTop = compact ? 0 : 1

  if (m.role === 'user') {
    return (
      <Box flexDirection="column" marginTop={marginTop}>
        <Box flexDirection="row" gap={1}>
          <Text color={colors.primary}>{STATUS_ICONS.user}</Text>
          <Text color={colors.text}>{m.content}</Text>
        </Box>
      </Box>
    )
  }

  if (m.role === 'tool') {
    const diff = getDiffPayload(m.content)
    if (diff) {
      if (!showDiffs) {
        return (
          <Box flexDirection="row" paddingLeft={2} gap={1}>
            <Text color={colors.primary}>{STATUS_ICONS.tool}</Text>
            <Text color={colors.textDim}>{m.content.startsWith('✓ patch_file') ? 'patch' : 'write'} {diff.path} (+{diff.added} −{diff.removed}) · diff hidden</Text>
          </Box>
        )
      }
      return <DiffView {...diff} theme={theme} showWordDiff={showWordDiff} onOpen={() => onOpenDiff?.(diff)} />
    }
    if (m.content.startsWith('✓ subagent →') || m.content.startsWith('⚙ subagent')) {
      const isDone = m.content.startsWith('✓')
      const label = isDone ? m.content.slice('✓ subagent → '.length) : m.content.slice('⚙ subagent('.length, -1)
      const labelTrunc = label.length > 60 ? label.slice(0, safeGraphemeEnd(label, 60)) + '...' : label
      return (
        <Box flexDirection="row" paddingLeft={2} gap={1}>
          <Text color={isDone ? colors.primary : colors.warning}>{STATUS_ICONS.tool}</Text>
          <Text color={isDone ? colors.textDim : colors.warning}>
            {labelTrunc || 'Agent'}{!isDone ? ' working...' : ''}
          </Text>
        </Box>
      )
    }
    const failed = m.content.startsWith(STATUS_ICONS.error)
    const raw = m.content.slice(2)
    const sep = raw.indexOf(' → ')
    const toolName = sep >= 0 ? raw.slice(0, sep) : raw
    const detail = sep >= 0 ? raw.slice(sep + 3) : ''
    const { display, arg, output, body } = formatToolLine(toolName, detail, fullMode)
    // Tool output is transcript detail: only ctrl+o (full mode) shows it.
    const outputLines = fullMode && output ? output.split(/\r?\n/).filter(Boolean) : []
    // The executed script is detail too: ctrl+o reveals the exact source, not only its first line.
    const bodyLines = fullMode && body ? body.split(/\r?\n/) : []
    // A failure keeps its cause on screen even collapsed, instead of only a red mark.
    const failureNote = failed && !fullMode && output ? summarizeToolPayload(toolName, output) : ''
    return (
      <Box flexDirection="column" paddingLeft={2}>
        <Box flexDirection="row" justifyContent="space-between" paddingRight={1}>
          <Box flexDirection="row" gap={1} flexShrink={1}>
            <Text color={colors.primary}>{STATUS_ICONS.tool}</Text>
            <ToolLabel name={display} arg={arg} theme={theme} />
          </Box>
          {failed
            ? <Text color={colors.error}>{STATUS_ICONS.error}</Text>
            : <Text color={colors.success}>{STATUS_ICONS.success}</Text>}
        </Box>
        {failureNote ? (
          <Box paddingLeft={3}>
            <Text color={colors.error}>{failureNote}</Text>
          </Box>
        ) : null}
        {bodyLines.map((line, i) => (
          <Box key={`body-${i}`} paddingLeft={3}>
            <Text color={colors.textDim}>{line || ' '}</Text>
          </Box>
        ))}
        {outputLines.map((line, i) => (
          <Box key={i} paddingLeft={3}>
            <Text color={colors.textSubtle}>{line}</Text>
          </Box>
        ))}
      </Box>
    )
  }

  if (m.role === 'step') return <StepHeading message={m} reducedMotion={reducedMotion} theme={theme} />

  if (m.role === 'terminal') {
    return (
      <Box flexDirection="column" marginTop={marginTop}>
        <Box flexDirection="row" gap={1}>
          <Text color={colors.bashBorder}>{STATUS_ICONS.terminal}</Text>
          <Text color={colors.bashBorder}>terminal</Text>
        </Box>
        <Box marginLeft={2}>
          <Text color={colors.text}>{m.content}</Text>
        </Box>
      </Box>
    )
  }

  if (m.role === 'thinking') {
    if (!fullMode) {
      return (
        <Box flexDirection="row" marginTop={marginTop} marginLeft={2} gap={1}>
          <Text color={colors.textSubtle}>{STATUS_ICONS.thinking}</Text>
          <Text color={colors.textSubtle}>{m.thinkingMs != null ? 'Thought for ' + Math.round(m.thinkingMs / 1000) + ' seconds (ctrl+o to expand)' : 'Thought (ctrl+o to expand)'}</Text>
        </Box>
      )
    }
    return (
      <Box flexDirection="column" marginTop={marginTop} marginLeft={2}>
        <Box flexDirection="row" gap={1}>
          <Text color={colors.textSubtle}>{STATUS_ICONS.thinking}</Text>
          <Text color={colors.textSubtle} italic>{'Thinking'}</Text>
        </Box>
        <Box marginLeft={1} paddingLeft={1} paddingRight={1} paddingTop={1} paddingBottom={1} backgroundColor={colors.thinkingBg}>
          <Box flexShrink={1}>
            <MarkdownText content={m.content} dimmed theme={theme} />
          </Box>
        </Box>
      </Box>
    )
  }

  // assistant
  return (
    <Box flexDirection="column" marginTop={marginTop}>
      <Box flexDirection="row" gap={1}>
        <Text color={colors.suggestion}>{STATUS_ICONS.assistant}</Text>
        <Box flexDirection="column" flexShrink={1}>
          <MarkdownText content={m.content} theme={theme} />
        </Box>
      </Box>
    </Box>
  )
}

/** Transcript context; the welcome animation replaces the static mascot only when it can fit. */
export function Header({ cwd = process.cwd(), provider, agentName, theme = 'dark', showMascot = false, reducedMotion = false }: { cwd?: string; provider: string; agentName: string | null; theme?: ThemeName; showMascot?: boolean; reducedMotion?: boolean }) {
  const colors = getThemeColors(theme)
  const cols = process.stdout.columns ?? 80
  const isNarrow = cols < 60

  if (showMascot) {
    return (
      <Box flexDirection="row" gap={2} marginLeft={1} marginTop={1}>
        <DeepSeekMascot theme={theme} blink={!reducedMotion} />
        <Box flexDirection="column" flexShrink={1}>
          <Text color={colors.primary} wrap="truncate">{STATUS_ICONS.agent + ' DeepSeek Code'}</Text>
          {!isNarrow && <Text color={colors.textDim} wrap="truncate">{`v${pkg.version} · ${provider}`}</Text>}
          {agentName && <Text color={colors.h3} wrap="truncate">{`[${agentName}]`}</Text>}
          {!isNarrow && <Box flexDirection="row" gap={1}>
            <Text color={colors.textDim}>cwd:</Text>
            <Text color={colors.info} wrap="truncate-middle">{cwd}</Text>
          </Box>}
          <Text color={colors.textDim}>{isNarrow ? '/help · /quit' : '@ files · / commands · /help'}</Text>
        </Box>
      </Box>
    )
  }

  return (
    <Box flexDirection="column" marginLeft={1} marginTop={1}>
      <Box flexDirection="row" gap={1}>
        <Text color={colors.primary}>{STATUS_ICONS.agent + ' DeepSeek Code'}</Text>
        <Text color={colors.textDim}>{`v${pkg.version} · ${provider}`}</Text>
        {agentName && <Text color={colors.h3}>{`[${agentName}]`}</Text>}
      </Box>
      {!isNarrow && (
        <Box flexDirection="row" gap={1}>
          <Text color={colors.textDim}>cwd:</Text>
          <Text color={colors.info} wrap="truncate-middle">{cwd}</Text>
        </Box>
      )}
      {cols < 70 && <Text color={colors.textDim}>{isNarrow ? '/help · /quit' : '@ files · / commands · /help'}</Text>}
    </Box>
  )
}

/** Renders the conversation: header, messages (collapsing each turn's tool work to a "Work truncated" divider unless fullMode), a changed-files summary, live thinking and the currently streaming reply. */
export function MessageList({ cwd, messages, streamText, thinkingText, streamRole = 'assistant', liveTool = null, theme, activeAgent, headerProvider, headerAgent, showHeaderMascot = false, showToolCalls = true, showDiffs = true, showWordDiff = true, density = 'comfortable', fullMode = false, reducedMotion = false, thinkingStartedAt = null, onOpenDiff }: {
  messages: Message[]
  streamText: string
  thinkingText?: string
  streamRole?: 'assistant' | 'terminal'
  /** The running tool call; drawn right after the messages so it sits inside the open step. */
  liveTool?: ToolStatus | null
  theme: ThemeName
  activeAgent?: string | null
  headerProvider?: string
  cwd?: string
  showHeaderMascot?: boolean
  headerAgent?: string | null
  showToolCalls?: boolean
  showDiffs?: boolean
  showWordDiff?: boolean
  density?: 'compact' | 'comfortable'
  fullMode?: boolean
  /** Static dots instead of animated ones on running steps. */
  reducedMotion?: boolean
  thinkingStartedAt?: number | null
  onOpenDiff?: (diff: Pick<DiffPayload, 'path' | 'lines'>) => void
}) {
  const colors = getThemeColors(theme)
  const agentLabel = activeAgent ?? 'deepseek'
  const diffFiles = new Map<string, DiffFileSummary>()
  for (const message of messages) {
    if (message.role !== 'tool') continue
    const diff = getDiffPayload(message.content)
    if (!diff) continue
    const current = diffFiles.get(diff.path) ?? { path: diff.path, added: 0, removed: 0 }
    current.added += diff.added
    current.removed += diff.removed
    diffFiles.set(diff.path, current)
  }
  const inStep = stepToolFlags(messages)
  const displayMessages = fullMode
    ? messages.map((message, index): DisplayMessage => ({ kind: 'message', message, index }))
    : collapseToolGroups(getNormalMessageItems(messages))

  return (
    <Box flexDirection="column" marginBottom={density === 'compact' ? 0 : 1}>
      <Header cwd={cwd} provider={headerProvider ?? 'deepseek'} agentName={headerAgent ?? null} theme={theme} showMascot={showHeaderMascot} reducedMotion={reducedMotion} />
      {displayMessages.map((item) => {
        if (item.kind === 'truncated') {
          return <Box key={`truncated-${item.index}`} marginTop={1}><Text color={colors.textSubtle}>{dividerLine(WORK_TRUNCATED_LABEL)}</Text></Box>
        }
        if (item.kind === 'group') {
          return showToolCalls
            ? <Box key={`group-${item.index}`} paddingLeft={inStep[item.index] ? 2 : 0}><ToolGroupLine group={item.group} theme={theme} /></Box>
            : null
        }
        const { message, index } = item
        if (message.role === 'tool' && !showToolCalls) return null
        const showDivider = fullMode && showToolCalls && shouldShowWorkDivider(messages, index)
        return (
          <Box key={`${message.role}-${index}`} flexDirection="column">
            {showDivider && <WorkDivider theme={theme} />}
            <Box flexDirection="column" paddingLeft={inStep[index] ? 2 : 0}>
              <MessageItem message={message} theme={theme} agentLabel={agentLabel} showDiffs={showDiffs} showWordDiff={showWordDiff} compact={showDivider || density === 'compact'} fullMode={fullMode} reducedMotion={reducedMotion} onOpenDiff={onOpenDiff} />
            </Box>
            {message.role === 'assistant' && message.workedMs != null && (
              <Text color={colors.textSubtle}>{workedLine(message.workedMs, undefined, turnToolCount(messages, index))}</Text>
            )}
          </Box>
        )
      })}
      {liveTool && showToolCalls && (
        // Indented like a finished tool appended now; column so the row stretches and its status stays right-aligned.
        <Box flexDirection="column" paddingLeft={stepToolFlags([...messages, { role: 'tool', content: '' }]).at(-1) ? 2 : 0}>
          <ToolUseDisplay tool={liveTool} theme={theme} />
        </Box>
      )}
      {diffFiles.size > 0 && (
        <Box flexDirection="column" marginTop={1} paddingLeft={2}>
          <Text color={colors.textDim}>Changed files · Ctrl+D opens the latest diff</Text>
          <DiffFileList files={[...diffFiles.values()]} theme={theme} />
        </Box>
      )}
      {thinkingText ? <LiveThinking content={thinkingText} fullMode={fullMode} startedAt={thinkingStartedAt} theme={theme} /> : null}
      {streamText ? (
        <Box flexDirection="column" marginTop={1}>
          {streamRole === 'terminal' ? (
            <>
              <Box flexDirection="row" gap={1}>
                <Text color={colors.bashBorder}>{STATUS_ICONS.terminal}</Text>
                <Text color={colors.bashBorder}>terminal</Text>
              </Box>
              <Box marginLeft={2}>
                <Text color={colors.text}>{streamText}</Text>
              </Box>
            </>
          ) : (
            <Box flexDirection="row" gap={1}>
              <Text color={colors.suggestion}>{STATUS_ICONS.assistant}</Text>
              <Box flexDirection="column" flexShrink={1}>
                <MarkdownText content={streamText} streaming theme={theme} />
              </Box>
            </Box>
          )}
        </Box>
      ) : null}
    </Box>
  )
}

/** Full-mode indicator shown under the input box while ctrl+o full mode is on, with a divider separating it from the status bar below. */
export function FullModeBar({ theme }: { theme: ThemeName }) {
  const colors = getThemeColors(theme)
  return (
    <Box flexDirection="column">
      <Box flexDirection="row" justifyContent="space-between" paddingLeft={1} paddingRight={1}>
        <Text color={colors.textSubtle}>{'Full mode · ctrl+o to toggle'}</Text>
        <Text color={colors.textSubtle}>{'verbose'}</Text>
      </Box>
      <Text color={colors.textSubtle}>{dividerLine()}</Text>
    </Box>
  )
}

// Braille mini-sine: one dot per column following a triangle wave, the right
// column one step ahead of the left, so the curve seems to travel in one cell.
const WAVE_FRAMES = ['⠑', '⠢', '⢄', '⡠', '⠔', '⠊']

/** A single braille glyph that undulates like a wave, one frame every other clock tick (160ms); `tick` comes from the caller's useClock(). */
export function Wave({ tick, theme }: { tick: number; theme: ThemeName }) {
  const colors = getThemeColors(theme)
  return <Text color={colors.primary}>{WAVE_FRAMES[Math.floor(tick / 2) % WAVE_FRAMES.length]}</Text>
}

/** Live reasoning indicator: the full thinking text in fullMode, otherwise a "Thinking for N seconds..." counter. */
function LiveThinking({ content, fullMode, startedAt, theme }: {
  content: string
  fullMode: boolean
  startedAt: number | null
  theme: ThemeName
}) {
  const colors = getThemeColors(theme)
  // The clock tick drives both the wave and the live seconds counter
  const tick = useClock()
  if (fullMode) {
    return (
      <Box flexDirection="column" marginTop={1} marginLeft={2}>
        <Box flexDirection="row" gap={1}>
          <Wave tick={tick} theme={theme} />
          <Text color={colors.textSubtle} italic>{'Thinking'}</Text>
        </Box>
        <Box marginLeft={1} paddingLeft={1} paddingRight={1} paddingTop={1} paddingBottom={1} backgroundColor={colors.thinkingBg}>
          <Box flexShrink={1}>
            <MarkdownText content={content} dimmed theme={theme} />
          </Box>
        </Box>
      </Box>
    )
  }
  if (startedAt == null) {
    // No start timestamp — render a generic live indicator instead of
    // calculating from epoch zero (would show billions of seconds).
    return (
      <Box flexDirection="row" marginTop={1} marginLeft={2} gap={1}>
        <Wave tick={tick} theme={theme} />
        <Text color={colors.textSubtle}>{'Thinking...'}</Text>
      </Box>
    )
  }
  const seconds = Math.floor((Date.now() - startedAt) / 1000)
  return (
    <Box flexDirection="row" marginTop={1} marginLeft={2} gap={1}>
      <Wave tick={tick} theme={theme} />
      <Text color={colors.textSubtle}>{'Thinking for ' + seconds + ' seconds...'}</Text>
    </Box>
  )
}
