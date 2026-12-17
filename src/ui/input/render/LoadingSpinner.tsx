import { useState, useEffect } from 'react'
import Box from '../../../ink/components/Box.js'
import Text from '../../../ink/components/Text.js'
import { useThemeColors } from '../../design-system/ThemeProvider.js'

// Sonar pulse, echoing the whale mascot.
const SPINNER = ['◌', '○', '◎', '◉', '◎', '○']

const activities = new Map(Object.entries({
  read_file: 'Reading files', read_folder: 'Listing files', git: 'Running Git',
  write_file: 'Writing a file', patch_file: 'Applying edits', edit_file: 'Editing a file',
  shell: 'Running a command', glob: 'Finding files', grep: 'Searching files',
  web_fetch: 'Reading a page', web_search: 'Searching the web', subagent: 'Running a subagent',
  todo: 'Updating tasks', update_knowledge: 'Updating memory',
}))

/** Describe only observed activity. The count resets when a new turn starts. */
export function pickLoadingMessage(phase: string, toolCallCount: number, activeTool?: string | null): string {
  if (phase === 'refining') return 'Refining prompt'
  const label = phase === 'tool_calling' ? 'Preparing a tool call'
    : activeTool ? activities.get(activeTool) ?? `Running ${activeTool}`
    : phase === 'thinking' ? 'Thinking' : 'Working'
  return toolCallCount ? `${label} · ${toolCallCount} tool call${toolCallCount === 1 ? '' : 's'}` : label
}

interface LoadingSpinnerProps {
  toolCallCount: number
  phase: 'idle' | 'thinking' | 'refining' | 'tool_calling' | 'executing'
  /** Tool currently in flight, if any. */
  activeTool?: string | null
  reducedMotion?: boolean
  startedAt?: number | null
  abortKey?: string
}

/** Renders the working indicator: a clock-driven spinner glyph, a phase- or tool-specific message and a Ctrl+C hint. */
export function LoadingSpinner({ toolCallCount, phase, activeTool, startedAt, reducedMotion, abortKey }: LoadingSpinnerProps) {
  const colors = useThemeColors()
  const [mounted] = useState(Date.now)
  const [now, setNow] = useState(Date.now)
  const [frame, setFrame] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    if (reducedMotion) return
    const timer = setInterval(() => setFrame((current) => current + 1), 125)
    return () => clearInterval(timer)
  }, [reducedMotion])
  const seconds = Math.max(0, Math.floor((now - (startedAt ?? mounted)) / 1000))
  return (
    <Box flexDirection="row" gap={1} paddingX={1}>
      <Text color={colors.primary}>{reducedMotion ? '·' : SPINNER[frame % SPINNER.length]}</Text>
      <Box flexGrow={1} flexShrink={1}>
        <Text color={colors.textDim} wrap="truncate-end">{pickLoadingMessage(phase, toolCallCount, activeTool)}</Text>
      </Box>
      <Text color={colors.textSubtle}>{seconds}s{abortKey ? ' · ' + abortKey + ' stop' : ''}</Text>
    </Box>
  )
}
