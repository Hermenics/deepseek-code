import { useContext, useMemo, useState } from 'react'
import Box from '../../ink/components/Box.js'
import Text from '../../ink/components/Text.js'
import { TerminalSizeContext } from '../../ink/components/TerminalSizeContext.js'
import useInput from '../../ink/hooks/use-input.js'
import { stringWidth } from '../../ink/stringWidth.js'
import wrapText from '../../ink/wrap-text.js'
import sliceAnsi from '../../utils/sliceAnsi.js'
import { previewLine, safeDisplayText } from '../../utils/terminalPreview.js'
import { ActionBox } from '../design-system/ActionBox.js'
import { getThemeColors, type ThemeName } from '../theme.js'

export interface DiffLine { type: 'added' | 'removed' | 'context'; text: string; lineNo: number }
export type DiffContent = { path: string; lines: DiffLine[] } | { path: string; patch: string }
export type DiffDialogProps = DiffContent & {
  onClose: () => void
  theme: ThemeName
  split?: boolean
  onToggleSize?: () => void
}
type Row = { text: string; type: DiffLine['type'] | 'heading' | 'meta'; file?: boolean }

function patchLine(text: string): Row {
  const file = /^(?:Untracked ·|diff --git )/.test(text)
  const heading = file || /^(?:Staged$|Unstaged$|--- |\+\+\+ )/.test(text)
  return {
    file,
    text: text.replaceAll('\t', '    '),
    type: heading ? 'heading' : /^(?:@@ |index )/.test(text) ? 'meta'
      : text.startsWith('+') ? 'added' : text.startsWith('-') ? 'removed' : 'context',
  }
}

/** Only collapse the repeated paths in a normal edit. Preserve renames, modes, and binary metadata. */
function patchRows(patch: string): Row[] {
  const raw = patch.split('\n')
  const rows: Row[] = []
  for (let i = 0; i < raw.length; i++) {
    const text = raw[i]!
    if (text.startsWith('diff --git ') && /^index [a-f0-9]+\.\.[a-f0-9]+ [0-7]+$/.test(raw[i + 1] ?? '')
        && raw[i + 2]?.startsWith('--- a/')) {
      const name = raw[i + 2]!.slice(6)
      if (text === 'diff --git a/' + name + ' b/' + name && raw[i + 3] === '+++ b/' + name) {
        rows.push({ text: name, type: 'heading', file: true })
        i += 3
        continue
      }
    }
    rows.push(patchLine(text))
  }
  return rows
}

function editLines(lines: DiffLine[]): Row[] {
  const width = lines.reduce((size, line) => Math.max(size, String(line.lineNo).length), 2)
  return lines.map(line => {
    const number = line.type === 'removed' ? '' : String(line.lineNo)
    const sign = line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' '
    const text = safeDisplayText(line.text).replace(/^[+ -]/, '').replaceAll('\t', '    ').replaceAll('\n', ' ')
    return { type: line.type, text: number.padStart(width) + ' ' + sign + ' ' + text }
  })
}

/** Render a single viewport for both tool edits and local Git reviews. */
export function DiffDialog(props: DiffDialogProps) {
  const { path, theme, onClose, split, onToggleSize } = props
  const colors = getThemeColors(theme)
  const size = useContext(TerminalSizeContext)
  const padding = split ? 1 : 2
  const columns = Math.max(1, (size?.columns ?? process.stdout.columns ?? 80) - padding * 2)
  const height = Math.max(1, (size?.rows ?? process.stdout.rows ?? 24) - 4)
  const data = 'patch' in props ? props.patch : props.lines
  const { lines, width, files } = useMemo(() => {
    const lines = typeof data === 'string' ? patchRows(data) : editLines(data)
    if (!lines.length) lines.push({ type: 'context', text: 'No changes to display.' })
    const files: number[] = []
    let width = 0
    for (const [index, line] of lines.entries()) {
      if (line.file) files.push(index)
      width = Math.max(width, stringWidth(line.text))
    }
    return { lines, width, files }
  }, [data])
  const [offset, setOffset] = useState(() => typeof data === 'string' ? 0
    : Math.max(0, data.findIndex(line => line.type !== 'context') - 3))
  const [pan, setPan] = useState(0)
  const last = Math.max(0, lines.length - height)
  const top = Math.min(offset, last)
  const right = Math.max(0, width - columns)
  const left = Math.min(pan, right)
  const scroll = (n: number) => setOffset(old => Math.min(last, Math.max(0, Math.min(old, last) + n)))
  useInput((input, key) => {
    if (key.isPasted) return
    if (key.escape || key.return || input === 'q' || (key.ctrl && input === 'c')) return onClose()
    if (input === 'f' && !key.ctrl && !key.meta) return onToggleSize?.()
    if (key.home) { setOffset(0); setPan(0) }
    if (key.end) setOffset(last)
    if (key.pageUp || key.pageDown) scroll((key.pageUp ? -1 : 1) * Math.max(1, height - 1))
    if (key.upArrow || key.downArrow) scroll(key.upArrow ? -1 : 1)
    if (key.wheelUp || key.wheelDown) scroll(key.wheelUp ? -3 : 3)
    if (key.leftArrow || key.rightArrow) {
      const step = (key.leftArrow ? -1 : 1) * Math.max(1, Math.floor(columns / 3))
      setPan(old => Math.max(0, Math.min(right, Math.min(old, right) + step)))
    }
    if (key.tab && files.length > 1) {
      const target = key.shift ? files.findLast(n => n < top) ?? files.at(-1)! : files.find(n => n > top) ?? 0
      setOffset(top === last && !key.shift ? 0 : target)
      setPan(0)
    }
  })

  const range = (top + 1) + '–' + Math.min(lines.length, top + height) + '/' + lines.length
  const compact = columns < 58
  const tips = [last && (compact ? '↑↓' : '↑↓ scroll'), right && (compact ? '←→' : '←→ pan'),
    last && files.length > 1 && 'Tab file'].filter(Boolean).join('  ')
  return <Box flexDirection="column" paddingX={padding}>
    <Box justifyContent="space-between">
      <Text bold color={colors.primary} wrap="truncate-middle">{wrapText(previewLine(path), Math.max(1, columns - range.length - 2), 'truncate-middle')}</Text>
      <Text color={colors.textDim}>{range}</Text>
    </Box>
    <Text color={colors.rule}>{'─'.repeat(columns)}</Text>
    <Box height={height} flexDirection="column">
      {lines.slice(top, top + height).map(({ type, text }, i) => {
        const color = type === 'added' ? colors.success : type === 'removed' ? colors.error
          : type === 'heading' ? colors.primary : type === 'meta' ? colors.textDim : colors.text
        return <Text key={top + i} color={color} bold={type === 'heading'} wrap="truncate-end">
          {wrapText(left ? sliceAnsi(text, left) : text, columns, 'truncate-end') || ' '}
        </Text>
      })}
    </Box>
    <Text color={colors.rule}>{'─'.repeat(columns)}</Text>
    <Box gap={2}>
      <ActionBox onClick={onClose} flexShrink={0}><Text color={colors.info}>Esc close</Text></ActionBox>
      {onToggleSize && <ActionBox onClick={onToggleSize} flexShrink={0}>
        <Text color={colors.info}>{split ? 'f expand' : 'f split'}</Text>
      </ActionBox>}
      <Text color={colors.textDim} wrap="truncate-end">{tips}</Text>
    </Box>
  </Box>
}
