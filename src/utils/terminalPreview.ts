import { stripVTControlCharacters } from 'node:util'
import { redactSecrets } from '../orchestration/events.js'

/** Untrusted previews may come from other projects, old sessions or API responses. */
export function safeDisplayText(value: string): string {
  const text = stripVTControlCharacters(value).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, ' ')
  return String(redactSecrets(text))
}

export function previewLine(value = ''): string {
  return safeDisplayText(value.slice(0, 2048)).replace(/\s+/g, ' ').trim()
}
