import Box from '../../../ink/components/Box.js'
import { ActionBox } from '../../design-system/ActionBox.js'
import Text from '../../../ink/components/Text.js'
import { stringWidth } from '../../../ink/stringWidth.js'
import { useThemeColors } from '../../design-system/ThemeProvider.js'

// Keep common completions readable in a narrow terminal. /help retains full descriptions.
const shortDescriptions: Record<string, string> = {
  '/model': 'Switch model',
  '/marketplace': 'Browse integrations',
  '/catalog': 'Browse integrations',
  '/memory': 'Manage memory',
  '/mem': 'Manage memory',
  '/mobile': 'Show mobile QR code',
}

interface CommandDropdownProps {
  matches: string[]
  selectedIdx: number
  columns: number
  rows: number
  descriptions?: Record<string, string>
  onSelect: (command: string) => void
}

/** Shows up to eight adjacent completions around the selection. */
export function CommandDropdown({ matches, selectedIdx, columns, rows, descriptions, onSelect }: CommandDropdownProps) {
  const colors = useThemeColors()
  const maxVisible = Math.max(1, Math.min(8, rows - 10))
  const start = Math.min(Math.max(0, selectedIdx - Math.floor(maxVisible / 2)), Math.max(0, matches.length - maxVisible))
  const visible = matches.slice(start, start + maxVisible)
  const label = (command: string) => descriptions && (shortDescriptions[command] ?? descriptions[command])
  const nameWidth = Math.min(Math.floor(Math.min(columns, 68) / 2), matches.reduce((max, command) => Math.max(max, stringWidth(command)), 11))
  const width = Math.min(columns, 68, Math.max(42, ...visible.map(command =>
    descriptions ? 4 + nameWidth + stringWidth(label(command) ?? '') : 3 + stringWidth(command))))

  return (
    <Box flexDirection="column" width={width}>
      {visible.map((command, index) => {
        const selected = start + index === selectedIdx
        const description = label(command)

        return (
          <ActionBox key={command} flexDirection="row" backgroundColor={selected ? colors.selectionBg : undefined} onClick={() => onSelect(command)}>
            <Box width={3} flexShrink={0}><Text color={colors.primary}>{selected ? '›' : ' '}</Text></Box>
            <Box width={description ? nameWidth : width - 3} flexShrink={0}>
              <Text color={selected ? colors.info : colors.textDim} bold={selected} wrap="truncate-end">{command}</Text>
            </Box>
            {description && width - nameWidth > 4 && (
              <Box marginLeft={1} flexShrink={1}>
                <Text color={selected ? colors.text : colors.textDim} wrap="truncate-end">{description}</Text>
              </Box>
            )}
          </ActionBox>
        )
      })}
    </Box>
  )
}
