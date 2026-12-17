import { useContext, useState } from 'react'
import { TerminalSizeContext } from '../../ink/components/TerminalSizeContext.js'
import { useThemeColors } from '../design-system/ThemeProvider.js'
import useInput from '../../ink/hooks/use-input.js'
import type { Key } from '../../ink/events/input-event.js'
import type { Model } from '../../commands.js'
import Box from '../../ink/components/Box.js'
import { ActionBox } from '../design-system/ActionBox.js'
import Text from '../../ink/components/Text.js'
import { formatModelLabel, getModelDescription, isGenericModelDescription } from '../../agent/modelInfo.js'
import { formatContextLimit } from '../../agent/cost.js'
import { previewLine } from '../../utils/terminalPreview.js'

interface Props {
  currentModel: Model
  initialFocus?: string
  models: string[]
  descriptions?: Record<string, string>
  columns?: number
  getContextLimit?: (model: string) => number | undefined
  /** Whether the model receives screenshots and pasted images on the current provider. */
  acceptsImages?: (model: string) => boolean
  onSelect(model: Model): void
  onResearch?(model: string): void
  onCancel(): void
}

/** Vertical model picker showing each model's description and context limit (supplied descriptions win over built-in ones); arrows or j/k move, Enter selects, Esc cancels. */
export function ModelSelector({ currentModel, initialFocus, models, onSelect, onCancel, onResearch, descriptions, columns = process.stdout.columns ?? 80, getContextLimit, acceptsImages }: Props) {
  const size = useContext(TerminalSizeContext)
  const colors = useThemeColors()
  const rows = size?.rows ?? process.stdout.rows ?? 24
  const width = size?.columns ?? columns
  const [focusedId, setFocusedId] = useState(initialFocus ?? currentModel)
  const idx = Math.max(0, models.indexOf(focusedId))
  const model = models[idx] ?? ''
  const context = getContextLimit?.(model)
  const supplied = descriptions && Object.hasOwn(descriptions, model) ? descriptions[model] : undefined
  const description = supplied && !isGenericModelDescription(supplied)
    ? context && !/\bcontext\b/i.test(supplied) ? `${supplied} · ${formatContextLimit(context)}` : supplied
    : getModelDescription(model, context)
  const research = onResearch && !description && model.length <= 200 && previewLine(model) === model
    ? () => onResearch(model) : undefined

  useInput((_input: string, key: Key) => {
    if (key.isPasted) return
    if (models.length === 0) {
      if (key.escape) { onCancel(); return }
      return
    }
    if (key.upArrow || _input === 'k') { setFocusedId(models[(idx - 1 + models.length) % models.length]!); return }
    if (key.downArrow || _input === 'j') { setFocusedId(models[(idx + 1) % models.length]!); return }
    if (_input === 'r' && !key.ctrl && !key.meta) { research?.(); return }
    if (key.return) { onSelect(models[idx]!); return }
    if (key.escape) { onCancel(); return }
  })

  if (models.length === 0) {
    return (
      <Box flexDirection="column" marginTop={1}>
        <Text bold>Select model</Text>
        <Box marginTop={1}>
          <Text color={colors.warning}>No models available from this provider.</Text>
        </Box>
        <Text color={colors.textDim}>Esc to go back</Text>
      </Box>
    )
  }

  const limit = Math.max(1, Math.min(10, rows - 7))
  const start = Math.max(0, Math.min(idx - Math.floor(limit / 2), models.length - limit))
  const wide = width >= 72

  return (
    <Box flexDirection="column" paddingX={1}>
      <Box justifyContent="space-between">
        <Text bold>Select model</Text>
        <Text color={colors.textDim}>{idx + 1}/{models.length}</Text>
      </Box>
      {models.slice(start, start + limit).map((m, offset) => {
        const focused = start + offset === idx
        return (
          <ActionBox key={m} gap={1} onClick={() => onSelect(m)}>
            <Box flexGrow={1} flexShrink={1}>
              <Text bold={focused} color={focused ? colors.primary : colors.text} wrap="truncate-middle">
                {focused ? '› ' : '  '}{wide ? formatModelLabel(m) : m}
              </Text>
            </Box>
            {m === currentModel && <Text color={colors.textDim}>[active]</Text>}
          </ActionBox>
        )
      })}
      {wide && <Text color={colors.textDim} wrap="truncate-middle">{model}</Text>}
      {rows >= 9 && <Box justifyContent="space-between" gap={1}>
        <Text color={colors.textDim} wrap="truncate-end">
          {acceptsImages?.(model) ? 'Images · ' : ''}{previewLine(description) || (context ? formatContextLimit(context) : 'Context unknown')}
        </Text>
        {research && <ActionBox onClick={research} flexShrink={0}><Text color={colors.info}>r look up</Text></ActionBox>}
      </Box>}
      <Text color={colors.textDim} wrap="truncate-end">
        {width < 57 ? '↑↓ · Enter · Esc' : '↑↓ move · Enter select · Esc cancel'}
        {width >= 38 ? ' · This session only' : width >= 33 ? ' · Session only' : ''}
      </Text>
    </Box>
  )
}
