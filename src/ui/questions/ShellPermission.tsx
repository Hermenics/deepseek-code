import { useRef, useState } from 'react'
import { homedir } from 'node:os'
import type { ToolPermissionRequest, ToolPermissionResult } from '../../agent/agent.js'
import Box from '../../ink/components/Box.js'
import { ActionBox } from '../design-system/ActionBox.js'
import Text from '../../ink/components/Text.js'
import ScrollBox, { type ScrollBoxHandle } from '../../ink/components/ScrollBox.js'
import useInput from '../../ink/hooks/use-input.js'
import { stringWidth } from '../../ink/stringWidth.js'
import { hasPackageLifecycleScriptExecution } from '../../permissions/risk.js'
import { redactSecrets } from '../../orchestration/events.js'
import { graphemeSegmenter } from '../../utils/textBoundaries.js'
import { useThemeColors } from '../design-system/ThemeProvider.js'

export type PermissionView = 'compact' | 'menu' | 'review'

function visible(value: string) {
  return String(redactSecrets(value)).replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,
    c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
}

export function shellChoices(request: ToolPermissionRequest) {
  const choices: { label: string; result: ToolPermissionResult }[] = [{ label: 'Allow once', result: 'once' }]
  if (request.shellScope && request.reason !== 'risk') {
    choices.push({
      label: request.shellScopeKind === 'exact' ? 'Allow this exact command again' : 'Allow all ' + visible(request.shellScope) + ' commands',
      result: 'scope',
    })
  }
  const command = (request.args as { command?: unknown }).command
  if (request.reason === 'risk' && typeof command === 'string' && !hasPackageLifecycleScriptExecution(command)) {
    choices.push({ label: 'Allow this exact command again', result: 'session' })
  }
  choices.push({ label: 'Deny', result: 'reject' }, { label: 'Stop turn', result: 'deny' })
  return choices
}

export function commandPreview(command: string, width: number) {
  if (stringWidth(command) <= width) return command
  if (width <= 3) return '.'.repeat(Math.max(0, width))
  let result = ''
  let remaining = width - 3
  for (const { segment } of graphemeSegmenter.segment(command)) {
    remaining -= stringWidth(segment)
    if (remaining < 0) break
    result += segment
  }
  return result + '...'
}

export function ShellPermission({ request, cwd, columns, rows, view, setView, onDecide, fullscreen }: {
  key?: number
  request: ToolPermissionRequest
  cwd: string
  columns: number
  rows: number
  view: PermissionView
  setView: (view: PermissionView) => void
  onDecide: (result: ToolPermissionResult) => void
  fullscreen: boolean
}) {
  const colors = useThemeColors()
  const command = visible((request.args as { command: string }).command)
  const dir = visible(request.shellCwd ?? cwd)
  const home = homedir()
  const path = dir.startsWith(home + '/') ? '~' + dir.slice(home.length) : dir
  const width = Math.max(12, Math.min(columns - 2, 68))
  const choices = shellChoices(request)
  const [index, select] = useState(0)
  const scroll = useRef<ScrollBoxHandle>(null)
  const title = 'Run in ' + path + '?'
  const preview = commandPreview(command, width - 34)
  const review = request.reason === 'risk' || Boolean(request.riskDescription) || preview !== command ||
    stringWidth(title) > width - 6 || width < 46 || command.includes('\\u')
  const needsReview = review || rows < 18 || choices.some(c => stringWidth(c.label) > width - 6)
  const open = () => {
    select(0)
    setView(needsReview ? 'review' : 'menu')
  }
  const close = () => setView('compact')
  useInput((input, key, event) => {
    if (key.isPasted) return
    if (event.keypress.name === 'f6') {
      event.stopImmediatePropagation()
      if (view === 'compact') open()
      else close()
      return
    }
    if (view === 'compact') return
    event.stopImmediatePropagation()
    if (key.escape) return close()
    if (key.ctrl && input === 'c') return onDecide('deny')
    if (key.pageDown || key.pageUp || key.wheelDown || key.wheelUp) {
      scroll.current?.scrollBy(key.pageDown || key.wheelDown ? 3 : -3)
      return
    }
    if (key.upArrow || key.downArrow || key.tab) {
      select((index + (key.upArrow || key.shift ? -1 : 1) + choices.length) % choices.length)
    } else if (key.return) onDecide(choices[index]!.result)
  })

  const menuWidth = Math.min(width, Math.max(42, ...choices.map(c => stringWidth(c.label) + 6)))
  const list = <>
    {choices.map(({ label, result }, i) =>
      <ActionBox key={result} onClick={() => onDecide(result)} backgroundColor={i === index ? colors.selectionBg : undefined}>
        <Text bold={i === index} color={i === index ? colors.info : colors.text}>{(i === index ? '› ' : '  ') + label}</Text>
      </ActionBox>)}
    <Box justifyContent="space-between" marginTop={rows >= 18 ? 1 : 0}>
      <Text color={colors.warning} wrap="truncate-end">{choices.length > 3 ? 'This session only' : 'One call only'}</Text>
      <ActionBox onClick={close}><Text color={colors.textDim}>Esc back</Text></ActionBox>
    </Box>
  </>
  if (view === 'review' || (view === 'menu' && needsReview)) {
    const details = [path, request.riskDescription && visible(request.riskDescription), command].filter(Boolean).join('\n')
    return <Box {...(fullscreen && view === 'review' ? { position: 'absolute' as const, top: 0, left: 0, width: '100%' as const, height: '100%' as const } : {})}
      alignItems="center" justifyContent="center" flexDirection="column" onClick={() => {}}>
      <Box width={width} flexDirection="column" borderStyle="single" borderColor={colors.promptBorder} paddingX={1} opaque>
        <Text bold color={colors.warning}>{request.reason === 'risk' ? 'Risk review · Run command?' : 'Run command?'}</Text>
        <ScrollBox ref={scroll} flexDirection="column" height={Math.max(1, Math.min(rows - choices.length - 11, 9,
          details.split('\n').reduce((n, line) => n + Math.ceil(stringWidth(line) / (width - 4)), 1)))}>
          <Text wrap="wrap">{details}</Text>
        </ScrollBox>
        <Text color={colors.textDim} wrap="truncate-end">PgUp/PgDn scroll · ↑↓ select · Enter confirm</Text>
        {list}
      </Box>
    </Box>
  }
  const compact = commandPreview(command, Math.max(4, width - (width < 34 ? 5 : 25)))
  const scope = request.shellScopeKind === 'prefix' && request.shellScope && command.startsWith(request.shellScope) ? request.shellScope : ''
  const heading = review ? (request.reason === 'risk' ? 'Risk review' : 'Review command') : title
  return <Box flexDirection="column" alignItems="center" flexShrink={0}>
    {view === 'menu' && <Box
      width={menuWidth} borderStyle="single" borderColor={colors.promptBorder} flexDirection="column" paddingX={1} opaque>{list}</Box>}
    <Box width={width} flexDirection="column" opaque>
      <Text color={colors.promptBorder} wrap="truncate-end">┌─ <Text bold color={colors.warning}>{heading}</Text>{' ' + '─'.repeat(Math.max(0,width - stringWidth(heading) - 5)) + '┐'}</Text>
      <Box justifyContent="space-between">
        <Text color={colors.promptBorder}>│ </Text>
        <ActionBox flexGrow={1} onClick={open}>
          {review ? <Text color={colors.info} underline wrap="truncate-end">{compact}</Text> :
            <Text><Text bold color={colors.info}>{scope}</Text>{command.slice(scope.length)}</Text>}
        </ActionBox>
        {width >= 34 && <>
          {review ? <ActionBox onClick={open}><Text color={colors.info}>[ Review ]</Text></ActionBox> : <>
            <ActionBox onClick={() => onDecide('once')}><Text color={colors.info}>[ Allow once </Text></ActionBox>
            <ActionBox onClick={view === 'menu' ? close : open}><Text color={colors.info}>│ {view === 'menu' ? '▾' : '▴'} ]</Text></ActionBox>
          </>}
          <ActionBox marginLeft={2} onClick={() => onDecide('reject')}><Text color={colors.textDim}>[ Deny ]</Text></ActionBox>
        </>}
        <Text color={colors.promptBorder}> │</Text>
      </Box>
      <Text color={colors.promptBorder}>{'└' + '─'.repeat(width - 2) + '┘'}</Text>
    </Box>
  </Box>
}
