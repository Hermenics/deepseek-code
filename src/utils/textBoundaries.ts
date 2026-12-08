export const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

function clampOffset(text: string, offset: number): number {
  return Math.max(0, Math.min(text.length, Number.isNaN(offset) ? 0 : Math.trunc(offset)))
}

/** Returns the last extended-grapheme boundary at or before a UTF-16 offset. */
export function safeGraphemeEnd(text: string, offset: number): number {
  const bounded = clampOffset(text, offset)
  if (bounded === 0 || bounded === text.length) return bounded
  return graphemeSegmenter.segment(text).containing(bounded)!.index
}

/** Returns the first extended-grapheme boundary at or after a UTF-16 offset. */
export function safeGraphemeStart(text: string, offset: number): number {
  const bounded = clampOffset(text, offset)
  if (bounded === 0 || bounded === text.length) return bounded
  const previous = graphemeSegmenter.segment(text).containing(bounded - 1)!
  return previous.index + previous.segment.length
}

export function isGraphemeBoundary(text: string, offset: number): boolean {
  return Number.isSafeInteger(offset) && offset >= 0 && offset <= text.length && safeGraphemeStart(text, offset) === offset
}
