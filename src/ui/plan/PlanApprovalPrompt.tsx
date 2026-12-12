import { useContext, useState, useRef } from 'react'
import { TerminalSizeContext } from '../../ink/components/TerminalSizeContext.js'
import useInput from '../../ink/hooks/use-input.js'
import type { Key } from '../../ink/events/input-event.js'
import { MarkdownText } from '../messages/MarkdownText.js'
import ScrollBox, { type ScrollBoxHandle } from '../../ink/components/ScrollBox.js'
import Box from '../../ink/components/Box.js'
import Text from '../../ink/components/Text.js'
import { getThemeColors, type ThemeName } from '../theme.js'

export type PlanApprovalResult =
  | { approved: true }
  | { approved: false; aborted: true }
  | { approved: false; aborted?: false; feedback: string }

const SELECT_OPTIONS = [
  { key: 'y', label: 'Yes, accept this plan' },
  { key: 'n', label: 'No, provide feedback' },
]

interface Props {
  planContent: string
  planSummary?: string
  theme: ThemeName
  onDecide: (result: PlanApprovalResult) => void
}

/** Shows a submitted plan in a scrollable box and asks the user to accept it (y) or reject it with typed feedback (n); Esc or Ctrl+C in the selector aborts. */
export function PlanApprovalPrompt({ planContent, planSummary, theme, onDecide }: Props) {
  const colors = getThemeColors(theme)
  const [phase, setPhase] = useState<'select' | 'feedback'>('select')
  const [selected, setSelected] = useState(0)
  const [feedbackText, setFeedbackText] = useState('')

  const scroll = useRef<ScrollBoxHandle | null>(null)
  const size = useContext(TerminalSizeContext)
  const rows = size?.rows ?? process.stdout.rows ?? 24
  const compact = rows < 24 || (size?.columns ?? process.stdout.columns ?? 80) < 64
  const scrollHeight = Math.min(20, Math.max(1, rows - (compact ? 6 : 17)))

  useInput((input: string, key: Key) => {
    if (key.pageDown || key.pageUp) { scroll.current?.scrollBy(key.pageDown ? 3 : -3); return }
    if (phase === 'select') {
      if (key.isPasted) return
      if (key.ctrl && input === 'c') {
        onDecide({ approved: false, aborted: true })
        return
      }
      if (input === 'y') { onDecide({ approved: true }); return }
      if (input === 'n') { setPhase('feedback'); return }
      if (key.upArrow) { setSelected((i) => (i - 1 + SELECT_OPTIONS.length) % SELECT_OPTIONS.length); return }
      if (key.downArrow) { setSelected((i) => (i + 1) % SELECT_OPTIONS.length); return }
      if (key.return) {
        if (selected === 0) { onDecide({ approved: true }); return }
        else { setPhase('feedback'); return }
      }
      if (key.escape) { onDecide({ approved: false, aborted: true }); return }
    }

    if (phase === 'feedback') {
      if (key.escape) { setPhase('select'); return }
      if (key.return) {
        const trimmed = feedbackText.trim()
        if (trimmed) onDecide({ approved: false, feedback: trimmed })
        return
      }
      if (key.backspace || key.delete) {
        setFeedbackText((t) => t.slice(0, -1))
        return
      }
      if (input && !key.ctrl && !key.meta) {
        setFeedbackText((t) => t + input)
      }
    }
  })

  if (compact) return <Box flexDirection="column" paddingX={1}>
    <Text color={colors.primary} bold wrap="truncate-end">Plan{planSummary ? ' · ' + planSummary : ''}</Text>
    <ScrollBox ref={scroll} height={scrollHeight} flexDirection="column">
      <MarkdownText content={planContent} theme={theme} />
    </ScrollBox>
    {phase === 'select' ? <>
      <Text>{selected === 0 ? '›' : ' '} y Accept   {selected === 1 ? '›' : ' '} n Feedback</Text>
      <Text color={colors.textDim}>PgUp/Dn read · Esc abort</Text>
    </> : <>
      <Text wrap="truncate-start">{feedbackText}█</Text>
      <Text color={colors.textDim}>Enter send · Esc back</Text>
    </>}
  </Box>

  return (
    <Box flexDirection="column" marginTop={1} marginBottom={1}>
      {planSummary && (
        <Box marginBottom={1} marginLeft={1}>
          <Text color={colors.primary} bold>{planSummary}</Text>
        </Box>
      )}

      <Box border borderStyle="rounded" borderColor={colors.primary} paddingLeft={2} paddingRight={2} flexDirection="column">
        <Text color={colors.primary}>{'◆ Plan'}</Text>
        <Box marginTop={1}>
          <ScrollBox ref={scroll} height={scrollHeight} flexDirection="column" width="100%">
            <MarkdownText content={planContent} theme={theme} />
          </ScrollBox>
        </Box>
      </Box>

      {phase === 'select' && (
        <>
          <Box flexDirection="column" marginTop={1} marginLeft={2}>
            {SELECT_OPTIONS.map((opt, i) => (
              <Box key={opt.key} flexDirection="row" gap={2}>
                <Text color={i === selected ? colors.primary : colors.text}>
                  {i === selected ? '❯' : ' '} [{opt.key}]
                </Text>
                <Text color={i === selected ? colors.primary : colors.textDim}>
                  {opt.label}
                </Text>
              </Box>
            ))}
          </Box>
          <Box marginLeft={2}>
            <Text color={colors.textDim}>{'  PgUp/Dn read · ↑↓ choose · Enter · Esc abort'}</Text>
          </Box>
        </>
      )}

      {phase === 'feedback' && (
        <>
          <Box
            border
            borderStyle="rounded"
            borderColor={colors.warning}
            paddingLeft={2}
            paddingRight={2}
            marginTop={1}
            flexDirection="column"
          >
            <Text color={colors.warning}>{'✎ Feedback (what should change?)'}</Text>
            <Box marginTop={1}>
              <Text>{feedbackText}<Text color={colors.primary}>{'█'}</Text></Text>
            </Box>
          </Box>
          <Box marginLeft={2}>
            <Text color={colors.textDim}>{'  Enter send  ·  Esc back'}</Text>
          </Box>
        </>
      )}
    </Box>
  )
}
