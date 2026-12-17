import { useMemo } from 'react'
import { previewLine, safeDisplayText } from '../../utils/terminalPreview.js'
import { getThemeColors } from '../theme.js'
import { STATUS_ICONS } from '../theme.js'
import type { ThemeName } from '../theme.js'
import { DIFF_MAX_LINES } from '../../constants.js'
import Box from '../../ink/components/Box.js'
import { ActionBox } from '../design-system/ActionBox.js'
import Text from '../../ink/components/Text.js'
import { stringWidth } from '../../ink/stringWidth.js'
import { expandTabs } from '../../ink/tabstops.js'
import wrapText from '../../ink/wrap-text.js'
import { computeWordDiff } from './colorDiff.js'
import { ToolLabel } from './ToolLabel.js'
import { TranscriptAction } from './TranscriptAction.js'

interface DiffLine { type: 'added' | 'removed' | 'context'; text: string; lineNo: number }

interface Props {
  path: string
  added: number
  removed: number
  firstChanged: number
  lines: DiffLine[]
  theme: ThemeName
  onOpen?: () => void
  showWordDiff?: boolean
  inline?: boolean
  columns?: number
}

/** Drops a leading unified-diff sigil (`+`, `-` or space) from a line's text. */
function stripSigil(text: string): string {
  return text.startsWith('+') || text.startsWith('-') || text.startsWith(' ')
    ? text.slice(1)
    : text
}

const DIFF_PREVIEW_LINES = 6

/** Inline file-write diff with a clickable header, line-numbered gutter and word-level highlights on removed/added line pairs; shows at most DIFF_MAX_LINES lines plus a "more lines" note. */
export function DiffView({ path, added, removed, firstChanged, lines, theme, onOpen, showWordDiff = true, inline = false, columns = process.stdout.columns ?? 80 }: Props) {
  const colors = getThemeColors(theme)
  const label = previewLine(path)
  const filename = label.split('/').pop() ?? label

  const visibleLines = useMemo(() => {
    const start = Math.max(0, lines.findIndex(line => line.type !== 'context'))
    if (!inline) return lines.slice(Math.max(0, start - 3), Math.max(0, start - 3) + DIFF_MAX_LINES)
    const nextContext = lines.findIndex((line, index) => index > start && line.type === 'context')
    const hunk = lines.slice(start, nextContext < 0 ? undefined : nextContext)
    return [...hunk.filter(line => line.type === 'removed'), ...hunk.filter(line => line.type === 'added')].slice(0, DIFF_PREVIEW_LINES)
  }, [lines, inline])
  const hiddenLines = inline
    ? added + removed - visibleLines.length
    : lines.length - visibleLines.length

  const displayText = (text: string) => expandTabs(safeDisplayText(stripSigil(text)).replaceAll('\n', ' '))
  const maxLineNo = visibleLines.reduce((max, l) => Math.max(max, l.lineNo), 0)
  const lineNoWidth = Math.max(String(maxLineNo).length, 2)
  const gutterWidth = lineNoWidth + 4
  const contentWidth = Math.max(1, columns - gutterWidth)

  // Build paired index: for each removed line immediately followed by an added line
  const pairedWith = useMemo(() => {
    const pairs = new Map<number, number>()
    for (let i = 0; i < visibleLines.length - 1; i++) {
      if (visibleLines[i].type === 'removed' && visibleLines[i + 1].type === 'added') {
        pairs.set(i, i + 1)
        pairs.set(i + 1, i)
      }
    }
    return pairs
  }, [visibleLines])

  return (
    <Box flexDirection="column" marginTop={inline ? 0 : 1}>
      {!inline && <>
        <ActionBox flexDirection="row" gap={1} paddingLeft={2} onClick={onOpen}>
          <Text color={colors.primary}>{STATUS_ICONS.tool}</Text>
          <ToolLabel name="Write" arg={label} theme={theme} />
        </ActionBox>
        <Box paddingLeft={4}>
          <Text color={colors.success}>{'+' + added}</Text>
          <Text color={colors.textDim}>{' / '}</Text>
          <Text color={colors.error}>{'-' + removed}</Text>
          <Text color={colors.textDim}>{' at L' + firstChanged + ' in ' + filename}</Text>
        </Box>
      </>}

      {/* Diff lines */}
      <Box flexDirection="column" marginTop={inline ? 0 : 1}>
        {visibleLines.map((line, i) => {
          const isAdd = line.type === 'added'
          const isDel = line.type === 'removed'
          const sigil = isAdd ? '+' : isDel ? '−' : ' '
          const bgColor = isAdd ? colors.diffAdded : isDel ? colors.diffRemoved : undefined
          const defaultTextColor = isAdd ? colors.success : isDel ? colors.error : colors.textDim

          const truncated = wrapText(displayText(line.text), contentWidth, 'truncate-end')
          const padding = ' '.repeat(Math.max(0, contentWidth - stringWidth(truncated)))

          const lineNoStr = String(line.lineNo).padStart(lineNoWidth)

          const partnerIdx = pairedWith.get(i)
          const hasPair = partnerIdx !== undefined

          // Word-level diff for paired lines — use truncated text to avoid quadratic work on long lines
          let wordSegments: ReturnType<typeof computeWordDiff> | null = null
          if (showWordDiff && hasPair && (isAdd || isDel)) {
            const removedLine = isDel ? line : visibleLines[partnerIdx!]
            const addedLine = isAdd ? line : visibleLines[partnerIdx!]
            const truncRem = wrapText(displayText(removedLine.text), contentWidth, 'truncate-end')
            const truncAdd = wrapText(displayText(addedLine.text), contentWidth, 'truncate-end')
            wordSegments = computeWordDiff(truncRem, truncAdd)
          }

          const segments = wordSegments
            ? (isDel ? wordSegments.removed : wordSegments.added)
            : null

          return (
            <Box key={i} flexDirection="row">
              {/* Gutter */}
              <Text backgroundColor={bgColor} color={colors.textSubtle} dimColor={!isAdd && !isDel}>
                {' ' + lineNoStr + ' ' + sigil + ' '}
              </Text>
              {/* Code content */}
              {segments ? (
                <Box flexDirection="row">
                  {segments.map((seg, si) => {
                    const isChanged = (isDel && seg.type === 'removed') || (isAdd && seg.type === 'added')
                    return (
                      <Text
                        key={si}
                        backgroundColor={bgColor}
                        color={defaultTextColor}
                        bold={isChanged}
                      >
                        {seg.text}
                      </Text>
                    )
                  })}
                  <Text backgroundColor={bgColor} color={defaultTextColor}>{padding}</Text>
                </Box>
              ) : (
                <Text backgroundColor={bgColor} color={defaultTextColor}>
                  {truncated + padding}
                </Text>
              )}
            </Box>
          )
        })}
        {hiddenLines > 0 && (inline && onOpen
          ? <TranscriptAction onPress={onOpen}>
              {focused => <Text color={colors.info} underline={focused}>{`… ${hiddenLines} more lines`}</Text>}
            </TranscriptAction>
          : <Box paddingLeft={2}><Text color={colors.textDim}>{`… ${hiddenLines} more lines`}</Text></Box>
        )}
      </Box>
    </Box>
  )
}
