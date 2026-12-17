import type { ReactNode } from 'react'
import Box from '../../../ink/components/Box.js'
import Text from '../../../ink/components/Text.js'
import { useThemeColors } from '../../design-system/ThemeProvider.js'
import { STATUS_ICONS } from '../../theme.js'

interface InputChromeProps {
  inset: number
  hasExclamation: boolean
  suggestions?: ReactNode
  children: ReactNode
}

export function InputChrome({ inset, hasExclamation, suggestions, children }: InputChromeProps) {
  const colors = useThemeColors()

  return (
    <Box
      flexDirection="column"
      marginX={inset}
      marginBottom={1}
      paddingTop={1}
      borderStyle="single"
      borderColor={colors.rule}
      borderLeft={false}
      borderRight={false}
      borderBottom={false}
    >
      {suggestions && <Box flexDirection="column" marginBottom={1}>{suggestions}</Box>}
      <Box flexDirection="row" gap={2}>
        <Text color={hasExclamation ? colors.bashBorder : colors.primary}>
          {hasExclamation ? STATUS_ICONS.bash : '›'}
        </Text>
        <Box flexGrow={1} flexShrink={1}>{children}</Box>
      </Box>
    </Box>
  )
}
