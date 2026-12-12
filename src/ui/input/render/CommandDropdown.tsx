import Box from '../../../ink/components/Box.js'
import Text from '../../../ink/components/Text.js'
import { useThemeColors } from '../../design-system/ThemeProvider.js'
interface CommandDropdownProps {
  matches: string[]
  selectedIdx: number
  columns: number
  descriptions?: Record<string, string>
}

/** Renders the slash-command completion list: a window of up to 6 rows kept around the selected match, each with its description truncated to the terminal width. */
export function CommandDropdown({ matches, selectedIdx, columns, descriptions = {} }: CommandDropdownProps) {
  const colors = useThemeColors()
  const MAX_VISIBLE = Math.max(1, Math.min(6, (process.stdout.rows ?? 24) - 7))
  const total = matches.length
  const CMD_WIDTH = 22
  const descMaxLen = Math.max(10, columns - CMD_WIDTH - 4)

  const half = Math.floor(MAX_VISIBLE / 2)
  let start = Math.max(0, selectedIdx - half)
  const end = Math.min(total, start + MAX_VISIBLE)
  if (end - start < MAX_VISIBLE) start = Math.max(0, end - MAX_VISIBLE)
  const visible = matches.slice(start, end)

  return (
    <Box flexDirection="column">
      {visible.map((cmd, vi) => {
        const i = start + vi
        const isSelected = i === selectedIdx
        const desc = descriptions[cmd] ?? ''
        if (columns < 64) return <Text key={cmd} bold={isSelected} color={isSelected ? colors.primary : colors.text} wrap="truncate-end">
          {isSelected ? '› ' : '  '}{cmd}{isSelected && desc ? ' · ' + desc : ''}
        </Text>
        const truncDesc = desc.length > descMaxLen ? desc.slice(0, descMaxLen - 1) + '…' : desc
        return (
          <Box key={vi} flexDirection="row">
            <Text color={isSelected ? colors.primary : colors.rule}>{isSelected ? '› ' : '│ '}</Text>
            <Text color={isSelected ? colors.primary : undefined}>{cmd.padEnd(CMD_WIDTH)}</Text>
            <Text color={isSelected ? colors.primary : colors.textDim}>{truncDesc}</Text>
          </Box>
        )
      })}
    </Box>
  )
}
