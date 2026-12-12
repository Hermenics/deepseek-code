import { useState, useEffect } from 'react'
import { basename } from 'node:path'
import { execa } from 'execa'
import type { Model } from '../../commands.js'
import { MODE_LABELS, type InteractionMode } from '../interactionMode.js'
import { getThemeColors, PROGRESS_CHARS, STATUS_ICONS } from '../theme.js'
import type { ThemeName } from '../theme.js'
import type { StatusBarItem } from '../../settings/types.js'
import Box from '../../ink/components/Box.js'
import Text from '../../ink/components/Text.js'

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

/** Context-usage bar drawn with eighth-block glyphs for sub-cell precision, turning warning at 70% and error at 90%. */
function ProgressBar({ percent, width = 20, theme = 'dark' }: { percent: number; width?: number; theme?: ThemeName }) {
  const colors = getThemeColors(theme)
  const filled = Math.floor((percent / 100) * width)
  const remainder = ((percent / 100) * width) - filled
  const partialIdx = Math.floor(remainder * 8)
  const partial = partialIdx > 0 && partialIdx < 8 ? PROGRESS_CHARS[partialIdx] : ''
  const empty = width - filled - (partial ? 1 : 0)

  const barColor = percent >= 90 ? colors.error : percent >= 70 ? colors.warning : colors.primary

  return (
    <Text color={barColor}>
      {'█'.repeat(filled)}{partial}{' '.repeat(Math.max(0, empty))}
    </Text>
  )
}

/** Bottom status line showing the configured items (mode, model, tokens, git branch refreshed every 30s, context %), a transient compaction badge and the background activity count; narrow terminals keep only the highest-priority items, and it renders nothing when there is nothing to show. */
export function StatusBar({ cwd = process.cwd(), tokenCount, model, activeAgent: _activeAgent, provider: _provider, contextPct = 0, interactionMode = 'build', theme = 'dark', items, narrowPriority, compactBadge, activityCount = 0, agentsHint = false, browser = null }: {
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
  /** Shows `← agents`, the command center shortcut (Codex's `← for agents`). */
  agentsHint?: boolean
  /** The agent's browser, when it has open tabs. */
  browser?: BrowserIndicator | null
}) {
  const colors = getThemeColors(theme)
  const [branch, setBranch] = useState('')

  useEffect(() => {
    let cancelled = false
    setBranch('')
    getGitBranch(cwd).then((b) => { if (!cancelled) setBranch(b) })
    const interval = setInterval(() => {
      getGitBranch(cwd).then((b) => { if (!cancelled) setBranch(b) })
    }, 30_000)
    return () => {
      cancelled = true
      clearInterval(interval)
    }
  }, [cwd])

  const cols = process.stdout.columns ?? 80
  const isVeryNarrow = cols < 60
  const isNarrow = cols < 80
  const displayModel = isVeryNarrow ? String(model).slice(0, 15) : String(model)
  const configured = items ?? ['mode', 'workspace', 'model', 'tokens', 'branch', 'context']
  const prioritized = isNarrow
    ? (narrowPriority ?? ['mode', 'workspace', 'context', 'model', 'branch', 'tokens']).filter(item => configured.includes(item))
    : configured
  const visible = new Set(prioritized.slice(0, isVeryNarrow ? 2 : isNarrow ? 3 : configured.length))
  if (![...visible].some(item => item === 'workspace' || item === 'mode' || item === 'model' || item === 'tokens' && tokenCount > 0 || item === 'branch' && branch || item === 'context' && contextPct > 0) && activityCount === 0 && !browser) return null

  const showBadge = compactBadge != null && (Date.now() - compactBadge.triggeredAt) < 4000

  return (
    <Box flexDirection="column">
      <Box flexDirection="row" paddingX={2} gap={1}>
        {visible.has('mode') && <Text color={interactionMode === 'plan' ? colors.modePlan : interactionMode === 'review' ? colors.info : interactionMode === 'auto' ? colors.modeAutoAccept : colors.modeAgent}>{MODE_LABELS[interactionMode]}</Text>}
        {visible.has('workspace') && <Text color={colors.textDim} wrap="truncate-middle">{basename(cwd) || cwd}</Text>}
        {visible.has('model') && <Text color={colors.primary}>{STATUS_ICONS.agent + ' ' + displayModel}</Text>}
        {visible.has('tokens') && tokenCount > 0 && (
          <>
            <Text color={colors.textDim}>{STATUS_ICONS.info + ' ' + tokenCount.toLocaleString() + ' tokens'}</Text>
          </>
        )}
        {visible.has('branch') && branch && (
          <>
            <Text color={colors.textDim}>{'⎇ ' + branch}</Text>
          </>
        )}
        {visible.has('context') && contextPct > 0 && (
          <>
            <Text color={contextPct >= 90 ? colors.error : contextPct >= 70 ? colors.warning : colors.primary}>
              {'ctx ' + contextPct + '%'}
            </Text>
            {!isNarrow && <ProgressBar percent={contextPct} width={10} theme={theme} />}
          </>
        )}
        {showBadge && (
          <Text color={colors.warning}>
            {'⚡ ' + (compactBadge!.type === 'micro' ? 'micro' : 'compact')}
          </Text>
        )}
        {browser && (
          <Text color={colors.textDim}>{isVeryNarrow ? `web ${browser.tabs}` : `web ${browser.host}${browser.tabs > 1 ? ` · ${browser.tabs} tabs` : ''}${browser.visible ? ' · visible' : ''}`}</Text>
        )}
        {activityCount > 0 && (
          <Text color={colors.textDim}>{isVeryNarrow ? `↓${activityCount}` : `↓ ${activityCount} ${activityCount === 1 ? 'activity' : 'activities'}`}</Text>
        )}
        {agentsHint && !isNarrow && <Text color={colors.textDim}>{'← agents'}</Text>}
      </Box>
    </Box>
  )
}
