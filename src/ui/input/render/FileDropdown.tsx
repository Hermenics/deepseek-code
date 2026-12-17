import Box from '../../../ink/components/Box.js'
import { ActionBox } from '../../design-system/ActionBox.js'
import Text from '../../../ink/components/Text.js'
import path from 'path'
import { useThemeColors } from '../../design-system/ThemeProvider.js'

interface FileDropdownProps {
  files: string[]
  selectedIdx: number
  columns: number
  rows: number
  searching: boolean
  onSelect: (filePath: string) => void
}

/** Renders the @-mention file completion list, or its search/empty state. */
export function FileDropdown({ files, selectedIdx, columns, rows, searching, onSelect }: FileDropdownProps) {
  const colors = useThemeColors()
  const maxVisible = Math.max(1, Math.min(6, rows - 10))
  const width = Math.min(columns, 56)
  const start = Math.min(Math.max(0, selectedIdx - Math.floor(maxVisible / 2)), Math.max(0, files.length - maxVisible))

  if (files.length === 0) {
    return <Text color={colors.textDim} wrap="truncate-end">{searching ? 'Searching files…' : 'No files found'}</Text>
  }

  return (
    <Box flexDirection="column" width={width}>
      {files.slice(start, start + maxVisible).map((filePath, index) => {
        const selected = start + index === selectedIdx
        const fileName = path.basename(filePath)
        const dirName = path.dirname(filePath) === '.' ? '' : path.dirname(filePath)

        return (
          <ActionBox key={filePath} flexDirection="row" backgroundColor={selected ? colors.selectionBg : undefined} onClick={() => onSelect(filePath)}>
            <Box width={3} flexShrink={0}><Text color={colors.primary}>{selected ? '›' : ' '}</Text></Box>
            <Box flexShrink={1}><Text color={selected ? colors.info : colors.text} bold={selected} wrap="truncate-end">{fileName}</Text></Box>
            {dirName && <Box marginLeft={1} flexShrink={1}><Text color={colors.textDim} wrap="truncate-start">{dirName}</Text></Box>}
          </ActionBox>
        )
      })}
    </Box>
  )
}
