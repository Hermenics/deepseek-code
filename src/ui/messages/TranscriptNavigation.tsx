import { useCallback, useLayoutEffect, useMemo, useState, type RefObject } from 'react'
import type { Message } from '../App.js'
import type { ScrollBoxHandle } from '../../ink/components/ScrollBox.js'
import Box from '../../ink/components/Box.js'
import { ActionBox } from '../design-system/ActionBox.js'
import Text from '../../ink/components/Text.js'
import useInput from '../../ink/hooks/use-input.js'
import { useThemeColors } from '../design-system/ThemeProvider.js'
import { safeGraphemeStart, safeGraphemeEnd } from '../../utils/textBoundaries.js'

/** Count completed messages while the user is reading earlier output. */
export function FollowTranscript({ target, count, shortcut }: {
  target: RefObject<ScrollBoxHandle | null>
  count: number
  shortcut?: string
}) {
  const colors = useThemeColors()
  const [leftAt, setLeftAt] = useState<number>()
  const sync = useCallback(() => {
    const box = target.current
    if (!box) return
    const bottom = box.isSticky() || box.getScrollTop() + box.getPendingDelta() + box.getViewportHeight() >= box.getFreshScrollHeight()
    setLeftAt(previous => bottom ? undefined : Math.min(previous ?? count, count))
  }, [target, count])
  useLayoutEffect(() => {
    sync()
    return target.current?.subscribe(sync)
  }, [target, sync])
  if (leftAt === undefined) return null
  const added = count - leftAt
  return <ActionBox paddingX={1} onClick={() => target.current?.scrollToBottom()}>
    <Text color={colors.primary} wrap="truncate-end">
      ↓ {shortcut ? shortcut + ' · ' : ''}Latest{added > 0 ? ' · ' + added + ' new' : ''}
    </Text>
  </ActionBox>
}

/** Inspect a matching excerpt without moving the underlying transcript or editing the composer. */
export function TranscriptSearch({ messages, onClose }: { messages: Message[]; onClose: () => void }) {
  const colors = useThemeColors()
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const matches = useMemo(() => {
    if (!query) return []
    const needle = query.toLowerCase()
    return messages.flatMap(message => {
      const position = message.content.toLowerCase().indexOf(needle)
      if (position < 0) return []
      const start = safeGraphemeStart(message.content, Math.max(0, position - 12))
      return [message.content.slice(start, position + query.length + 96).replace(/\s+/g, ' ')]
    })
  }, [query, messages])
  const current = Math.min(index, Math.max(0, matches.length - 1))
  useInput((input, key, event) => {
    event.stopImmediatePropagation()
    if ((key.escape && !query) || (key.ctrl && input === 'c')) { onClose(); return }
    if (key.upArrow || key.downArrow || key.return) {
      if (matches.length) setIndex((current + (key.upArrow || key.shift ? -1 : 1) + matches.length) % matches.length)
      return
    }
    setIndex(0)
    if (key.escape) setQuery('')
    else if (key.backspace || key.delete) setQuery(q => q.slice(0, safeGraphemeEnd(q, Math.max(0, q.length - 1))))
    else if (input && !key.ctrl && !key.meta) setQuery(q => q + input.replace(/[\r\n]+/g, ' '))
  })
  return <Box flexDirection="column" paddingX={1}>
    <Text color={colors.primary} wrap="truncate-middle">Find › {query}  {matches.length ? (current + 1) + '/' + matches.length : ''}</Text>
    <Text wrap="truncate-end">{matches[current] ?? (query ? 'No matching messages' : 'Search this conversation')}</Text>
    <Text color={colors.textDim}>↑↓ matches · Esc {query ? 'clear' : 'close'}</Text>
  </Box>
}
