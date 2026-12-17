import { createContext, useContext, useRef, useState, type ReactNode } from 'react'
import { ActionBox } from '../design-system/ActionBox.js'
import type { DOMElement } from '../../ink/dom.js'
import type { ClickEvent } from '../../ink/events/click-event.js'
import type { KeyboardEvent } from '../../ink/events/keyboard-event.js'
import { getFocusManager } from '../../ink/focus.js'

export const TranscriptKeyboardContext = createContext(true)

export function TranscriptAction({ children, onPress }: {
  children: (focused: boolean) => ReactNode
  onPress: () => void
}) {
  const keyboardActive = useContext(TranscriptKeyboardContext)
  const node = useRef<DOMElement>(null)
  const [focused, setFocused] = useState(false)
  const blur = () => {
    if (!node.current) return
    const manager = getFocusManager(node.current)
    if (manager.activeElement === node.current) manager.blur()
  }
  return (
    <ActionBox ref={node} alignSelf="flex-start" tabIndex={keyboardActive ? 0 : undefined} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
      onClick={(event: ClickEvent) => {
        blur()
        if (!event.cellIsBlank) onPress()
      }}
      onKeyDown={(event: KeyboardEvent) => {
        if (event.key === 'escape' || (event.key.length === 1 && !event.ctrl && !event.meta)) blur()
        if (!keyboardActive || event.key !== 'return' || event.ctrl || event.shift || event.meta) return
        event.preventDefault()
        onPress()
      }}>
      {children(keyboardActive && focused)}
    </ActionBox>
  )
}
