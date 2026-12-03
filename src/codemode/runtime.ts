import { logForDebugging } from '../utils/debug.js'
import { newQuickJSWASMModule, type QuickJSHandle, type QuickJSWASMModule } from 'quickjs-emscripten'
import { isCodeModeEnabled, resolveCodeModeLimits } from './config.js'
import {
  CodeModeError,
  CodeModeStopError,
  type CodeModeCallRecord,
  type CodeModeErrorCode,
  type CodeModeEvent,
  type CodeModeExecution,
  type CodeModeLimits,
  type CodeModeOptions,
  type CodeModeRunResult,
} from './types.js'

const MAX_LOG_ENTRIES = 200
const MAX_LOG_CHARS = 2_048

let quickJSModulePromise: Promise<QuickJSWASMModule> | undefined

function getQuickJSModule(): Promise<QuickJSWASMModule> {
  quickJSModulePromise ??= newQuickJSWASMModule()
  return quickJSModulePromise
}

/** The guest context receives only tool, log and frozen args; QuickJS has no host APIs by default. */
const BOOTSTRAP = String.raw`(() => {
  const callBridge = globalThis.__codeModeCall;
  const logBridge = globalThis.__codeModeLog;
  const limits = JSON.parse(globalThis.__codeModeLimits);
  const args = JSON.parse(globalThis.__codeModeArgs);
  const source = globalThis.__codeModeSource;
  for (const key of ['__codeModeCall', '__codeModeLog', '__codeModeLimits', '__codeModeArgs', '__codeModeSource']) delete globalThis[key];
  const freeze = value => {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
      Object.freeze(value);
      for (const child of Object.values(value)) freeze(child);
    }
    return value;
  };
  freeze(args);
  const tool = async (name, toolArgs) => {
    if (typeof name !== 'string' || !name.trim()) throw new Error('tool(name, args) needs a non-empty tool name');
    const values = toolArgs === undefined ? {} : toolArgs;
    if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error('tool(name, args) needs an object of arguments');
    let text;
    try { text = JSON.stringify(values); } catch { throw new Error('tool arguments must be JSON-serializable'); }
    if (typeof text !== 'string') throw new Error('tool arguments must be JSON-serializable');
    if (text.length > limits.maxArgsBytes) {
      const tooLarge = new Error('tool arguments exceed the ' + limits.maxArgsBytes + '-byte limit');
      tooLarge.code = 'ARGUMENTS_TOO_LARGE';
      throw tooLarge;
    }
    const reply = JSON.parse(await callBridge(JSON.stringify([name, text])));
    if (!reply.ok) {
      const failure = new Error(String(reply.error || 'tool call failed'));
      if (reply.code) failure.code = reply.code;
      if (Object.prototype.hasOwnProperty.call(reply, 'partial')) failure.partial = reply.partial;
      if (Object.prototype.hasOwnProperty.call(reply, 'retryable')) failure.retryable = reply.retryable;
      throw failure;
    }
    return reply.value;
  };
  const log = value => logBridge(typeof value === 'string' ? value : JSON.stringify(value));
  Object.assign(globalThis, { tool, log, args });
  let run;
  try {
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    run = new AsyncFunction(source);
  } catch (error) {
    throw new Error('code mode script does not parse as a single function body: ' + error.message);
  }
  globalThis.eval = undefined;
  globalThis.Function = undefined;
  Object.getPrototypeOf(function () {}).constructor = undefined;
  Object.defineProperty(Object.getPrototypeOf(async function () {}), 'constructor', { value: undefined });
  return (async () => {
    let value;
    try { value = await run(); } catch (error) { throw error; }
    let json;
    try { json = JSON.stringify(value === undefined ? null : value); } catch { throw new Error('code mode result is not JSON-serializable'); }
    if (typeof json !== 'string') throw new Error('code mode result is not JSON-serializable');
    return json;
  })();
})()`
/** Script-visible outcome of one bridge request; codes must survive so the script can react. */
type BridgePayload = { ok: true; value: unknown } | { ok: false; error: string; code?: string; partial?: unknown; retryable?: unknown }

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length
}

function messageOf(error: unknown): string {
  try {
    if (error instanceof Error && typeof error.message === 'string') return error.message
  } catch { /* Hostile error values cannot be allowed to strand the bridge. */ }
  try { return String(error) } catch { return 'Tool call failed' }
}

function errorCodeOf(error: unknown): string | undefined {
  try {
    const code = (error as { code?: unknown } | null)?.code
    return typeof code === 'string' ? code : undefined
  } catch { return undefined }
}

/** Rejects asynchronously so callers can always treat the handle the same way. */
function rejectedExecution(error: Error): CodeModeExecution {
  return {
    result: new Promise<CodeModeRunResult>((_resolve, reject) => queueMicrotask(() => reject(error))),
    cancel: () => {},
  }
}

/**
 * Tool results often arrive as JSON text. Parse JSON objects and arrays so the script can work
 * on structured data; leave every other string untouched.
 */
function normalizeToolValue(result: unknown): unknown {
  if (result === undefined) return null
  if (typeof result !== 'string') return result
  const trimmed = result.trim()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return result
  try {
    return JSON.parse(trimmed)
  } catch {
    return result
  }
}

/**
 * Runs one JavaScript script that can call tools by name. The script has no filesystem, network,
 * process or Node access: it only gets `tool(name, args)`, `log(value)` and frozen `args`, and
 * every tool call goes back through `onCall`, which must apply the caller's normal permissions,
 * hooks and audit for that single call. Nothing here approves a tool in bulk.
 *
 * The run is off unless `config.enabled === true`, and it is bounded by calls, concurrency,
 * wall-clock time, synchronous time and bytes. Cancelling `signal` or calling `cancel()` aborts
 * in-flight `onCall` requests through their `signal` and rejects the result.
 */
export function executeCodeModeScript(options: CodeModeOptions): CodeModeExecution {
  if (typeof options.onCall !== 'function') {
    return rejectedExecution(new CodeModeError('Code Mode needs a tool broker that authorizes each call', 'SANDBOX_ERROR'))
  }
  if (!isCodeModeEnabled(options.config)) {
    return rejectedExecution(new CodeModeError('Code Mode is off; enable it explicitly before running a script', 'CODE_MODE_DISABLED'))
  }

  let limits: CodeModeLimits
  try {
    limits = resolveCodeModeLimits(options.config?.limits)
  } catch (error) {
    return rejectedExecution(error instanceof Error ? error : new CodeModeError(messageOf(error), 'INVALID_LIMITS'))
  }

  const script = options.script
  if (typeof script !== 'string' || !script.trim()) {
    return rejectedExecution(new CodeModeError('Code Mode needs a non-empty script', 'INVALID_SCRIPT'))
  }
  const scriptBytes = byteLength(script)
  if (scriptBytes > limits.maxScriptBytes) {
    return rejectedExecution(new CodeModeError(`Code Mode script is ${scriptBytes} bytes, above the ${limits.maxScriptBytes}-byte limit`, 'SCRIPT_TOO_LARGE'))
  }

  let argsJson: string
  try {
    const serialized = JSON.stringify(options.args === undefined ? null : options.args)
    if (typeof serialized !== 'string') throw new Error('not serializable')
    argsJson = serialized
  } catch {
    return rejectedExecution(new CodeModeError('Code Mode arguments are not JSON-serializable', 'ARGUMENTS_NOT_SERIALIZABLE'))
  }
  if (byteLength(argsJson) > limits.maxArgsBytes) {
    return rejectedExecution(new CodeModeError(`Code Mode arguments exceed the ${limits.maxArgsBytes}-byte limit`, 'ARGS_TOO_LARGE'))
  }

  const events: CodeModeEvent[] = []
  const calls: CodeModeCallRecord[] = []
  const startedAt = Date.now()
  const runAbort = new AbortController()
  let totalResultBytes = 0
  let issuedCalls = 0
  let logEntries = 0
  let callLimitReported = false
  let settled = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let runtime: ReturnType<QuickJSWASMModule['newRuntime']> | undefined
  let context: ReturnType<NonNullable<typeof runtime>['newContext']> | undefined
  let resultHandle: QuickJSHandle | undefined
  let interruptReason: 'sync' | 'timeout' | undefined
  let syncStartedAt = startedAt
  let resolveResult: (value: CodeModeRunResult) => void = () => {}
  let rejectResult: (error: Error) => void = () => {}
  let rejectAbortedRun: (error: Error) => void = () => {}
  const abortedRun = new Promise<never>((_resolve, reject) => { rejectAbortedRun = reject })
  void abortedRun.catch(() => {})
  const deferreds = new Set<import('quickjs-emscripten').QuickJSDeferredPromise>()

  // Host-side semaphore: the script may issue calls eagerly, but only this many run at once.
  let activeCalls = 0
  const waiters: Array<{ resolve: () => void; reject: (error: Error) => void }> = []
  let cleanupQueued = false
  const acquire = () => new Promise<void>((resolve, reject) => {
    if (settled) {
      reject(new CodeModeError('Code Mode run already ended', 'CANCELLED'))
      return
    }
    if (activeCalls < limits.maxConcurrentCalls) {
      activeCalls += 1
      resolve()
      return
    }
    waiters.push({ resolve, reject })
  })
  const release = () => {
    const next = waiters.shift()
    if (next) next.resolve()
    else activeCalls -= 1
  }

  const emit = (event: CodeModeEvent) => {
    events.push(event)
    if (!options.onEvent) return
    try {
      options.onEvent(event)
    } catch (error) {
      logForDebugging(`[codemode] onEvent threw: ${messageOf(error)}`)
    }
  }

  const cleanup = () => {
    if (timer) clearTimeout(timer)
    options.signal?.removeEventListener('abort', onAbort)
    if (cleanupQueued) return
    cleanupQueued = true
    const pendingDeferreds = [...deferreds]
    deferreds.clear()
    const pendingResultHandle = resultHandle
    resultHandle = undefined
    const pendingContext = context
    const pendingRuntime = runtime
    context = undefined
    runtime = undefined
    queueMicrotask(() => {
      for (const deferred of pendingDeferreds) {
        try { deferred.dispose() } catch (error) { logForDebugging(`[codemode] deferred cleanup failed: ${messageOf(error)}`) }
      }
      try { pendingResultHandle?.dispose() } catch (error) { logForDebugging(`[codemode] result cleanup failed: ${messageOf(error)}`) }
      try { pendingContext?.dispose() } catch (error) { logForDebugging(`[codemode] context cleanup failed: ${messageOf(error)}`) }
      try { pendingRuntime?.dispose() } catch (error) { logForDebugging(`[codemode] runtime cleanup failed: ${messageOf(error)}`) }
    })
  }

  const fail = (error: Error) => {
    if (settled) return
    settled = true
    runAbort.abort(error)
    for (const waiter of waiters.splice(0)) waiter.reject(error)
    rejectAbortedRun(error)
    cleanup()
    rejectResult(error)
  }

  const succeed = (value: unknown) => {
    if (settled) return
    settled = true
    // A tool call the script never awaited must not keep changing the workspace after the report.
    const error = new CodeModeError('Code Mode run completed', 'CANCELLED')
    runAbort.abort(error)
    for (const waiter of waiters.splice(0)) waiter.reject(error)
    cleanup()
    resolveResult({ value, script, calls, events, usage: { calls: calls.length, resultBytes: totalResultBytes, durationMs: Date.now() - startedAt } })
  }

  const onAbort = () => {
    const reason = options.signal?.reason
    fail(new CodeModeError(reason instanceof Error ? reason.message : 'Code Mode run cancelled', 'CANCELLED'))
  }

  const handleLog = (payload: unknown) => {
    logEntries += 1
    if (logEntries > MAX_LOG_ENTRIES) {
      if (logEntries === MAX_LOG_ENTRIES + 1) emit({ type: 'limit', limit: 'logEntries', message: `Script logs are capped at ${MAX_LOG_ENTRIES} entries` })
      return
    }
    const text = typeof payload === 'string' ? payload : String(payload)
    emit({ type: 'log', message: text.length > MAX_LOG_CHARS ? `${text.slice(0, MAX_LOG_CHARS)}…` : text })
  }

  const handleCall = async (payload: unknown): Promise<BridgePayload> => {
    let tool = ''
    let args: Record<string, unknown> = {}
    try {
      if (typeof payload !== 'string') throw new Error('malformed call payload')
      const envelope = JSON.parse(payload)
      if (!Array.isArray(envelope) || typeof envelope[0] !== 'string' || !envelope[0].trim() || typeof envelope[1] !== 'string') throw new Error('malformed call payload')
      const values: unknown = JSON.parse(envelope[1])
      if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error('tool arguments must be a JSON object')
      tool = envelope[0]
      args = values as Record<string, unknown>
    } catch (error) {
      return { ok: false, error: `Invalid tool call from script: ${messageOf(error)}`, code: 'INVALID_ARGUMENTS' }
    }

    const argsBytes = byteLength(JSON.stringify(args))
    if (argsBytes > limits.maxArgsBytes) {
      return { ok: false, error: `${tool} arguments are ${argsBytes} bytes, above the ${limits.maxArgsBytes}-byte limit`, code: 'ARGUMENTS_TOO_LARGE' }
    }

    if (issuedCalls >= limits.maxCalls) {
      // Latch: every excess attempt is rejected for the script, but only the first one is
      // recorded. A script that keeps calling past the limit would otherwise append one event
      // per attempt, and `events` (also copied by the caller) would grow without bound.
      if (!callLimitReported) {
        callLimitReported = true
        emit({ type: 'limit', limit: 'calls', message: `Script reached the ${limits.maxCalls}-call limit; further calls are rejected` })
      }
      return { ok: false, error: `Code Mode call limit reached (${limits.maxCalls} calls)`, code: 'CALL_LIMIT' }
    }

    const callIndex = ++issuedCalls
    emit({ type: 'tool_call', callIndex, tool, args })

    try {
      await acquire()
    } catch {
      return { ok: false, error: 'Code Mode run already ended', code: 'CANCELLED' }
    }

    const callStarted = Date.now()
    const callAbort = new AbortController()
    const forwardAbort = () => callAbort.abort(runAbort.signal.reason)
    if (runAbort.signal.aborted) forwardAbort()
    else runAbort.signal.addEventListener('abort', forwardAbort, { once: true })

    try {
      if (settled || callAbort.signal.aborted) throw new CodeModeError('Code Mode run ended before this call started', 'CANCELLED')
      const raw = await options.onCall({ callIndex, tool, args, signal: callAbort.signal })
      if (settled) return { ok: false, error: 'Code Mode run already ended', code: 'CANCELLED' }
      const value = normalizeToolValue(raw)
      let serialized: string
      try {
        const json = JSON.stringify(value)
        if (typeof json !== 'string') throw new Error('not serializable')
        serialized = json
      } catch {
        throw new CodeModeError(`${tool} returned a value that cannot cross into the script`, 'NOT_SERIALIZABLE')
      }
      const resultBytes = byteLength(serialized)
      if (resultBytes > limits.maxResultBytes) {
        emit({ type: 'limit', limit: 'resultBytes', message: `${tool} returned ${resultBytes} bytes, above the ${limits.maxResultBytes}-byte per-call limit` })
        throw new CodeModeError(`${tool} returned ${resultBytes} bytes, above the ${limits.maxResultBytes}-byte per-call limit; narrow the call's arguments`, 'RESULT_TOO_LARGE')
      }
      if (totalResultBytes + resultBytes > limits.maxTotalBytes) {
        emit({ type: 'limit', limit: 'totalBytes', message: `Script reached the ${limits.maxTotalBytes}-byte total tool-result limit` })
        throw new CodeModeError(`Code Mode reached its ${limits.maxTotalBytes}-byte total tool-result limit`, 'RESULT_TOO_LARGE')
      }
      totalResultBytes += resultBytes
      const durationMs = Date.now() - callStarted
      calls.push({ callIndex, tool, ok: true, resultBytes, durationMs })
      emit({ type: 'tool_result', callIndex, tool, ok: true, resultBytes, durationMs })
      return { ok: true, value: JSON.parse(serialized) }
    } catch (error) {
      if (settled) return { ok: false, error: 'Code Mode run already ended', code: 'CANCELLED' }
      const durationMs = Date.now() - callStarted
      const message = messageOf(error)
      const code = errorCodeOf(error) ?? (error instanceof CodeModeError ? error.code : undefined)
      let payload: BridgePayload = { ok: false, error: message, ...(code ? { code } : {}) }
      let resultBytes = 0
      if (!(error instanceof CodeModeError)) {
        try {
          const partial = (error as { partial?: unknown } | null)?.partial
          const retryable = (error as { retryable?: unknown } | null)?.retryable
          if (partial !== undefined) payload.partial = partial
          if (retryable !== undefined) payload.retryable = retryable
        } catch { /* Ignore hostile optional error properties. */ }
        try {
          const serialized = JSON.stringify(payload)
          if (typeof serialized === 'string') {
            resultBytes = byteLength(serialized)
            if (resultBytes > limits.maxResultBytes || totalResultBytes + resultBytes > limits.maxTotalBytes) {
              const limit = resultBytes > limits.maxResultBytes ? 'resultBytes' : 'totalBytes'
              emit({ type: 'limit', limit, message: `${tool} error result exceeds the Code Mode byte limit` })
              payload = { ok: false, error: `${tool} error result exceeds the Code Mode byte limit`, code: 'RESULT_TOO_LARGE' }
              resultBytes = 0
            } else {
              totalResultBytes += resultBytes
            }
          }
        } catch {
          payload = { ok: false, error: message, ...(code ? { code } : {}) }
        }
      }
      calls.push({ callIndex, tool, ok: false, resultBytes, durationMs, error: message })
      emit({ type: 'tool_result', callIndex, tool, ok: false, resultBytes, durationMs, error: message })
      // A host stop ends the run and is never handed back to the script to catch or retry.
      if (error instanceof CodeModeStopError) {
        fail(new CodeModeError(message, 'FATAL_TOOL_ERROR'))
        return { ok: false, error: message, code }
      }
      return payload
    } finally {
      runAbort.signal.removeEventListener('abort', forwardAbort)
      release()
    }
  }

  timer = setTimeout(
    () => fail(new CodeModeError(`Code Mode script timed out after ${limits.timeoutMs}ms`, 'TIMEOUT')),
    limits.timeoutMs,
  )

  const result = new Promise<CodeModeRunResult>((resolve, reject) => {
    resolveResult = resolve
    rejectResult = reject
  })

  if (options.signal) {
    if (options.signal.aborted) queueMicrotask(onAbort)
    else options.signal.addEventListener('abort', onAbort, { once: true })
  }

  const failSandbox = (error: unknown) => {
    if (settled) return
    const message = messageOf(error)
    if (interruptReason === 'sync') {
      fail(new CodeModeError(`Code Mode script exceeded its ${limits.maxSyncMs}ms synchronous limit`, 'TIMEOUT'))
    } else if (interruptReason === 'timeout' || Date.now() - startedAt >= limits.timeoutMs) {
      fail(new CodeModeError(`Code Mode script timed out after ${limits.timeoutMs}ms`, 'TIMEOUT'))
    } else {
      fail(new CodeModeError(`Code Mode sandbox failed: ${message}`, 'SANDBOX_ERROR'))
    }
  }

  const pumpJobs = () => {
    if (settled || !runtime) return
    syncStartedAt = Date.now()
    try {
      const result = runtime.executePendingJobs()
      if ('error' in result && result.error) {
        const errorHandle = result.error
        const detail = errorHandle.context.dump(errorHandle)
        errorHandle.dispose()
        failSandbox(detail && typeof detail === 'object' ? (detail as { message?: unknown }).message ?? detail : detail ?? 'QuickJS job failed')
      }
    } catch (error) {
      failSandbox(error)
    }
  }

  const run = async () => {
    try {
      const quickJS = await getQuickJSModule()
      if (settled) return

      runtime = quickJS.newRuntime()
      runtime.setMemoryLimit(limits.maxMemoryBytes)
      runtime.setMaxStackSize(Math.min(1_048_576, Math.floor(limits.maxMemoryBytes / 8)))
      runtime.setInterruptHandler(() => {
        const now = Date.now()
        if (now - startedAt >= limits.timeoutMs) {
          interruptReason = 'timeout'
          return true
        }
        if (now - syncStartedAt >= limits.maxSyncMs) {
          interruptReason = 'sync'
          return true
        }
        return false
      })
      context = runtime.newContext()

      const callBridge = context.newFunction('__codeModeCall', payloadHandle => {
        const deferred = context!.newPromise()
        deferreds.add(deferred)
        deferred.settled.then(() => {
          deferreds.delete(deferred)
          pumpJobs()
        })
        const bridgeCall = async () => {
          let serialized: string
          try {
            const payload = await handleCall(context!.getString(payloadHandle))
            serialized = JSON.stringify(payload)
          } catch {
            failSandbox(new CodeModeError('Code Mode tool bridge failed safely', 'SANDBOX_ERROR'))
            return
          }
          if (settled) return
          if (typeof serialized !== 'string' || !context) {
            failSandbox(new CodeModeError('Code Mode tool bridge returned an invalid payload', 'SANDBOX_ERROR'))
            return
          }
          let handle
          try {
            handle = context.newString(serialized)
            deferred.resolve(handle)
          } catch (error) {
            failSandbox(error)
          } finally {
            handle?.dispose()
          }
        }
        void bridgeCall().catch(() => failSandbox(new CodeModeError('Code Mode tool bridge failed safely', 'SANDBOX_ERROR')))
        return deferred.handle
      })
      callBridge.consume(handle => context!.setProp(context!.global, '__codeModeCall', handle))

      const logBridge = context.newFunction('__codeModeLog', value => handleLog(context!.getString(value)))
      logBridge.consume(handle => context!.setProp(context!.global, '__codeModeLog', handle))

      const setGlobalString = (name: string, value: string) => {
        const handle = context!.newString(value)
        try { context!.setProp(context!.global, name, handle) } finally { handle.dispose() }
      }
      setGlobalString('__codeModeLimits', JSON.stringify({ maxArgsBytes: limits.maxArgsBytes }))
      setGlobalString('__codeModeArgs', argsJson)
      setGlobalString('__codeModeSource', script)
      syncStartedAt = Date.now()

      const evaluated = context.evalCode(BOOTSTRAP, 'codemode-bootstrap.js')
      if (evaluated.error) {
        const detail = context.dump(evaluated.error)
        evaluated.error.dispose()
        throw new Error(typeof detail === 'object' && detail && 'message' in detail ? String(detail.message) : String(detail))
      }

      const promise = evaluated.value
      resultHandle = promise
      const resolvedPromise = context.resolvePromise(promise)
      pumpJobs()
      const resolved = await Promise.race([resolvedPromise, abortedRun])
      promise.dispose()
      resultHandle = undefined
      if (resolved.error) {
        const detail = context.dump(resolved.error)
        resolved.error.dispose()
        const text = typeof detail === 'object' && detail && 'message' in detail ? String(detail.message) : String(detail)
        throw new Error(text)
      }
      const valueJson = context.getString(resolved.value)
      resolved.value.dispose()
      const valueBytes = byteLength(valueJson)
      if (valueBytes > limits.maxResultBytes) throw new CodeModeError(`Code Mode result is ${valueBytes} bytes, above the ${limits.maxResultBytes}-byte limit`, 'RESULT_TOO_LARGE')
      succeed(JSON.parse(valueJson))
    } catch (error) {
      if (!settled) {
        if (error instanceof CodeModeError) fail(error)
        else failSandbox(error)
      }
    }
  }

  void run()

  return {
    result,
    cancel: (reason = 'Code Mode run cancelled') => fail(new CodeModeError(reason, 'CANCELLED')),
  }
}
