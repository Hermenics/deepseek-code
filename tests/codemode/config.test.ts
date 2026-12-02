import { describe, expect, test } from 'bun:test'
import { DEFAULT_CODE_MODE_LIMITS, isCodeModeEnabled, resolveCodeModeLimits } from '../../src/codemode/config.js'

describe('code mode config', () => {
  test('is opt-in through a literal true only', () => {
    expect(isCodeModeEnabled(undefined)).toBe(false)
    expect(isCodeModeEnabled({})).toBe(false)
    expect(isCodeModeEnabled({ enabled: false })).toBe(false)
    expect(isCodeModeEnabled({ enabled: 'true' as unknown as boolean })).toBe(false)
    expect(isCodeModeEnabled({ enabled: true })).toBe(true)
  })

  test('merges partial limits over bounded defaults', () => {
    expect(resolveCodeModeLimits(undefined)).toEqual(DEFAULT_CODE_MODE_LIMITS)
    expect(resolveCodeModeLimits({ maxCalls: 3, maxConcurrentCalls: 1 })).toEqual({ ...DEFAULT_CODE_MODE_LIMITS, maxCalls: 3, maxConcurrentCalls: 1 })
    expect(DEFAULT_CODE_MODE_LIMITS.maxConcurrentCalls).toBeLessThanOrEqual(4)
    expect(DEFAULT_CODE_MODE_LIMITS.maxMemoryBytes).toBe(32 * 1_048_576)
    expect(Object.isFrozen(DEFAULT_CODE_MODE_LIMITS)).toBe(true)
  })

  test('rejects values that are not integers in range', () => {
    for (const limits of [
      { maxCalls: 0 },
      { maxCalls: 1_001 },
      { maxCalls: 1.5 },
      { maxConcurrentCalls: 17 },
      { timeoutMs: 10 },
      { maxScriptBytes: 1 },
      { maxMemoryBytes: 1_023 },
      { maxMemoryBytes: 536_870_913 },
      { maxResultBytes: 4_096, maxTotalBytes: 1_024 },
      { unknownLimit: 1 } as Record<string, number>,
    ]) {
      expect(() => resolveCodeModeLimits(limits)).toThrow()
      try {
        resolveCodeModeLimits(limits)
      } catch (error) {
        expect((error as { code?: string }).code).toBe('INVALID_LIMITS')
      }
    }
  })
})
