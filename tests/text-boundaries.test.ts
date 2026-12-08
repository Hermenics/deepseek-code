import { expect, it } from 'bun:test'
import { isGraphemeBoundary, safeGraphemeEnd, safeGraphemeStart } from '../src/utils/textBoundaries.js'

it('rounds both ways at every code unit, including flags, joined emoji, combining marks and CRLF', () => {
  const clusters = ['A', '🇧🇷', 'e\u0301', '\r\n', '👩🏽‍💻', 'Z']
  const text = clusters.join('')
  let start = 0
  for (const cluster of clusters) {
    const end = start + cluster.length
    for (let i = start; i < end; i++) {
      expect(safeGraphemeEnd(text, i)).toBe(start)
      expect(safeGraphemeStart(text, i)).toBe(i === start ? start : end)
      expect(isGraphemeBoundary(text, i)).toBe(i === start)
    }
    start = end
  }
  for (const bound of [safeGraphemeEnd, safeGraphemeStart]) {
    expect(bound(text, Infinity)).toBe(text.length)
    expect(bound(text, NaN)).toBe(0)
    expect(bound('', 9)).toBe(0)
  }
})
