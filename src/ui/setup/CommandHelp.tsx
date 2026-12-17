import { useContext, useMemo, useState } from 'react'
import { COMMAND_DESCRIPTIONS, COMMAND_SUGGESTIONS, commandName, HELP_TEXT } from '../../commands.js'
import { getCustomCommandDescriptions } from '../../commands/custom.js'
import { getWorkflowCommandDescriptions } from '../../workflows/commands.js'
import { TerminalSizeContext } from '../../ink/components/TerminalSizeContext.js'
import Box from '../../ink/components/Box.js'
import Text from '../../ink/components/Text.js'
import useInput from '../../ink/hooks/use-input.js'
import { previewLine, safeDisplayText } from '../../utils/terminalPreview.js'
import { ActionBox } from '../design-system/ActionBox.js'
import { useThemeColors } from '../design-system/ThemeProvider.js'
import { getMatches } from '../input/commandMatches.js'

const syntax = new Map(HELP_TEXT.split('\n').map(line => line.trim().split(/\s{2,}/)[0]!)
  .filter(line => line.startsWith('/')).map(line => [line.split(' ')[0], line]))

/** Use the current workspace's command list. Choosing a row edits a draft and never runs it. */
export function CommandHelp({ onClose, onInsert }: { onClose(): void; onInsert(command: string): void }) {
  const colors = useThemeColors()
  const size = useContext(TerminalSizeContext)
  const columns = Math.max(1, Math.min(104, (size?.columns ?? 80) - 4))
  const rows = size?.rows ?? 24
  const count = Math.max(1, rows - 6)
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const entries = useMemo(() => {
    const descriptions = { ...getCustomCommandDescriptions(), ...getWorkflowCommandDescriptions(), ...COMMAND_DESCRIPTIONS }
    return getMatches('/').filter(name => name !== '/help').map(name => ({
      name,
      description: previewLine(descriptions[name]),
      aliases: COMMAND_SUGGESTIONS.filter(alias => alias !== name && commandName(alias) === commandName(name)),
    }))
  }, [])
  const term = query.toLowerCase().replace(/^\//, '').trim()
  const matches = entries.flatMap(item => {
    const names = [item.name, ...item.aliases].map(label => label.slice(1).toLowerCase())
    const rank = names.includes(term) ? 0 : names.some(name => name.startsWith(term)) ? 1
      : names.some(name => name.includes(term)) ? 2 : item.description.toLowerCase().includes(term) ? 3 : -1
    return rank < 0 ? [] : [{ ...item, rank }]
  }).sort((a, b) => a.rank - b.rank)
  const current = matches[index]
  const first = Math.min(Math.floor(index / count) * count, Math.max(0, matches.length - count))
  const move = (step: number) => {
    if (matches.length) setIndex(Math.min(matches.length - 1, Math.max(0, index + step)))
  }
  useInput((input, key) => {
    if (key.escape || (key.ctrl && input === 'c')) return onClose()
    if (!key.isPasted && key.return) { if (current) onInsert(current.name); return }
    if (key.downArrow || key.upArrow) return move(key.downArrow ? 1 : -1)
    if (key.wheelUp || key.wheelDown) return move(key.wheelUp ? -3 : 3)
    if (key.pageDown || key.pageUp) return move(key.pageDown ? count : -count)
    if (key.home || key.end) return move(key.home ? -matches.length : matches.length)
    if (key.ctrl && input === 'u') setQuery('')
    else if (key.delete || key.backspace) setQuery(value => Array.from(value).slice(0, -1).join(''))
    else if (input && !key.ctrl && !key.meta && !key.tab) setQuery(value => (value + safeDisplayText(input).replace(/\s+/g, ' ')).slice(0, 120))
    else return
    setIndex(0)
  })
  const nameWidth = Math.max(6, Math.min(17, Math.floor(columns / 3)))
  return <Box flexDirection="column" marginX={2} width={columns}>
    <Box justifyContent="space-between">
      <Text color={colors.primary} bold>Search commands</Text>
      <Text dimColor>{current ? index + 1 : 0}/{matches.length}</Text>
    </Box>
    <Text wrap="truncate-start">{query || <Text dimColor>Type a name or description </Text>}<Text color={colors.primary}>█</Text></Text>
    <Text color={colors.textInactive}>{'─'.repeat(columns)}</Text>
    <Box flexDirection="column" height={count}>
      {matches.slice(first, first + count).map((item, offset) => {
        const selected = first + offset === index
        return <Box key={item.name} backgroundColor={selected ? colors.selectionBg : undefined}
          onMouseEnter={() => setIndex(first + offset)} onClick={() => onInsert(item.name)}>
          <Box width={nameWidth} flexShrink={0}>
            <Text wrap="truncate-end" color={selected ? colors.info : colors.text}>{selected ? '› ' : '  '}{item.name}</Text>
          </Box>
          <Text color={selected ? colors.text : colors.textDim} wrap="truncate-end"> {item.description}</Text>
        </Box>
      })}
      {!current && <Text dimColor wrap="truncate-end">No matches · Ctrl+U clears the filter</Text>}
    </Box>
    <Text color={colors.textInactive}>{'─'.repeat(columns)}</Text>
    <Text wrap="truncate-end" color={colors.info}>{current && (syntax.get(current.name) ?? current.name)}</Text>
    <Box>
      <Text dimColor>{columns >= 42 ? '↑↓ move · ' : ''}Enter insert · </Text>
      <ActionBox onClick={onClose}><Text dimColor>Esc close</Text></ActionBox>
    </Box>
  </Box>
}
