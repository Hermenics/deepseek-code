export type { InlineGhostText } from './types.js'
export { getCommandGhost } from './commandGhost.js'
export { getHistoryGhost } from './historyGhost.js'

import type { InlineGhostText } from './types.js'
import { getArgumentHint } from './argumentHints.js'

/**
 * Returns display-only argument placeholders. Command completion remains in
 * CommandDropdown, while ordinary history/inline completion is intentionally
 * not rendered in the input line.
 */
export function computeGhostText(value: string, cursorOffset: number): InlineGhostText | null {
  if (cursorOffset !== value.length) return null
  if (value.length === 0) return null

  return getArgumentHint(value)
}

/** Shows a suggested reply as ghost text, only while the input is empty and the suggestion is not blank. */
export function getSuggestedReplyGhost(value: string, suggestion: string | undefined): InlineGhostText | null {
  if (value.length > 0 || !suggestion?.trim()) return null
  const text = suggestion.trim()
  return { text, fullCommand: text, insertPosition: 0 }
}

/** Avoid a background request for a completed task, statement, or literal file content. */
export function endsInQuestion(answer: string): boolean {
  return /[?？؟][*_"'”’)]*$/.test(answer.trimEnd())
}

/** Reject echoes and unexpected model output before offering it as editable input. */
export function prepareReplySuggestion(reply: string, prompt: string, answer: string): string | undefined {
  const value = reply.trim()
  if (!value || value.length > 200 || /^[!\/]/.test(value) || /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(value)) return
  const normalized = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase()
  const key = normalized(value)
  if (!/^empty[.!]?$/.test(key) && key !== normalized(prompt) && key !== normalized(answer)) return value
}
