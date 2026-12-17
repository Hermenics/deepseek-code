import { expect, test } from 'bun:test'
import { fileDiff } from '../src/tools/shared/fileDiff.js'

type Line = { type: 'added' | 'removed' | 'context'; text: string; lineNo: number }

// Deliberately independent, small reference for repeated lines and ambiguous matches.
function common(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0
  return a[0] === b[0] ? 1 + common(a.slice(1), b.slice(1))
    : Math.max(common(a.slice(1), b), common(a, b.slice(1)))
}

test('compact diff reconstructs both files using a minimal number of changes', () => {
  const samples = Array.from({ length: 31 }, (_, n) => (n + 1).toString(2).slice(1).split(''))
  for (const a of samples) for (const b of samples) {
    const diff = JSON.parse(fileDiff('fixture', a.join('\n'), b.join('\n')))
    const lines: Line[] = diff.lines
    if (a.join() === b.join()) {
      expect(lines).toEqual([])
      continue
    }
    const project = (skip: Line['type']) => lines.filter(l => l.type !== skip).map(l => l.text.slice(1))
    expect(project('added')).toEqual(a)
    expect(project('removed')).toEqual(b)
    const length = common(a, b)
    expect([diff.removed, diff.added]).toEqual([a.length - length, b.length - length])
  }
})

test('a near-limit single-line edit retains its original location without counting the context', () => {
  const lines = Array.from({ length: 5000 }, (_, n) => 'line-' + n)
  const before = lines.join('\n')
  lines[4764] = 'updated'
  const diff = JSON.parse(fileDiff('fixture', before, lines.join('\n')))
  expect(diff).toMatchObject({ firstChanged: 4765, added: 1, removed: 1 })
  expect(diff.lines.slice(4764, 4766)).toEqual([
    { type: 'removed', text: '-line-4764', lineNo: 4765 },
    { type: 'added', text: '+updated', lineNo: 4765 },
  ])
})
