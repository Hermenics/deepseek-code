export const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

// Bun 1.4.0 can include the preceding grapheme when the index is at a boundary.
const hasAccurateContaining = graphemeSegmenter.segment('a😀').containing(1)?.index === 1

function graphemeContaining(text: string, offset: number): Intl.SegmentData | undefined {
  const segments = graphemeSegmenter.segment(text)
  if (hasAccurateContaining) return segments.containing(offset)
  for (const part of segments) {
    if (part.index + part.segment.length > offset) return part
  }
}

function clampOffset(text: string, offset: number): number {
  return Math.max(0, Math.min(text.length, Number.isNaN(offset) ? 0 : Math.trunc(offset)))
}

/** Returns the last extended-grapheme boundary at or before a UTF-16 offset. */
export function safeGraphemeEnd(text: string, offset: number): number {
  const bounded = clampOffset(text, offset)
  if (bounded === 0 || bounded === text.length) return bounded
  return graphemeContaining(text, bounded)!.index
}

/** Returns the first extended-grapheme boundary at or after a UTF-16 offset. */
export function safeGraphemeStart(text: string, offset: number): number {
  const bounded = clampOffset(text, offset)
  if (bounded === 0 || bounded === text.length) return bounded
  const previous = graphemeContaining(text, bounded - 1)!
  return previous.index + previous.segment.length
}

export function isGraphemeBoundary(text: string, offset: number): boolean {
  return Number.isSafeInteger(offset) && offset >= 0 && offset <= text.length && safeGraphemeStart(text, offset) === offset
}
