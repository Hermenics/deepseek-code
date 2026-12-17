import { useState } from 'react'
import { isAbsolute, relative, sep } from 'node:path'
import Box from '../../ink/components/Box.js'
import Text from '../../ink/components/Text.js'
import { getThemeColors, type ThemeName } from '../theme.js'
import { DiffView } from './DiffView.js'
import type { DiffPayload } from './MessageList.js'
import { TranscriptAction } from './TranscriptAction.js'

export interface DiffFileSummary {
  path: string
  added: number
  removed: number
  latest: DiffPayload
}

function ChangeCounts({ added, removed, theme }: Omit<DiffFileSummary, 'path' | 'latest'> & { theme: ThemeName }) {
  const colors = getThemeColors(theme)
  return (
    <Text wrap="truncate-end">
      {added > 0 && <Text color={colors.success}>+{added}</Text>}
      {added > 0 && removed > 0 && ' '}
      {removed > 0 && <Text color={colors.error}>−{removed}</Text>}
    </Text>
  )
}

export function DiffFileList({ cwd = process.cwd(), files, theme, columns, expanded, onExpandedChange, onOpenDiff, onOpenFile, showWordDiff, compact }: {
  cwd?: string
  files: DiffFileSummary[]
  theme: ThemeName
  columns: number
  expanded: boolean
  onExpandedChange: (expanded: boolean) => void
  onOpenDiff?: (diff: DiffPayload) => void
  onOpenFile?: (path: string, line: number) => void
  showWordDiff: boolean
  compact: boolean
}) {
  const colors = getThemeColors(theme)
  const [selectedPath, setSelectedPath] = useState<string | null>()
  const current = selectedPath === null ? undefined : files.find(file => file.path === selectedPath) ?? files[0]
  const added = files.reduce((total, file) => total + file.added, 0)
  const removed = files.reduce((total, file) => total + file.removed, 0)
  const toggle = () => {
    if (!expanded) setSelectedPath(undefined)
    onExpandedChange(!expanded)
  }

  return (
    <Box flexDirection="column" marginTop={compact ? 1 : 2}>
      <TranscriptAction onPress={toggle}>
        {focused => (
          <>
            <Text color={colors.primary}>{expanded ? '▾  ' : '▸  '}</Text>
            <Text color={colors.text} underline={focused} wrap="truncate-end">
              {files.length} {files.length === 1 ? 'file' : 'files'} changed
            </Text>
            {!expanded && <Box marginLeft={3}><ChangeCounts added={added} removed={removed} theme={theme} /></Box>}
          </>
        )}
      </TranscriptAction>
      {expanded && (
        <Box flexDirection="column" paddingLeft={3}>
          {files.map(file => {
            const open = file === current
            const showFull = onOpenDiff ? () => onOpenDiff(file.latest) : undefined
            const local = isAbsolute(file.path) ? relative(cwd, file.path) : file.path
            const label = !local || local === '..' || local.startsWith('..' + sep) || isAbsolute(local) ? file.path : local
            return (
              <Box key={file.path} flexDirection="column" marginTop={compact ? 0 : 1}>
                <Box alignItems="center" justifyContent="space-between">
                  <Box flexShrink={1} marginRight={1}>
                    <TranscriptAction onPress={() => setSelectedPath(open ? null : file.path)}>
                      {focused => (
                        <>
                          {!open && <Text color={colors.textDim}>{'▸  '}</Text>}
                          <Text color={open ? colors.text : colors.textDim} bold={open} underline={focused} wrap="truncate-middle">{label}</Text>
                          {!open && <Box marginLeft={2}><ChangeCounts added={file.added} removed={file.removed} theme={theme} /></Box>}
                        </>
                      )}
                    </TranscriptAction>
                  </Box>
                  {open && onOpenFile && (
                    <TranscriptAction onPress={() => onOpenFile(file.path, file.latest.firstChanged)}>
                      {focused => <Text color={colors.info} underline={focused} wrap="truncate-end">Open file  ↗</Text>}
                    </TranscriptAction>
                  )}
                </Box>
                {open && (
                  <DiffView {...file.latest} theme={theme} inline columns={columns - 3} showWordDiff={showWordDiff} onOpen={showFull} />
                )}
              </Box>
            )
          })}
        </Box>
      )}
    </Box>
  )
}
