import { previewLine } from '../../utils/terminalPreview.js'
import { stringWidth } from '../../ink/stringWidth.js'
import wrapText from '../../ink/wrap-text.js'
import React, { useEffect, useMemo, useState } from 'react'
import { homedir } from 'node:os'
import { sep } from 'node:path'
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
import Box from '../../ink/components/Box.js'
import Text from '../../ink/components/Text.js'
import { useClock } from '../clock.js'
import { isFullscreenActive } from '../../utils/fullscreen.js'
import { stepToolFlags } from './steps.js'
import { collapseToolGroups, ToolGroupLine } from './toolGroups.js'
import { safeGraphemeEnd } from '../../utils/textBoundaries.js'
import { TranscriptAction, TranscriptKeyboardContext } from './TranscriptAction.js'

// Shell receipts remain in the tool result. A terminal reader needs the
// command output and any incomplete-capture warning, not its wire format.
function shellTranscript(output: string): string {
  const marker = '\n\n[Shell channel provenance JSON: '
  const start = output.lastIndexOf(marker)
  if (start < 0 || !output.endsWith(']')) return output
  try {
    const info = JSON.parse(output.slice(start + marker.length, -1))
    if (info.schema !== 'shell_channel_provenance_v1' || info.ordering !== 'observed-arrival') return output
    const warning = info.drainTimedOut || info.contentOmitted ? '\n[Shell output may be incomplete.]' : ''
    return output.slice(0, start) + warning
  } catch { return output }
}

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
      if (rawName === 'shell') output = shellTranscript(output)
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

const WORK_COLLAPSED_LABEL = 'Work collapsed (ctrl+o to expand)'

function formatThinkingSeconds(seconds: number): string {
  return `${Math.max(0, seconds)} second${seconds === 1 ? '' : 's'}`
}

export type DisplayMessage = { kind: 'message'; message: Message; index: number } | { kind: 'truncated'; index: number; start: number; end: number }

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
    let end = cursor + 1
    while (end < messages.length && messages[end]!.role !== 'user') end++
    const lastAssistant = messages.slice(cursor + 1, end).reduce((last, message, offset) => message.role === 'assistant' ? cursor + 1 + offset : last, -1)
    const hasWork = messages.slice(cursor + 1, end).some(isWorkMessage)
    result.push({ kind: 'message', message: messages[cursor]!, index: cursor })
    if (hasWork && lastAssistant > cursor && messages[lastAssistant]!.workedMs != null) {
      result.push({ kind: 'truncated', index: lastAssistant, start: cursor + 1, end })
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

function WorkDivider({ theme, columns }: { theme: ThemeName; columns: number }) {
  const colors = getThemeColors(theme)
  return <Box marginTop={1}><Text color={colors.textSubtle}>{dividerLine('', columns)}</Text></Box>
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
function MessageItem({ message: m, theme, agentLabel, showHeading, showDiffs = true, showWordDiff = true, compact = false, fullMode = false, reducedMotion = false, columns, onOpenDiff, onCopyReply }: {
  message: Message
  theme: ThemeName
  agentLabel: string
  showHeading?: boolean
  showDiffs?: boolean
  showWordDiff?: boolean
  compact?: boolean
  fullMode?: boolean
  reducedMotion?: boolean
  columns: number
  onOpenDiff?: (diff: Pick<DiffPayload, 'path' | 'lines'>) => void
  onCopyReply?: (content: string) => void | Promise<void>
  key?: React.Key
}) {
  const colors = getThemeColors(theme)
  const marginTop = compact ? 1 : 2

  if (m.role === 'user') {
    return (
      <Box flexDirection="column" marginTop={marginTop}>
        <Box flexDirection="row" gap={2}>
          <Text color={colors.primary}>{STATUS_ICONS.prompt}</Text>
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
            <Text color={colors.textDim}>{m.content.startsWith('✓ patch_file') ? 'patch' : 'write'} {previewLine(diff.path)} (+{diff.added} −{diff.removed}) · diff hidden</Text>
          </Box>
        )
      }
      return <DiffView {...diff} theme={theme} columns={columns} showWordDiff={showWordDiff} onOpen={onOpenDiff ? () => onOpenDiff(diff) : undefined} />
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
          <Text color={colors.textSubtle}>{m.thinkingMs != null ? `Thought for ${formatThinkingSeconds(Math.round(m.thinkingMs / 1000))} (ctrl+o to expand)` : 'Thought (ctrl+o to expand)'}</Text>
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

  return <AssistantReply content={m.content} agentLabel={agentLabel} theme={theme} compact={compact} onCopy={onCopyReply} showHeading={showHeading} />
}

function AssistantReply({ content, theme, compact, agentLabel, showHeading = true, streaming = false, onCopy }: {
  content: string
  theme: ThemeName
  compact: boolean
  agentLabel: string
  showHeading?: boolean
  streaming?: boolean
  onCopy?: (text: string) => void | Promise<void>
}) {
  const colors = getThemeColors(theme)
  const [hovered, setHovered] = useState(false)
  const [copyStatus, setCopyStatus] = useState('')
  useEffect(() => {
    if (!copyStatus) return
    const timer = setTimeout(() => setCopyStatus(''), 1800)
    return () => clearTimeout(timer)
  }, [copyStatus])
  const copy = async () => {
    try {
      await onCopy?.(content)
      setCopyStatus('Copied')
    } catch {
      setCopyStatus('Copy failed')
    }
  }
  return (
    <Box flexDirection="column" marginTop={compact ? 1 : 2}
      onMouseEnter={onCopy ? () => setHovered(true) : undefined} onMouseLeave={onCopy ? () => setHovered(false) : undefined}>
      {(showHeading || onCopy) && <Box flexDirection="row" justifyContent={showHeading ? 'space-between' : 'flex-end'}>
        {showHeading && <Text bold color={colors.primary} wrap="truncate-end">{agentLabel}</Text>}
        {onCopy && (
          <TranscriptAction onPress={() => void copy()}>
            {focused => (
              <Text color={colors.info} underline={focused}>
                {copyStatus || ((focused || hovered) ? 'Copy reply' : '          ')}
              </Text>
            )}
          </TranscriptAction>
        )}
      </Box>}
      {content && <Box marginTop={showHeading && !compact ? 1 : 0}><MarkdownText content={content} streaming={streaming} theme={theme} /></Box>}
    </Box>
  )
}

export function Header({ cwd = process.cwd(), title, agentName, theme, columns = 80 }: {
  columns?: number
  cwd?: string
  title: string | null
  agentName?: string | null
  theme: ThemeName
}) {
  const colors = getThemeColors(theme)
  const home = homedir()
  const path = cwd === home || cwd.startsWith(home + sep) ? '~' + cwd.slice(home.length) : cwd
  const dir = wrapText(previewLine(path), title ? Math.floor(columns * 0.45) : Math.max(1, columns - 16), 'truncate-middle')
  return (
    <Box gap={3} marginTop={1}>
      {!title && <Text color={colors.primary} bold wrap="truncate-end">DeepSeek Code</Text>}
      <Box flexShrink={0} width={stringWidth(dir)}>
        <Text color={colors.textDim} wrap="truncate-middle">{dir}</Text>
      </Box>
      {title && <Text color={colors.text} bold wrap="truncate-end">{previewLine(title)}</Text>}
      {agentName && <Text color={colors.h3} wrap="truncate-end">{agentName}</Text>}
    </Box>
  )
}

function CollapsedWork({ entries, render, theme, columns }: {
  key?: React.Key
  entries: Message[]
  render: (message: Message, index: number) => React.ReactNode
  theme: ThemeName
  columns: number
}) {
  const [expanded, setExpanded] = useState(false)
  const colors = getThemeColors(theme)
  if (!entries.some(isWorkMessage)) return null
  const failures = entries.filter(entry => entry.role === 'tool' && entry.content.startsWith(STATUS_ICONS.error)).length
  const warning = `${failures} tool call${failures === 1 ? '' : 's'} failed (ctrl+o to expand)`
  const label = (expanded ? 'Hide work' : failures ? warning : WORK_COLLAPSED_LABEL).slice(0, Math.max(1, columns - 1))
  const [left, right] = dividerLine(label, columns).split(label)
  return (
    <Box flexDirection="column" marginTop={1}>
      <Box>
        <Text color={colors.textSubtle}>{left}</Text>
        <TranscriptAction onPress={() => setExpanded(previous => !previous)}>
          {focused => <Text color={focused ? colors.info : failures && !expanded ? colors.warning : colors.textSubtle} underline={focused}>{label}</Text>}
        </TranscriptAction>
        <Text color={colors.textSubtle}>{right}</Text>
      </Box>
      {expanded && <Box flexDirection="column">{entries.map(render)}</Box>}
    </Box>
  )
}

export function MessageList({ cwd, messages, streamText, assistantWorking = false, thinkingText, streamRole = 'assistant', liveTool = null, approvalFor, theme, activeAgent, headerAgent, sessionTitle, showToolCalls = true, showDiffs = true, showWordDiff = true, density = 'comfortable', fullMode = false, reducedMotion = false, thinkingStartedAt = null, columns: terminalColumns, changesExpanded, onChangesExpandedChange, onOpenDiff, onOpenFile, onCopyReply, actionsFocusable = true }: {
  messages: Message[]
  streamText: string
  assistantWorking?: boolean
  thinkingText?: string
  streamRole?: 'assistant' | 'terminal'
  /** The running tool call; drawn right after the messages so it sits inside the open step. */
  liveTool?: ToolStatus | null
  approvalFor?: string
  theme: ThemeName
  activeAgent?: string | null
  cwd?: string
  headerAgent?: string | null
  sessionTitle?: string | null
  showToolCalls?: boolean
  showDiffs?: boolean
  showWordDiff?: boolean
  density?: 'compact' | 'comfortable'
  fullMode?: boolean
  /** Static dots instead of animated ones on running steps. */
  reducedMotion?: boolean
  thinkingStartedAt?: number | null
  columns?: number
  changesExpanded?: boolean
  onChangesExpandedChange?: (expanded: boolean) => void
  onOpenDiff?: (diff: Pick<DiffPayload, 'path' | 'lines'>) => void
  onOpenFile?: (path: string, line: number) => void
  onCopyReply?: (content: string) => void | Promise<void>
  actionsFocusable?: boolean
}) {
  const colors = getThemeColors(theme)
  const agentLabel = activeAgent && activeAgent !== 'deepseek' ? activeAgent : 'DeepSeek'
  const columns = (terminalColumns ?? process.stdout.columns ?? 80) - (isFullscreenActive() ? 1 : 0)
  const padding = columns >= 50 ? 3 : 1
  const contentWidth = Math.max(1, columns - padding * 2)
  const compact = density === 'compact' || columns < 52
  const title = (sessionTitle || messages.find(message => message.role === 'user')?.content)?.replace(/\s+/g, ' ').trim() || null
  const [localChangesExpanded, setLocalChangesExpanded] = useState(false)
  const { diffFiles, diffIndexes } = useMemo(() => {
    const files = new Map<string, DiffFileSummary>()
    const indexes = new Set<number>()
    messages.forEach((message, index) => {
      if (message.role !== 'tool') return
      const diff = getDiffPayload(message.content)
      if (!diff) return
      const current = files.get(diff.path)
      files.set(diff.path, { path: diff.path, added: (current?.added ?? 0) + diff.added, removed: (current?.removed ?? 0) + diff.removed, latest: diff })
      indexes.add(index)
    })
    return { diffFiles: [...files.values()], diffIndexes: indexes }
  }, [messages])
  const inStep = stepToolFlags(messages)
  const activePromptIndex = assistantWorking ? messages.findLastIndex(message => message.role === 'user') : -1
  const displayMessages = fullMode
    ? messages.map((message, index): DisplayMessage => ({ kind: 'message', message, index }))
    : collapseToolGroups(getNormalMessageItems(messages))

  return (
    <TranscriptKeyboardContext.Provider value={actionsFocusable}>
    <Box flexDirection="column" paddingX={padding} marginBottom={compact ? 0 : 1}>
      <Header columns={contentWidth} cwd={cwd} title={title} agentName={headerAgent || (activeAgent !== 'deepseek' ? activeAgent : null)} theme={theme} />
      {displayMessages.map((item) => {
        if (item.kind === 'truncated') {
          const entries = messages.slice(item.start, item.end).filter((message, offset) => (
            item.start + offset !== item.index
            && (message.role !== 'tool' || showToolCalls)
          ))
          return <CollapsedWork key={`truncated-${item.index}`} entries={entries} theme={theme} columns={contentWidth}
            render={(message, index) => (
              <MessageItem key={index} message={message} theme={theme} agentLabel={agentLabel} showDiffs={showDiffs}
                showWordDiff={showWordDiff} compact fullMode columns={contentWidth - 4} reducedMotion={reducedMotion} onOpenDiff={onOpenDiff} />
            )}
          />
        }
        if (item.kind === 'group') {
          return showToolCalls
            ? <Box key={`group-${item.index}`} flexDirection="column" paddingLeft={inStep[item.index] ? 2 : 0}>
                <ToolGroupLine group={item.group} theme={theme}>
                  {item.messages.map((message, index) => (
                    <MessageItem key={index} message={message} theme={theme} agentLabel={agentLabel} columns={contentWidth}
                      compact fullMode reducedMotion={reducedMotion} />
                  ))}
                </ToolGroupLine>
              </Box>
            : null
        }
        const { message, index } = item
        // A model's running-step label can describe work that has not been authorized yet.
        if (approvalFor && message.role === 'step' && message.doneLabel) return null
        if (message.role === 'tool' && (!showToolCalls || (!fullMode && showDiffs && diffIndexes.has(index)))) return null
        const showDivider = fullMode && showToolCalls && shouldShowWorkDivider(messages, index)
        return (
          <Box key={`${message.role}-${index}`} flexDirection="column">
            {showDivider && <WorkDivider theme={theme} columns={contentWidth} />}
            <Box flexDirection="column" paddingLeft={inStep[index] ? 2 : 0}>
              <MessageItem message={message} theme={theme} agentLabel={agentLabel} showHeading={activePromptIndex < 0 || index <= activePromptIndex} showDiffs={showDiffs} showWordDiff={showWordDiff} compact={showDivider || compact} fullMode={fullMode} reducedMotion={reducedMotion} columns={contentWidth - (inStep[index] ? 2 : 0)} onOpenDiff={onOpenDiff} onCopyReply={onCopyReply} />
            </Box>
            {index === activePromptIndex && <AssistantReply content="" theme={theme} compact={compact} agentLabel={agentLabel} />}
            {message.role === 'assistant' && message.workedMs != null && (
              <Text color={colors.textSubtle}>{workedLine(message.workedMs, contentWidth, turnToolCount(messages, index))}</Text>
            )}
          </Box>
        )
      })}
      {approvalFor ? (
        <Text color={colors.warning}>
          Waiting for approval{approvalFor === 'shell' && diffFiles.length > 0 ? " · Deny won't undo edits" : ''}
        </Text>
      ) : liveTool && showToolCalls && (
        // Indented like a finished tool appended now; column so the row stretches and its status stays right-aligned.
        <Box flexDirection="column" paddingLeft={stepToolFlags([...messages, { role: 'tool', content: '' }]).at(-1) ? 2 : 0}>
          <ToolUseDisplay tool={liveTool} theme={theme} />
        </Box>
      )}
      {!approvalFor && thinkingText ? <LiveThinking content={thinkingText} fullMode={fullMode} startedAt={thinkingStartedAt} theme={theme} /> : null}
      {streamText ? (
        streamRole === 'terminal'
          ? <MessageItem message={{ role: 'terminal', content: streamText }} theme={theme} agentLabel={agentLabel} compact={compact} columns={contentWidth} />
          : <AssistantReply content={streamText} theme={theme} compact={compact} agentLabel={agentLabel} showHeading={activePromptIndex < 0} streaming />
      ) : null}
      {showDiffs && !fullMode && diffFiles.length > 0 && (
        <DiffFileList cwd={cwd} files={diffFiles} theme={theme} columns={contentWidth} compact={compact}
          showWordDiff={showWordDiff} expanded={changesExpanded ?? localChangesExpanded}
          onExpandedChange={onChangesExpandedChange ?? setLocalChangesExpanded} onOpenDiff={onOpenDiff} onOpenFile={onOpenFile} />
      )}
    </Box>
    </TranscriptKeyboardContext.Provider>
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
      <Text color={colors.textSubtle}>{`Thinking for ${formatThinkingSeconds(seconds)}...`}</Text>
    </Box>
  )
}
