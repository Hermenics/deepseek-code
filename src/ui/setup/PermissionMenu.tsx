import { useContext, useState } from 'react'
import { TerminalSizeContext } from '../../ink/components/TerminalSizeContext.js'
import Box from '../../ink/components/Box.js'
import Text from '../../ink/components/Text.js'
import useInput from '../../ink/hooks/use-input.js'
import wrapText from '../../ink/wrap-text.js'
import { formatPermissionsReport, type PermissionsReportInput } from '../../permissions/explain.js'
import { safeDisplayText } from '../../utils/terminalPreview.js'
import { ActionBox } from '../design-system/ActionBox.js'
import { useThemeColors } from '../design-system/ThemeProvider.js'
import { MODES, MODE_LABELS, getToolsForMode, type InteractionMode } from '../interactionMode.js'

const descriptions: Record<InteractionMode, string> = {
  plan: 'Explore and submit a plan for approval.',
  review: 'Inspect code without editing files.',
  build: 'Edit files and request shell access.',
  auto: 'Run workflows with fewer prompts.',
}

interface Props {
  info: PermissionsReportInput
  onMode(mode: InteractionMode): void
  onConfig(): void
  onClose(): void
}

/** A view of the current policy. Mode changes last for this chat only. */
export function PermissionMenu({ info, onClose, onMode, onConfig }: Props) {
  const colors = useThemeColors()
  const size = useContext(TerminalSizeContext)
  const columns = Math.max(1, Math.min(96, (size?.columns ?? 80) - 4))
  const height = Math.max(1, (size?.rows ?? 24) - 4)
  const [selection, select] = useState(info.mode)
  const [confirm, setConfirm] = useState(false)
  const [rules, setRules] = useState(false)
  const [offset, setOffset] = useState(0)
  const lines = rules ? wrapText(safeDisplayText(formatPermissionsReport({
    ...info, modeTools: getToolsForMode(info.mode),
  })).replaceAll('**', ''), columns, 'wrap-trim').split('\n') : []
  const last = Math.max(0, lines.length - height)
  const top = Math.min(offset, last)
  const toggle = () => { setRules(!rules); setOffset(0) }
  const choose = (mode: InteractionMode) => {
    select(mode)
    if (mode === 'auto' && info.mode !== 'auto') setConfirm(true)
    else onMode(mode)
  }
  useInput((input, key) => {
    if (key.isPasted) return
    if (confirm) {
      if (key.escape || input === 'n' || (key.ctrl && input === 'c')) setConfirm(false)
      else if (input === 'y') onMode('auto')
      return
    }
    if (key.escape || input === 'q' || (key.ctrl && input === 'c')) return onClose()
    if (key.tab) return toggle()
    if (input === 'c' && !key.ctrl) return onConfig()
    if (rules) {
      const delta = key.upArrow ? -1 : key.downArrow ? 1 : key.wheelUp ? -3 : key.wheelDown ? 3
        : key.pageUp ? -height : key.pageDown ? height : key.home ? -last : key.end ? last : 0
      if (delta) setOffset(Math.max(0, Math.min(last, top + delta)))
      return
    }
    if (key.return) return choose(selection)
    const step = key.upArrow || key.wheelUp ? -1 : key.downArrow || key.wheelDown ? 1 : 0
    if (step) select(MODES[(MODES.indexOf(selection) + MODES.length + step) % MODES.length]!)
  })
  return <Box marginX={2} flexDirection="column" width={columns}>
    <Box justifyContent="space-between">
      <Text color={colors.primary} bold>Permissions</Text>
      <Text>Current · {MODE_LABELS[info.mode]}</Text>
    </Box>
    <Text color={colors.textInactive}>{'─'.repeat(columns)}</Text>
    {confirm ? <>
      <Text color={colors.warning} bold>Enable Auto for this chat?</Text>
      <Text>Workflows can run without a separate approval. Deny rules and high-risk checks still apply.</Text>
      <Box marginTop={1}>
        <ActionBox onClick={() => onMode('auto')}><Text color={colors.warning}>y Enable Auto</Text></ActionBox>
        <Text>   </Text>
        <ActionBox onClick={() => setConfirm(false)}><Text>Esc cancel</Text></ActionBox>
      </Box>
    </> : <>
      {rules ? <Box flexDirection="column" height={height}>
        {lines.slice(top, top + height).map((line, i) => <Text key={i} wrap="truncate-end">{line}</Text>)}
      </Box> : <>
        {MODES.map(mode => <Box key={mode} onMouseEnter={() => select(mode)} onClick={() => choose(mode)}
          backgroundColor={selection === mode ? colors.selectionBg : undefined}>
          <Box width={11} flexShrink={0}>
            <Text color={selection === mode ? colors.info : colors.text}>{selection === mode ? '› ' : '  '}{MODE_LABELS[mode]}</Text>
          </Box>
          <Text color={selection === mode ? colors.text : colors.textDim} wrap="truncate-end">{descriptions[mode]}</Text>
        </Box>)}
        <Text dimColor wrap="truncate-end">{info.permissions?.allow?.length ?? 0} allow · {info.permissions?.deny?.length ?? 0} deny · {info.sessionApproved.length} session approvals</Text>
        <Text dimColor wrap="truncate-end">↑↓ move · Enter select for this chat</Text>
      </>}
      <Text color={colors.textInactive}>{'─'.repeat(columns)}</Text>
      <Box>
        <ActionBox onClick={toggle}><Text color={colors.primary}>Tab {rules ? 'modes' : 'rules'}</Text></ActionBox>
        <Text dimColor> · </Text>
        <ActionBox onClick={onConfig}><Text dimColor>c configure</Text></ActionBox>
        <Text dimColor> · </Text>
        <ActionBox onClick={onClose}><Text dimColor>Esc close</Text></ActionBox>
        {rules && last > 0 && columns > 49 && <Text dimColor>  ↑↓ {top + 1}–{top + height}/{lines.length}</Text>}
      </Box>
    </>}
  </Box>
}
