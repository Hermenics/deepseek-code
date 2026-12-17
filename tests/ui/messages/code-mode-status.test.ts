import { describe, expect, it } from 'bun:test'
import { codeModeTranscriptDetail, isToolError, summarizeCodeModePayload, summarizeToolPayload } from '../../../src/ui/messages/toolDisplay.js'
import { ToolCallTracker } from '../../../src/ui/messages/toolCallState.js'

const errorEnvelope = (code: string, message: string) => JSON.stringify({
  schemaVersion: 1,
  status: 'error',
  error: { kind: 'tool', code, message, retryable: false },
})

describe('Code Mode result classification', () => {
  it('keeps transcript details expandable while redacting secrets from script and output', () => {
    const secret = 'sk-1234567890abcdef1234567890'
    const detail = JSON.parse(codeModeTranscriptDetail(`const apiKey = "${secret}"\nreturn apiKey`, JSON.stringify({ apiKey: secret })))

    expect(detail.arg).toContain('[REDACTED]')
    expect(detail.arg).not.toContain(secret)
    expect(detail.output).toContain('[REDACTED]')
    expect(detail.output).not.toContain(secret)
  })

  it('treats the versioned failure envelope as an error, not a successful object', () => {
    const failure = errorEnvelope('FATAL_TOOL_ERROR', 'A hook blocked the call')
    expect(isToolError(failure)).toBe(true)
    expect(summarizeCodeModePayload(failure)).toContain('FATAL_TOOL_ERROR')
    expect(summarizeCodeModePayload(failure)).toContain('A hook blocked the call')
  })

  it('keeps a successful run out of the error state and summarizes its calls', () => {
    const ok = JSON.stringify({ schemaVersion: 1, status: 'ok', value: { answer: 42 }, calls: [{}, {}], usage: { calls: 2 } })
    expect(isToolError(ok)).toBe(false)
    expect(summarizeCodeModePayload(ok)).toBe('ok · 2 calls')
  })

  it('marks a partial envelope with an error as a failure, since the call did not fully succeed', () => {
    const partial = JSON.stringify({ schemaVersion: 1, status: 'partial', error: { code: 'SHELL_EXIT', message: 'exited 1' }, partial: {} })
    expect(isToolError(partial)).toBe(true)
    expect(summarizeToolPayload('shell', partial)).toContain('SHELL_EXIT')
  })

  it('still recognizes the legacy string error field', () => {
    expect(isToolError(JSON.stringify({ error: 'boom' }))).toBe(true)
    expect(summarizeToolPayload('code_mode', JSON.stringify({ error: 'boom' }))).toContain('boom')
  })

  it('explains why a targeted test did not run before the normal approval prompt', () => {
    const output = JSON.stringify({ schemaVersion: 1, status: 'error',
      error: { code: 'VERIFICATION_COMMAND_MISMATCH', message: 'Command not run. No project test command was detected.' } })
    expect(summarizeToolPayload('shell', output)).toBe('Not run · Verification requires the full project test suite.')
  })
})

describe('ToolCallTracker', () => {
  it('does not settle the card of a slower parallel call with the same tool name', () => {
    const tracker = new ToolCallTracker()
    const first = tracker.start('read_file', 'a.txt', 'call-1')
    const second = tracker.start('read_file', 'b.txt', 'call-2')

    // The first call finishes while the second still runs and owns the shown card.
    expect(tracker.finish('read_file', 'call-1')).toBeUndefined()
    expect(tracker.inFlight).toBe(1)

    const settled = tracker.finish('read_file', 'call-2')
    expect(settled?.key).toBe('call-2')
    expect(settled?.args).toBe('b.txt')
    expect(tracker.next()).toBeUndefined()
    expect(tracker.inFlight).toBe(0)
    expect(first.key).toBe('call-1')
    expect(second.key).toBe('call-2')
  })

  it('promotes the call still running after the shown one finishes', () => {
    const tracker = new ToolCallTracker()
    tracker.start('grep', 'first', 'call-1')
    tracker.start('grep', 'second', 'call-2')

    expect(tracker.finish('grep', 'call-2')?.key).toBe('call-2')
    expect(tracker.next()?.key).toBe('call-1')
    expect(tracker.finish('grep', 'call-1')?.key).toBe('call-1')
  })

  it('settles a streamed preview without a call id, then clears on abort', () => {
    const tracker = new ToolCallTracker()
    const preview = tracker.start('shell', 'echo hi')
    expect(preview.key.startsWith('stream:')).toBe(true)
    expect(tracker.finish('shell')?.key).toBe(preview.key)

    tracker.start('shell', 'echo hi', 'call-9')
    tracker.clear()
    expect(tracker.inFlight).toBe(0)
    expect(tracker.next()).toBeUndefined()
  })
})
