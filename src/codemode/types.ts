/** Hard ceilings applied to one Code Mode run. Every value is validated by `resolveCodeModeLimits`. */
export interface CodeModeLimits {
  /** Tool calls a script may issue, counting calls that fail. */
  maxCalls: number
  /** Tool calls allowed in flight at once; further calls wait for a slot. */
  maxConcurrentCalls: number
  /** Wall-clock limit for the whole run, including time spent waiting on tools. */
  timeoutMs: number
  /** Longest uninterrupted synchronous stretch allowed inside the sandbox. */
  maxSyncMs: number
  /** Maximum memory allocated by the QuickJS guest runtime, in bytes. */
  maxMemoryBytes: number
  /** Serialized size ceiling for one tool result handed to the script, and for the script's own result. */
  maxResultBytes: number
  /** Serialized size ceiling for all tool results handed to the script in the run. */
  maxTotalBytes: number
  /** Size ceiling for the script source. */
  maxScriptBytes: number
  /** Size ceiling for one call's arguments, and for the run arguments. */
  maxArgsBytes: number
}

/**
 * Code Mode configuration merged from settings. `enabled` must be literally `true`:
 * every other value, including a missing key, keeps Code Mode off.
 */
export interface CodeModeConfig {
  enabled?: boolean
  limits?: Partial<CodeModeLimits>
}

/** One request the script makes for a tool the host must authorize and run. */
export interface CodeModeToolRequest {
  /** 1-based position of this call in the run, in the order the script issued it. */
  callIndex: number
  tool: string
  args: Record<string, unknown>
  /**
   * Aborted when the run is cancelled, times out, or ends, including calls the script never
   * awaited, so no tool keeps working after the run reports.
   */
  signal: AbortSignal
}

/**
 * Runs one authorized tool call through the caller's normal path, including permissions,
 * risk checks, hooks, output limits and audit. Resolve with the tool's text result (or any
 * JSON value); reject to fail only that call. A rejection carrying `code` keeps that code
 * visible to the script. The runtime never executes a tool itself.
 */
export type CodeModeToolBroker = (request: CodeModeToolRequest) => Promise<unknown>

/** Everything an observer needs to show script and internal calls while they happen. */
export type CodeModeEvent =
  | { type: 'tool_call'; callIndex: number; tool: string; args: Record<string, unknown> }
  | { type: 'tool_result'; callIndex: number; tool: string; ok: boolean; resultBytes: number; durationMs: number; error?: string }
  | { type: 'log'; message: string }
  | { type: 'limit'; limit: 'calls' | 'resultBytes' | 'totalBytes' | 'logEntries'; message: string }

/** Summary of one tool call, kept after the run for inspection and audit. */
export interface CodeModeCallRecord {
  callIndex: number
  tool: string
  ok: boolean
  resultBytes: number
  durationMs: number
  error?: string
}

export interface CodeModeUsage {
  calls: number
  resultBytes: number
  durationMs: number
}

export interface CodeModeRunResult {
  /** The script's return value, which must be JSON-serializable. */
  value: unknown
  /** The exact source that ran, so the caller can show it and store it. */
  script: string
  calls: CodeModeCallRecord[]
  events: CodeModeEvent[]
  usage: CodeModeUsage
}

export interface CodeModeOptions {
  script: string
  /** Frozen value exposed to the script as `args`. */
  args?: unknown
  config?: CodeModeConfig
  onCall: CodeModeToolBroker
  onEvent?(event: CodeModeEvent): void
  signal?: AbortSignal
}

/** Handle for a running script. `result` settles exactly once. */
export interface CodeModeExecution {
  result: Promise<CodeModeRunResult>
  cancel(reason?: string): void
}

export type CodeModeErrorCode =
  | 'CODE_MODE_DISABLED'
  | 'INVALID_LIMITS'
  | 'INVALID_SCRIPT'
  | 'SCRIPT_TOO_LARGE'
  | 'ARGS_TOO_LARGE'
  | 'ARGUMENTS_NOT_SERIALIZABLE'
  | 'CALL_LIMIT'
  | 'RESULT_TOO_LARGE'
  | 'NOT_SERIALIZABLE'
  | 'TIMEOUT'
  | 'CANCELLED'
  | 'FATAL_TOOL_ERROR'
  | 'SANDBOX_ERROR'

/** Failure of a Code Mode run as a whole, as opposed to a failure of one tool call. */
export class CodeModeError extends Error {
  readonly code: CodeModeErrorCode

  constructor(message: string, code: CodeModeErrorCode) {
    super(message)
    this.name = 'CodeModeError'
    this.code = code
  }
}

/**
 * A broker throws this when the host's decision must end the whole run, for example a user
 * denial that the normal agent loop treats as a stop, or a hook block. The script cannot catch
 * it: the run rejects with `FATAL_TOOL_ERROR` instead of handing the denial back to the script.
 */
export class CodeModeStopError extends Error {
  readonly code?: string

  constructor(message = 'Code Mode run stopped by the host', code?: string) {
    super(message)
    this.name = 'CodeModeStopError'
    this.code = code
  }
}
