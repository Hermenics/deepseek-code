import { useContext, useState } from 'react'
import { TerminalSizeContext } from '../../ink/components/TerminalSizeContext.js'
import { useThemeColors } from '../design-system/ThemeProvider.js'
import useInput from '../../ink/hooks/use-input.js'
import type { Key } from '../../ink/events/input-event.js'
import type { Model } from '../../commands.js'
import Box from '../../ink/components/Box.js'
import Text from '../../ink/components/Text.js'
import { formatModelLabel, getModelDescription, isGenericModelDescription } from '../../agent/modelInfo.js'
import { formatContextLimit } from '../../agent/cost.js'

interface Props {
  currentModel: Model
  models: string[]
  descriptions?: Record<string, string>
  columns?: number
  getContextLimit?: (model: string) => number | undefined
  /** Whether the model receives screenshots and pasted images on the current provider. */
  acceptsImages?: (model: string) => boolean
  onSelect(model: Model): void
  onCancel(): void
}

/** Vertical model picker showing each model's description and context limit (supplied descriptions win over built-in ones); arrows or j/k move, Enter selects, Esc cancels. */
export function ModelSelector({ currentModel, models, onSelect, onCancel, descriptions, columns = process.stdout.columns ?? 80, getContextLimit, acceptsImages }: Props) {
  const size = useContext(TerminalSizeContext)
  const colors = useThemeColors()
  const rows = size?.rows ?? process.stdout.rows ?? 24
  const width = size?.columns ?? columns
  const [focusedId, setFocusedId] = useState<string>(currentModel)
  const idx = Math.max(0, models.indexOf(focusedId))

  useInput((_input: string, key: Key) => {
    if (models.length === 0) {
      if (key.escape) { onCancel(); return }
      return
    }
    if (key.upArrow || _input === 'k') { setFocusedId(models[(idx - 1 + models.length) % models.length]!); return }
    if (key.downArrow || _input === 'j') { setFocusedId(models[(idx + 1) % models.length]!); return }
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
  const model = models[idx]!
  const context = getContextLimit?.(model)
  const supplied = descriptions?.[model]
  const description = supplied && !isGenericModelDescription(supplied)
    ? context && !/\bcontext\b/i.test(supplied) ? `${supplied} · ${formatContextLimit(context)}` : supplied
    : getModelDescription(model, context) || (context ? formatContextLimit(context) : 'Context unknown')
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
          <Box key={m} gap={1}>
            <Box flexGrow={1} flexShrink={1}>
              <Text bold={focused} color={focused ? colors.primary : colors.text} wrap="truncate-middle">
                {focused ? '› ' : '  '}{wide ? formatModelLabel(m) : m}
              </Text>
            </Box>
            {m === currentModel && <Text color={colors.textDim}>[active]</Text>}
          </Box>
        )
      })}
      {wide && <Text color={colors.textDim} wrap="truncate-middle">{model}</Text>}
      {rows >= 9 && <Text color={colors.textDim} wrap="truncate-end">{acceptsImages?.(model) ? 'Images · ' : ''}{description}</Text>}
      <Text color={colors.textDim} wrap="truncate-end">
        {width < 40 ? '↑↓ · Enter · Esc' : '↑↓ move · Enter select · Esc cancel'}{wide ? '  ·  This session only' : ''}
      </Text>
    </Box>
  )
}
