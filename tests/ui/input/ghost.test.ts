import { describe, expect, it } from 'bun:test'
import { computeGhostText, getSuggestedReplyGhost, prepareReplySuggestion, endsInQuestion } from '../../../src/ui/input/ghost/index.js'
import { getArgumentHint } from '../../../src/ui/input/ghost/argumentHints.js'
import { getMatches } from '../../../src/ui/input/commandMatches.js'

function argumentHint(value: string) {
  return computeGhostText(value, value.length)
}

describe('input ghost text', () => {
  it('shows the /goal argument placeholder at the command boundary', () => {
    expect(argumentHint('/goal')).toMatchObject({
      text: '[<condition> | clear]',
      fullCommand: '/goal',
    })
    expect(argumentHint('/goal ')).toMatchObject({
      text: '[<condition> | clear]',
    })
  })

  it('does not show inline command or history completions', () => {
    expect(computeGhostText('/go', '/go'.length)).toBeNull()
    expect(computeGhostText('fix th', 'fix th'.length)).toBeNull()
  })

  it('keeps the slash-command dropdown suggestions separate', () => {
    expect(getMatches('/go')).toContain('/goal')
    expect(getMatches('/goal')).toContain('/goal')
  })

  it('keeps placeholders display-only', () => {
    const hint = getArgumentHint('/goal')
    expect(hint?.fullCommand).toBe('/goal')
    expect(hint?.text).toBe('[<condition> | clear]')
  })

  it('does not hint while the cursor is inside the input', () => {
    expect(computeGhostText('/goal', 3)).toBeNull()
  })

  it('shows a complete suggested reply only for an empty input', () => {
    expect(getSuggestedReplyGhost('', 'yes, you can commit it.')).toMatchObject({
      text: 'yes, you can commit it.', fullCommand: 'yes, you can commit it.', insertPosition: 0,
    })
    expect(getSuggestedReplyGhost('no', 'yes, you can commit it.')).toBeNull()
  })
})

it('never suggests resending the last turn, hidden control characters or commands', () => {
  const consider = (value: string) => prepareReplySuggestion(value, 'Run tests', 'Tests passed.')
  for (const text of [' Run  tests ', 'tests passed.', 'EMPTY', 'Empty.', '!cmd', ' /quit', 'a\nb', '\x1b[2Kreply', 'x'.repeat(501)]) {
    expect(consider(text)).toBeUndefined()
  }
  expect(consider('  Show the diff. ')).toBe('Show the diff.')
})

it('only requests a suggested reply for a closing question', () => {
  for (const answer of ['Run the tests?', 'Ready?**  ', '先に確認しますか？', 'هل أتابع؟']) {
    expect(endsInQuestion(answer)).toBe(true)
  }
  for (const answer of ['', 'DSC-8799', 'Fixed. Tests passed.', 'Why? Because of the timeout.', 'See /docs?q=test']) {
    expect(endsInQuestion(answer)).toBe(false)
  }
})
