import { useContext, useEffect, useState, type Key } from 'react'
import { basename } from 'node:path'
import { execa } from 'execa'
import type { Model } from '../../commands.js'
import { MODE_LABELS, type InteractionMode } from '../interactionMode.js'
import { formatModelLabel } from '../../agent/modelInfo.js'
import { getThemeColors } from '../theme.js'
import type { ThemeName } from '../theme.js'
import type { StatusBarItem } from '../../settings/types.js'
import Box from '../../ink/components/Box.js'
import { ActionBox } from '../design-system/ActionBox.js'
import Text from '../../ink/components/Text.js'
import { TerminalSizeContext } from '../../ink/components/TerminalSizeContext.js'
import type { ClickEvent } from '../../ink/events/click-event.js'

/** Current git branch of the working directory, or an empty string outside a repository or when git fails. */
async function getGitBranch(cwd: string): Promise<string> {
  try {
    const { stdout } = await execa('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd })
    return stdout.trim()
  } catch {
    return ''
  }
}

/** What the status bar shows about the agent's browser: the active page's host, tab count, visibility. */
export interface BrowserIndicator { host: string; tabs: number; visible: boolean }

/** The browser indicator for one agent's context, or null when it has no open tabs. */
export function browserIndicator(status: { visible: boolean; contexts: Array<{ key: string; active: number; tabs: Array<{ url: string }> }> }, key: string): BrowserIndicator | null {
  const context = status.contexts.find(item => item.key === key)
  if (!context || context.tabs.length === 0) return null
  const url = context.tabs[context.active]?.url ?? 'about:blank'
  let host = url
  try { host = new URL(url).host || url } catch { /* keep the raw URL */ }
  return { host, tabs: context.tabs.length, visible: status.visible }
}

const DEFAULT_ITEMS: StatusBarItem[] = ['mode', 'model']
const NARROW_PRIORITY: StatusBarItem[] = ['mode', 'model', 'workspace', 'context', 'branch', 'tokens']

interface StatusBarProps {
  cwd?: string
  tokenCount: number
  model: Model
  activeAgent: string | null
  provider?: string
  contextPct?: number
  interactionMode?: InteractionMode
  theme?: ThemeName
  items?: StatusBarItem[]
  narrowPriority?: StatusBarItem[]
  compactBadge?: { type: 'micro' | 'full'; triggeredAt: number } | null
  activityCount?: number
  agentsHint?: boolean
  browser?: BrowserIndicator | null
  suggestionsOpen?: boolean
  permissionFocused?: boolean
  onModeChange?: () => void
  onModelOpen?: () => void
  onContextOpen?: () => void
  onBranchOpen?: () => void
  onCommandsOpen?: () => void
  onShortcutsOpen?: () => void
  onSuggestionsClose?: () => void
  onChangesCollapse?: () => void
  onPermissionFocus?: () => void
  onActivityOpen?: () => void
  onAgentsOpen?: () => void
}

function StatusItem({ label, color, onClick }: { key?: Key; label: string; color: string; onClick?: () => void }) {
  return (
    <ActionBox flexShrink={1} onClick={onClick && ((event: ClickEvent) => { if (!event.cellIsBlank) onClick() })}>
      <Text color={color} wrap="truncate-end">{label}</Text>
    </ActionBox>
  )
}

/** Shows configured session details and the action relevant to the current composer state. */
export function StatusBar({
  cwd = process.cwd(),
  tokenCount,
  model,
  contextPct = 0,
  interactionMode = 'build',
  theme = 'dark',
  items = DEFAULT_ITEMS,
  narrowPriority = NARROW_PRIORITY,
  compactBadge,
  activityCount = 0,
  agentsHint = false,
  browser = null,
  suggestionsOpen = false,
  permissionFocused = false,
  onModeChange,
  onModelOpen,
  onContextOpen,
  onBranchOpen,
  onCommandsOpen,
  onShortcutsOpen,
  onSuggestionsClose,
  onChangesCollapse,
  onPermissionFocus,
  onActivityOpen,
  onAgentsOpen,
}: StatusBarProps) {
  const colors = getThemeColors(theme)
  const size = useContext(TerminalSizeContext)
  const cols = size?.columns ?? process.stdout.columns ?? 80
  const isVeryNarrow = cols < 60
  const priority = [...new Set(narrowPriority)].filter(item => items.includes(item))
  const visible = cols < 80 ? priority.slice(0, isVeryNarrow ? 2 : 3) : [...new Set(items)]
  const showBranch = visible.includes('branch')
  const [branch, setBranch] = useState('')

  useEffect(() => {
    if (!showBranch) return
    let cancelled = false
    setBranch('')
    const refresh = () => {
      void getGitBranch(cwd).then(next => { if (!cancelled) setBranch(next) })
    }
    refresh()
    const interval = setInterval(refresh, 30_000)
    return () => {
      cancelled = true
      clearInterval(interval)
    }
  }, [cwd, showBranch])

  const modeColors = {
    build: colors.primary,
    plan: colors.modePlan,
    review: colors.info,
    auto: colors.modeAutoAccept,
  }
  const modelLabel = model.startsWith('deepseek-') ? formatModelLabel(model.slice('deepseek-'.length)) : model
  const details: Record<StatusBarItem, { label: string; color: string; onClick?: () => void } | null> = {
    mode: { label: MODE_LABELS[interactionMode], color: modeColors[interactionMode], onClick: onModeChange },
    model: { label: modelLabel, color: colors.textDim, onClick: onModelOpen },
    workspace: { label: basename(cwd) || cwd, color: colors.textDim },
    tokens: tokenCount > 0 ? { label: tokenCount.toLocaleString() + ' tokens', color: colors.textDim } : null,
    branch: branch ? { label: '⎇ ' + branch, color: colors.textDim, onClick: onBranchOpen } : null,
    context: contextPct > 0 ? {
      label: 'ctx ' + contextPct + '%',
      color: contextPct >= 90 ? colors.error : contextPct >= 70 ? colors.warning : colors.textDim,
      onClick: onContextOpen,
    } : null,
  }
  const action = onPermissionFocus ? { label: 'F6  permission', onClick: onPermissionFocus }
    : suggestionsOpen ? { label: 'esc  close', onClick: onSuggestionsClose }
    : onChangesCollapse ? { label: 'esc  collapse', onClick: onChangesCollapse }
    : onCommandsOpen ? { label: '/ commands', onClick: onCommandsOpen }
    : agentsHint && onAgentsOpen && activityCount === 0 && !isVeryNarrow ? { label: '←  agents', onClick: onAgentsOpen }
    : null
  const showBadge = compactBadge != null && (Date.now() - compactBadge.triggeredAt) < 4000

  if (!visible.some(item => details[item]) && !action && !showBadge && activityCount === 0 && !browser) return null

  return (
    <Box flexDirection="row" paddingX={cols >= 36 ? 3 : 1} marginBottom={1} gap={1} justifyContent="space-between">
      <Box flexDirection="row" flexShrink={1} minWidth={0} gap={items.length > 2 ? 1 : 3}>
        {visible.map(item => {
          const detail = details[item]
          return detail && <StatusItem key={item} {...detail} onClick={permissionFocused ? undefined : detail.onClick} />
        })}
        {showBadge && <StatusItem color={colors.warning} label={compactBadge!.type === 'micro' ? 'micro' : 'compact'} />}
        {browser && (
          <StatusItem color={colors.textDim} label={isVeryNarrow ? `web ${browser.tabs}` : `web ${browser.host}${browser.tabs > 1 ? ` · ${browser.tabs} tabs` : ''}${browser.visible ? ' · visible' : ''}`} />
        )}
        {activityCount > 0 && (
          <StatusItem
            color={colors.textDim}
            label={isVeryNarrow ? `↓${activityCount}` : `↓ ${activityCount} ${activityCount === 1 ? 'activity' : 'activities'}`}
            onClick={permissionFocused ? undefined : onActivityOpen ?? onAgentsOpen}
          />
        )}
      </Box>
      {action && (
        <Box flexShrink={0} gap={2}>
          <StatusItem {...action} color={colors.textDim} />
          {cols >= 72 && onShortcutsOpen && onCommandsOpen && action.onClick === onCommandsOpen &&
            <StatusItem label="? shortcuts" color={colors.textDim} onClick={onShortcutsOpen} />}
        </Box>
      )}
    </Box>
  )
}
