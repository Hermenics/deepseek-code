import { previewLine } from '../../utils/terminalPreview.js'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { listSessions, loadSession, type SessionData } from '../../agent/session.js'
import Box from '../../ink/components/Box.js'
import { ActionBox } from '../design-system/ActionBox.js'
import Text from '../../ink/components/Text.js'
import useInput from '../../ink/hooks/use-input.js'
import { useThemeColors } from '../design-system/ThemeProvider.js'
import { displayCwd, relativeAge, STATUS_LABELS, type OverviewStatus } from './overview.js'

/** Includes the outer gutters. Leave at least 96 columns for the chat. */
export function sidebarWidth(columns: number, rows: number) {
  return columns >= 132 && rows >= 18 ? Math.min(42, Math.max(34, Math.round(columns / 5))) : 0
}

type Conversation = Pick<SessionData, 'id' | 'cwd' | 'title' | 'updatedAt'>

function summary(session: SessionData): Conversation {
  const { id, cwd, updatedAt } = session
  const title = session.title || session.uiMessages.find(message => message.role === 'user')?.content
  return { id, cwd, updatedAt, title: title?.split('\n', 1)[0] }
}


export function ConversationSidebar({ width, rows, currentId, title, cwd, status, focused, blocked, onBlur, onAll, onSwitch }: {
  width: number
  rows: number
  currentId: string
  title?: string
  cwd: string
  status: OverviewStatus
  focused: boolean
  blocked: () => string | undefined
  onBlur: () => void
  onAll: () => void
  onSwitch: (session: SessionData | null) => void
}) {
  const colors = useThemeColors()
  const [saved, setSaved] = useState<Conversation[]>([])
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])
  const [selected, select] = useState(0)
  const [showSelection, setShowSelection] = useState(focused)
  useLayoutEffect(() => {
    if (focused) setShowSelection(true)
  }, [focused])
  const [notice, setNotice] = useState('')
  const [opening, setOpening] = useState(false)
  // Only keep metadata between renders. Read the latest transcript on selection.
  useEffect(() => {
    let active = true
    void listSessions().then(data => {
      if (active) setSaved(data.filter(row => row.id !== currentId).map(summary))
    }, () => { if (active) setNotice('Could not read chats') })
    return () => { active = false }
  }, [currentId])
  const chats = useMemo(() => {
    const groups = new Map<string, Conversation[]>([[cwd, [{ id: currentId, cwd, title, updatedAt: '' }]]])
    for (const row of saved) {
      if (!groups.has(row.cwd)) groups.set(row.cwd, [])
      groups.get(row.cwd)!.push(row)
    }
    return [...groups.values()].flat()
  }, [saved, currentId, cwd, title])
  const index = Math.min(selected, chats.length - 1)
  // Count group headings as well as the two lines occupied by each chat.
  let start = 0
  let end = 0
  let used = 0
  const room = Math.max(3, rows - 7)
  while (end < chats.length) {
    const cost = end === start ? 3 : chats[end]!.cwd !== chats[end - 1]!.cwd ? 4 : 2
    if (used + cost > room) {
      if (index < end) break
      start = end
      used = 0
      continue
    }
    used += cost
    end++
  }
  const page = chats.slice(start, end)
  const latest = useRef<{ blocked: () => string | undefined; onSwitch: typeof onSwitch } | null>(null)
  useLayoutEffect(() => {
    latest.current = { blocked, onSwitch }
    return () => { latest.current = null }
  }, [blocked, onSwitch])
  const reason = blocked()
  useEffect(() => { if (!reason) setNotice('') }, [reason])

  const open = async (chat: Conversation | null) => {
    if (opening) return
    if (chat?.id === currentId) return onBlur()
    const reason = blocked()
    if (reason) return setNotice(reason)
    if (!chat) return onSwitch(null)
    setOpening(true)
    const session = await loadSession(chat.id, chat.cwd).catch(() => null)
    if (!latest.current) return
    setOpening(false)
    const changed = latest.current.blocked()
    if (changed) return setNotice(changed)
    if (!session) return setNotice('Chat no longer available')
    latest.current.onSwitch(session)
  }
  const all = () => {
    if (opening) return
    const reason = blocked()
    if (reason) setNotice(reason)
    else onAll()
  }
  useInput((input, key, event) => {
    if (key.isPasted || key.ctrl || key.meta) return
    event.stopImmediatePropagation()
    if (key.escape || key.rightArrow) onBlur()
    else if (key.upArrow || key.downArrow || key.wheelUp || key.wheelDown) {
      select((index + (key.upArrow || key.wheelUp ? -1 : 1) + chats.length) % chats.length)
      setShowSelection(true)
    } else if (key.return) void open(chats[index]!)
    else if (input === 'n') void open(null)
    else if (input === 'a') all()
  }, { isActive: focused })

  return (
    <Box width={width} height={rows} flexShrink={0} paddingX={1}>
      <Box flexDirection="column" width="100%" borderStyle="round" borderColor={focused ? colors.primary : colors.promptBorder} paddingX={1}
        onMouseLeave={() => setShowSelection(false)}>
        <Box justifyContent="space-between">
          <Text bold color={colors.text}>Chats</Text>
          <ActionBox onClick={() => void open(null)}><Text color={colors.info}>+ New</Text></ActionBox>
        </Box>
        <Box flexDirection="column" flexGrow={1} marginY={1}>
          {page.map((chat, i) => {
            const current = chat.id === currentId
            const highlight = showSelection && index === start + i
            const group = i === 0 || chat.cwd !== page[i - 1]?.cwd
            return <Box key={chat.id} flexDirection="column" marginTop={group && i > 0 ? 1 : 0}>
              {group && <Text color={colors.textDim} wrap="truncate-start">{displayCwd(chat.cwd)}</Text>}
              <Box flexDirection="column" backgroundColor={highlight ? colors.selectionBg : undefined}
                onMouseEnter={() => { select(start + i); setShowSelection(true) }} onClick={() => void open(chat)}>
                <Text color={highlight ? colors.info : colors.text} bold={highlight} wrap="truncate-end">
                  {highlight ? '› ' : '  '}{previewLine(chat.title) || (current ? 'New chat' : 'Untitled chat')}
                </Text>
                <Text color={current ? colors.primary : colors.textDim}>{'  '}{current ? STATUS_LABELS[status] : relativeAge(Date.parse(chat.updatedAt), now)}</Text>
              </Box>
            </Box>
          })}
        </Box>
        <ActionBox onClick={all}><Text color={colors.info}>All chats ({chats.length})</Text></ActionBox>
        <Text color={notice ? colors.warning : colors.textDim} wrap="truncate-end">
          {opening ? 'Opening…' : notice || (focused ? '↑↓ move · Enter open · Esc' : '← focus chats')}
        </Text>
      </Box>
    </Box>
  )
}
