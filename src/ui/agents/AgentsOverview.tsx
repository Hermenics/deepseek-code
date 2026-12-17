import { previewLine, safeDisplayText } from '../../utils/terminalPreview.js'
import { stringWidth } from '../../ink/stringWidth.js'
import wrapText from '../../ink/wrap-text.js'
import { useContext, useEffect, useState } from 'react'
import useInput from '../../ink/hooks/use-input.js'
import type { Key } from '../../ink/events/input-event.js'
import Box from '../../ink/components/Box.js'
import { ActionBox } from '../design-system/ActionBox.js'
import Text from '../../ink/components/Text.js'
import { TerminalSizeContext } from '../../ink/components/TerminalSizeContext.js'
import type { SessionData } from '../../agent/session.js'
import { getThemeColors, STATUS_ICONS, type ThemeName } from '../theme.js'
import {
  buildRows, displayCwd, filterCounts, FILTER_LABELS, FILTERS, groupLabel, GROUPING_LABELS, GROUPINGS,
  relativeAge, STATUS_LABELS, visibleRows, type OverviewRow, type OverviewStatus,
} from './overview.js'

type Mode = 'list' | 'search' | 'rename' | 'delete' | 'help'
type Line = { kind: 'group'; label: string } | { kind: 'row'; row: OverviewRow } | { kind: 'gap' }

const clip = (text: string, width: number) => wrapText(text, width, 'truncate-end')
const clipMiddle = (text: string, width: number) => wrapText(text, width, 'truncate-middle')
function pad(text: string, width: number) {
  const clipped = clip(text, width)
  return clipped + ' '.repeat(Math.max(0, width - stringWidth(clipped)))
}
const HELP: [string, string][] = [
  ['↑/↓', 'move'], ['enter/→', 'open'], ['esc', 'back'], ['n', 'new chat'], ['tab/shift+tab', 'filter by status'],
  ['g', 'group by project/status/model'], ['/ or f', 'search'], ['r', 'rename'], ['backspace', 'delete'], ['?', 'help'],
]

/**
 * Codex-style agent command center: every session with a status tab bar, grouped rows and a details pane
 * on wide terminals. Opened with ← on an empty prompt; switching away from a busy session is refused
 * because DeepSeek has no background daemon to keep it running.
 */
export function AgentsOverview({ current, blocked, listSaved, theme, onOpen, onNew, onRename, onDelete, onClose }: {
  current: { session: SessionData; status: OverviewStatus }
  blocked?: string
  listSaved: () => Promise<SessionData[]>
  theme: ThemeName
  onOpen: (session: SessionData) => void
  onNew: () => void
  onRename: (session: SessionData, title: string) => Promise<void>
  onDelete: (session: SessionData) => Promise<void>
  onClose: () => void
}) {
  const colors = getThemeColors(theme)
  const size = useContext(TerminalSizeContext)
  const columns = size?.columns ?? process.stdout.columns ?? 100
  const terminalRows = size?.rows ?? process.stdout.rows ?? 30
  const [saved, setSaved] = useState<SessionData[] | null>(null)
  const [filter, setFilter] = useState(0)
  const [grouping, setGrouping] = useState(0)
  const [mode, setMode] = useState<Mode>('list')
  const [query, setQuery] = useState('')
  const [draft, setDraft] = useState('')
  const [selectedId, setSelectedId] = useState(current.session.id)
  const [notice, setNotice] = useState<string | null>(null)

  const reload = () => listSaved().then(setSaved, () => {
    setSaved([])
    setNotice('Could not load saved chats. Esc to return.')
  })
  useEffect(() => { void reload() }, [])

  const rows = buildRows(saved ?? [], current)
  const counts = filterCounts(rows)
  const shown = visibleRows(rows, { filter: FILTERS[filter]!, grouping: GROUPINGS[grouping]!, search: query })
  const index = Math.max(0, shown.findIndex(row => row.id === selectedId))
  const selected = shown[index]
  const busy = current.status === 'needs' || current.status === 'working'

  const open = (row: OverviewRow | undefined) => {
    if (!row) return
    if (row.current) return onClose()
    if (busy) return setNotice('Finish or stop the current turn first: this session would be cut off.')
    if (blocked) return setNotice(blocked)
    onOpen(row.session)
  }

  const newChat = () => {
    if (busy) return setNotice('Finish or stop the current turn before starting a new chat.')
    if (blocked) return setNotice(blocked)
    return onNew()
  }
  const cycleGrouping = () => setGrouping(value => (value + 1) % GROUPINGS.length)
  const cycleFilter = (step = 1) => setFilter(value => (value + step + FILTERS.length) % FILTERS.length)
  const browsing = mode === 'list' || mode === 'search'
  useInput((input: string, key: Key) => {
    if (key.isPasted && mode !== 'rename' && mode !== 'search') return
    setNotice(null)
    if (mode === 'help') { if (key.escape || input === '?' || input === 'q') setMode('list'); return }
    if (mode === 'delete') {
      if (input === 'y' && selected && !selected.current) {
        void onDelete(selected.session).then(reload, (error: Error) => setNotice(`Could not delete: ${previewLine(error.message)}`))
      }
      setMode('list')
      return
    }
    if (mode === 'search' || mode === 'rename') {
      const set = mode === 'search' ? setQuery : setDraft
      if (key.escape || (key.ctrl && input === 'c')) { if (mode === 'search') setQuery(''); setMode('list'); return }
      if (key.ctrl && input === 'u') return set('')
      if (key.return) {
        if (mode === 'rename' && selected && draft.trim()) void onRename(selected.session, draft.trim()).then(reload, () => setNotice('Could not rename the chat. Try again.'))
        if (mode === 'search') return open(selected)
        setMode('list')
        return
      }
      if (key.backspace || key.delete) { set(value => Array.from(value).slice(0, -1).join('')); return }
      // Search still lets ↑/↓ pick among matches; rename keeps the row fixed.
      if (mode === 'rename' || !(key.upArrow || key.downArrow || key.wheelUp || key.wheelDown)) {
        if (input && !key.ctrl && !key.meta && !key.tab) set(value => (value + safeDisplayText(input).replaceAll('\n', ' ')).slice(0, 180))
        return
      }
    }
    const move = (delta: number) => shown.length && setSelectedId(shown[(index + delta + shown.length) % shown.length]!.id)
    if (key.wheelUp || key.wheelDown) {
      const next = shown[Math.max(0, Math.min(shown.length - 1, index + (key.wheelUp ? -1 : 1)))]
      if (next) setSelectedId(next.id)
      return
    }
    if (key.upArrow) return move(-1)
    if (key.downArrow) return move(1)
    if (key.pageUp || key.pageDown) {
      const next = Math.max(0, Math.min(shown.length - 1, index + (key.pageUp ? -10 : 10)))
      if (shown[next]) setSelectedId(shown[next]!.id)
      return
    }
    if (key.return || key.rightArrow) return open(selected)
    if (key.escape || (key.ctrl && input === 'c')) return onClose()
    if (key.tab) return cycleFilter(key.shift ? -1 : 1)
    if (input === 'g') return cycleGrouping()
    if (input === 'f' || input === '/') return setMode('search')
    if (input === '?') return setMode('help')
    if (input === 'n') return newChat()
    if (input === 'r' && selected) { setDraft(selected.title); setQuery(''); return setMode('rename') }
    if ((key.backspace || key.delete) && selected) {
      return selected.current ? setNotice('The current session cannot be deleted.') : setMode('delete')
    }
  })

  const bodyWidth = Math.max(20, columns - 4)
  const withDetails = bodyWidth >= 90 && terminalRows >= 26
  const listWidth = withDetails ? bodyWidth - 41 : bodyWidth
  const withMeta = listWidth >= 56
  const titleWidth = listWidth - 4 - (withMeta ? 20 : 0)
  const glyph = (status: OverviewStatus) => status === 'needs' || status === 'working' ? '●' : '○'
  const glyphColor: Record<OverviewStatus, string> = { needs: colors.error, working: colors.success, ready: colors.info, inactive: colors.textDim }

  // Group headers read `label  count`, or `label  n of total` when a tab or search hides some rows.
  const lines: Line[] = []
  const groupOf = (row: OverviewRow) => groupLabel(row, GROUPINGS[grouping]!)
  let previous: string | null = null
  for (const row of shown) {
    const label = groupOf(row)
    if (label !== previous) {
      const total = rows.filter(other => groupOf(other) === label).length
      const visible = shown.filter(other => groupOf(other) === label).length
      if (previous !== null) lines.push({ kind: 'gap' })
      const count = `  ${visible === total ? total : `${visible} of ${total}`}`
      lines.push({ kind: 'group', label: clipMiddle(label, Math.min(64, listWidth - count.length)) + count })
      previous = label
    }
    lines.push({ kind: 'row', row })
  }
  const viewport = Math.max(3, terminalRows - 8)
  const selectedLine = lines.findIndex(line => line.kind === 'row' && line.row.id === selected?.id)
  const start = Math.max(0, Math.min(selectedLine - Math.floor(viewport / 2), lines.length - viewport))
  const visibleLines = lines.slice(start, start + viewport)

  const renderRow = (row: OverviewRow) => {
    const isSelected = row.id === selected?.id
    const badge = row.current && titleWidth >= 14 ? '  current' : ''
    // One column always stays blank so a clipped title never runs into the Status column.
    const title = pad(clip(row.title, titleWidth - 1 - badge.length) + badge, titleWidth)
    const meta = withMeta ? pad(STATUS_LABELS[row.status], 11) + relativeAge(row.updatedAt).padStart(9) : ''
    return (
      <ActionBox backgroundColor={isSelected ? colors.selectionBg : undefined} key={row.id} flexDirection="row" onClick={browsing ? () => open(row) : undefined}>
        <Text bold={isSelected}>
          <Text color={colors.primary}>{isSelected ? '› ' : '  '}</Text>
          <Text color={glyphColor[row.status]}>{glyph(row.status)}</Text>
          <Text color={isSelected ? colors.text : row.status === 'inactive' ? colors.textDim : colors.text}>{' ' + title}</Text>
          <Text color={colors.textDim}>{meta}</Text>
        </Text>
      </ActionBox>
    )
  }

  const details = selected && (
    <Box flexDirection="column" width={38}>
      <Text bold color={colors.text}>{'Chat details'}</Text>
      <Text bold color={colors.primary}>{clip(selected.title, 38)}</Text>
      <Text><Text color={glyphColor[selected.status]}>{glyph(selected.status)}</Text><Text color={colors.textDim}>{' ' + STATUS_LABELS[selected.status]}</Text></Text>
      <Text> </Text>
      <Text color={colors.textDim}>{'Project'}</Text>
      <Text color={colors.text}>{clip(displayCwd(selected.cwd), 38)}</Text>
      <Text color={colors.text}>{clip(`Model: ${selected.model}`, 38)}</Text>
      <Text> </Text>
      <Text color={colors.textDim}>{'Prompt'}</Text>
      <Text color={colors.text}>{clip(selected.prompt.replace(/\s+/g, ' ') || 'No prompt available.', 76)}</Text>
      {selected.lastMessage && <>
        <Text> </Text>
        <Text color={colors.textDim}>{'Last message'}</Text>
        <Text color={colors.text}>{clip(selected.lastMessage.replace(/\s+/g, ' '), 38 * 4)}</Text>
      </>}
    </Box>
  )

  const footer = notice ?? (mode === 'delete' ? `Delete "${clip(selected?.title ?? '', Math.max(4, bodyWidth - 24))}"? y yes · Esc no`
    : mode === 'search' || mode === 'rename' ? `Esc back  Enter ${mode === 'rename' ? 'rename' : 'open'}`
    : mode === 'help' ? 'Esc back'
    : bodyWidth < 48 ? '/ search  Enter open  Esc back' : '↑↓ move  Enter open  / search  ? help  Esc back')
  const list = mode === 'list'

  return (
    <Box flexDirection="column" paddingX={2} paddingTop={1}>
      <Box justifyContent="space-between">
        <Text bold color={colors.primary}>{`${STATUS_ICONS.agent} Chats`}</Text>
        {bodyWidth >= 35 && <ActionBox onClick={list ? cycleGrouping : undefined}>
          <Text color={colors.textDim}>{`g group · ${GROUPING_LABELS[GROUPINGS[grouping]!]}`}</Text>
        </ActionBox>}
        <ActionBox onClick={list ? newChat : undefined}><Text color={colors.info}>n + New</Text></ActionBox>
      </Box>
      <Box flexDirection="row" justifyContent="space-between">
        <Box>
          {FILTERS.map((name, i) => bodyWidth < 64 && i !== filter ? null : (
            <ActionBox key={name} onClick={list ? () => bodyWidth < 64 ? cycleFilter() : setFilter(i) : undefined}
              backgroundColor={i === filter ? colors.primary : undefined}>
              <Text bold={i === filter} color={i === filter ? colors.inputCursorText : colors.textDim}>
                {` ${FILTER_LABELS[name]} ${counts[name]} `}
              </Text>
            </ActionBox>
          ))}
        </Box>
        {(bodyWidth < 64 || bodyWidth >= 80) && <ActionBox onClick={list ? () => cycleFilter() : undefined}>
          <Text color={colors.textDim}>Tab filter</Text>
        </ActionBox>}
      </Box>
      <Text color={colors.rule}>{'─'.repeat(bodyWidth)}</Text>
      {(mode === 'search' || mode === 'rename') && (
        <Box>
          <Text bold color={colors.info}>{mode === 'search' ? 'Search › ' : 'Rename › '}</Text>
          <Text color={colors.text} wrap="truncate-start">{clipMiddle(mode === 'search' ? query : draft, Math.max(1, bodyWidth - 10))}</Text>
          <Text backgroundColor={colors.inputCursorBg}> </Text>
        </Box>
      )}
      {mode === 'help' ? (
        <Box flexDirection="column" marginTop={1}>
          <Text bold color={colors.text}>{'Chat shortcuts'}</Text>
          {HELP.map(([keys, action]) => <Text key={keys}><Text color={colors.primary}>{keys.padEnd(16)}</Text><Text color={colors.textDim}>{action}</Text></Text>)}
        </Box>
      ) : (
        <Box flexDirection="row" gap={withDetails ? 1 : 0}>
          <Box flexDirection="column" width={listWidth}>
            {withMeta && <Text color={colors.textDim}>{'    ' + pad('Chat', titleWidth) + pad('Status', 11) + 'Updated'.padStart(9)}</Text>}
            {saved === null ? <Text color={colors.textDim}>{'  Loading chats…'}</Text>
              : shown.length === 0 ? <Text color={colors.textDim}>{rows.length ? '  No matching chats' : '  No saved chats'}</Text>
              : visibleLines.map((line, i) => line.kind === 'row' ? renderRow(line.row)
                : line.kind === 'group' ? <Text key={`g${start + i}`} color={colors.textDim}>{clip(line.label, listWidth)}</Text>
                : <Text key={`s${start + i}`}> </Text>)}
          </Box>
          {withDetails && <Text color={colors.rule}>{'│\n'.repeat(Math.max(12, visibleLines.length + (withMeta ? 1 : 0))).trimEnd()}</Text>}
          {withDetails && details}
        </Box>
      )}
      <Box marginTop={1}><Text color={notice ? colors.warning : colors.textDim} wrap="truncate-end">{footer}</Text></Box>
    </Box>
  )
}
