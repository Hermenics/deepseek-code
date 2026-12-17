import { useState, type Key, type PropsWithChildren } from 'react'
import Box, { type Props } from '../../ink/components/Box.js'
import { useThemeColors } from './ThemeProvider.js'

type ActionBoxProps = PropsWithChildren<Omit<Props, 'onMouseEnter' | 'onMouseLeave' | 'backgroundColor'> & {
  key?: Key
  backgroundColor?: string
}>

/** Highlight the existing click target without moving focus or changing its geometry. */
export function ActionBox({ onClick, backgroundColor, ...props }: ActionBoxProps) {
  const colors = useThemeColors()
  const [hovered, setHovered] = useState(false)
  return (
    <Box
      {...props}
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      backgroundColor={onClick && hovered ? colors.hoverBg : backgroundColor}
    />
  )
}
