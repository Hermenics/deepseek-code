import type { Cursor } from '../cursor/index.js'
import { wrapVisualLines } from '../cursor/MeasuredText.js'
import Box from '../../../ink/components/Box.js'
import { ActionBox } from '../../design-system/ActionBox.js'
import Text from '../../../ink/components/Text.js'
import { useThemeColors } from '../../design-system/ThemeProvider.js'

interface InputLineProps {
  cursor: Cursor
  columns: number
  placeholder?: string
  ghostText?: string
  suggestionKey?: string
  maxVisibleLines?: number
  prefix?: string
  prefixColor?: string
  showCursor?: boolean
  onAcceptSuggestion?: () => void
}

/** Width the input text wraps at inside `columns`; InputBox measures its cursor with this too, so ↑/↓ follow the drawn lines. */
export function inputWrapWidth(columns: number, prefixLen = 0): number {
  return Math.max(1, columns - 1 - prefixLen)
}

/** Renders the input text with a block cursor, word-wrapped to the terminal width and scrolled so the cursor stays inside a viewport of `maxVisibleLines` (default 10), with counts of hidden lines above/below. Empty input shows the ghost text or placeholder; otherwise ghost text trails the text (on multi-line input only when the cursor is on the last line). */
export function InputLine({
  cursor,
  columns,
  placeholder = 'Ask DeepSeek',
  ghostText,
  suggestionKey,
  maxVisibleLines,
  prefix = '',
  prefixColor = 'cyan',
  showCursor = true,
  onAcceptSuggestion,
}: InputLineProps) {
  const colors = useThemeColors()
  const value = cursor.text
  const cursorPos = cursor.offset
  const nextOffset = cursor.measuredText.nextOffset(cursorPos)
  const prefixLen = prefix.length
  const cursorColors = showCursor ? { color: colors.inputCursorText, backgroundColor: colors.inputCursorBg } : {}
  // Reserve one cell for the caret at the end of a line.
  const wrapWidth = inputWrapWidth(columns, prefixLen)

  if (value === '') {
    return (
      <>
        {prefix && <Text color={prefixColor}>{prefix}</Text>}
        <Text {...cursorColors}>{' '}</Text>
        <ActionBox flexShrink={1} onClick={onAcceptSuggestion}>
          <Text color={ghostText ? colors.textInactive : colors.textDim} wrap="truncate-end">{ghostText ?? placeholder}</Text>
          {onAcceptSuggestion && suggestionKey && columns >= 40 && (
            <Box flexShrink={0}><Text color={colors.textDim}>{'  ' + suggestionKey + ' insert'}</Text></Box>
          )}
        </ActionBox>
      </>
    )
  }

  const maxVisible = maxVisibleLines ?? 10

  // Newlines (Shift+Enter) and word wrap, shared with cursor movement
  const visualLines = wrapVisualLines(value, wrapWidth).map(({ start, end }) => ({
    text: value.slice(start, end),
    offsetInValue: start,
  }))

  // Single line, no wrap needed — use simple rendering
  if (visualLines.length === 1 && !value.includes('\n')) {
    const beforeCursor = value.slice(0, cursorPos)
    const atCursor = value.slice(cursorPos, nextOffset) || ' '
    const afterCursor = value.slice(nextOffset)
    return (
      <>
        {prefix && <Text color={prefixColor}>{prefix}</Text>}
        <Text>{beforeCursor}</Text>
        <Text {...cursorColors}>{atCursor}</Text>
        <Text>{afterCursor}</Text>
        {ghostText && <Text color={colors.textInactive}>{ghostText}</Text>}
      </>
    )
  }

  // Find which visual line the cursor is on
  let cursorVisualLineIdx = visualLines.length - 1
  for (let i = 0; i < visualLines.length; i++) {
    const vl = visualLines[i]!
    const nextStart = i + 1 < visualLines.length ? visualLines[i + 1]!.offsetInValue : value.length + 1
    if (cursorPos >= vl.offsetInValue && cursorPos < nextStart) {
      cursorVisualLineIdx = i
      break
    }
  }

  // Viewport scrolling
  const half = Math.floor(maxVisible / 2)
  const viewStart = Math.max(0, Math.min(cursorVisualLineIdx - half, visualLines.length - maxVisible))
  const viewEnd = Math.min(visualLines.length, viewStart + maxVisible)
  const hiddenAbove = viewStart
  const hiddenBelow = visualLines.length - viewEnd

  const visibleLines = visualLines.slice(viewStart, viewEnd)

  return (
    <Box flexDirection="column">
      {hiddenAbove > 0 && (
        <Text color={colors.textDim}>{`  ↑ ${hiddenAbove} more line${hiddenAbove > 1 ? 's' : ''}`}</Text>
      )}
      {visibleLines.map((vl, vi) => {
        const globalVi = viewStart + vi
        const lineEnd = vl.offsetInValue + vl.text.length
        const cursorInLine = globalVi === cursorVisualLineIdx && cursorPos <= lineEnd

        const linePrefix = globalVi === 0 ? prefix : ' '.repeat(prefixLen)
        const linePrefixColor = globalVi === 0 && prefix ? prefixColor : undefined

        if (!cursorInLine) {
          return (
            <Box key={globalVi} flexDirection="row">
              {linePrefix && <Text color={linePrefixColor}>{linePrefix}</Text>}
              <Text>{vl.text || ' '}</Text>
            </Box>
          )
        }

        const localPos = cursorPos - vl.offsetInValue
        const before = vl.text.slice(0, localPos)
        const at = vl.text.slice(localPos, nextOffset - vl.offsetInValue) || ' '
        const after = vl.text.slice(nextOffset - vl.offsetInValue)
        const isLastVisualLine = globalVi === visualLines.length - 1

        return (
          <Box key={globalVi} flexDirection="row">
            {linePrefix && <Text color={linePrefixColor}>{linePrefix}</Text>}
            <Text>{before}</Text>
            <Text {...cursorColors}>{at}</Text>
            <Text>{after}</Text>
            {isLastVisualLine && ghostText && <Text color="#555555">{ghostText}</Text>}
          </Box>
        )
      })}
      {hiddenBelow > 0 && (
        <Text color={colors.textDim}>{`  ↓ ${hiddenBelow} more line${hiddenBelow > 1 ? 's' : ''}`}</Text>
      )}
    </Box>
  )
}
