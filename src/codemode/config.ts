import { CodeModeError, type CodeModeConfig, type CodeModeLimits } from './types.js'

/**
 * Defaults chosen to be safe for a first opt-in release: a script is expected to replace one
 * model round-trip of related calls, not to become a long-running job.
 */
export const DEFAULT_CODE_MODE_LIMITS: CodeModeLimits = Object.freeze({
  maxCalls: 64,
  maxConcurrentCalls: 4,
  timeoutMs: 120_000,
  maxSyncMs: 5_000,
  maxMemoryBytes: 32 * 1_048_576,
  maxResultBytes: 262_144,
  maxTotalBytes: 1_048_576,
  maxScriptBytes: 32_768,
  maxArgsBytes: 65_536,
})

interface LimitRange {
  min: number
  max: number
}

const LIMIT_RANGES: Record<keyof CodeModeLimits, LimitRange> = {
  maxCalls: { min: 1, max: 1_000 },
  maxConcurrentCalls: { min: 1, max: 16 },
  timeoutMs: { min: 50, max: 1_800_000 },
  maxSyncMs: { min: 10, max: 60_000 },
  maxMemoryBytes: { min: 1_048_576, max: 536_870_912 },
  maxResultBytes: { min: 64, max: 16_777_216 },
  maxTotalBytes: { min: 64, max: 67_108_864 },
  maxScriptBytes: { min: 64, max: 1_048_576 },
  maxArgsBytes: { min: 64, max: 1_048_576 },
}

/**
 * Code Mode is opt-in: it runs only when the caller literally sets `enabled: true`.
 * A missing config, a string such as `"true"`, or any other truthy value keeps it off.
 */
export function isCodeModeEnabled(config: CodeModeConfig | undefined): boolean {
  return config?.enabled === true
}

/** Merges partial limits over the defaults and rejects any value that is not an integer in range. */
export function resolveCodeModeLimits(partial: Partial<CodeModeLimits> | undefined): CodeModeLimits {
  if (partial !== undefined && (partial === null || typeof partial !== 'object' || Array.isArray(partial))) {
    throw new CodeModeError('Code Mode limits must be an object', 'INVALID_LIMITS')
  }
  const limits: CodeModeLimits = { ...DEFAULT_CODE_MODE_LIMITS }
  for (const [name, value] of Object.entries(partial ?? {})) {
    const key = name as keyof CodeModeLimits
    const range = LIMIT_RANGES[key]
    if (!range) throw new CodeModeError(`Unknown Code Mode limit "${name}"`, 'INVALID_LIMITS')
    if (typeof value !== 'number' || !Number.isInteger(value) || value < range.min || value > range.max) {
      throw new CodeModeError(`Code Mode limit "${name}" must be an integer from ${range.min} to ${range.max}`, 'INVALID_LIMITS')
    }
    limits[key] = value
  }
  if (limits.maxTotalBytes < limits.maxResultBytes) {
    throw new CodeModeError('Code Mode limit "maxTotalBytes" must be at least "maxResultBytes"', 'INVALID_LIMITS')
  }
  return limits
}
