import { TaskRuntimeError } from './lifecycle.js'
import { CONVERSATION_MESSAGE_BYTES } from '../agent/toolOutputBudget.js'

/** Four complete per-request payloads fit in one primary turn's shared byte budget. */
export const AGGREGATE_TURN_BYTES = 4 * CONVERSATION_MESSAGE_BYTES
/** @deprecated Use AGGREGATE_TURN_BYTES; request and captured output share this pool. */
export const AGGREGATE_REQUEST_BYTES = AGGREGATE_TURN_BYTES

export interface AggregateBudgetLimits {
  maxAggregateTokens?: number
  maxAggregateCostUsd?: number
}

export interface AggregateBudgetUsage {
  tokens?: number
  costUsd?: number
}

export interface AggregateBudgetState {
  tokens: number
  costUsd: number
  unmeasuredTokens: boolean
  unmeasuredCost: boolean
  unavailable: boolean
}

export type AggregateUsageStatus = 'measured' | 'partial' | 'unavailable'

/** A read-only view of usage measured against the existing aggregate limits. */
export interface AggregateBudgetUsageSnapshot {
  limits: AggregateBudgetLimits
  /** True only when the existing budget already rejected work or reported exhaustion. */
  blocked: boolean
  tokens: number
  tokenUsageStatus: AggregateUsageStatus
  costUsd: number
  costUsageStatus: AggregateUsageStatus
}

/** Tracks one-shot UI notices by the budget group that produced the measured usage. */
export class AggregateBudgetWarningTracker {
  private readonly watches = new Map<string, {
    getSnapshot: () => AggregateBudgetUsageSnapshot
    notify: (warning: string) => void
  }>()

  watch(groupId: string, getSnapshot: () => AggregateBudgetUsageSnapshot, notify: (warning: string) => void): void {
    this.watches.set(groupId, { getSnapshot, notify })
  }

  /** Checks one original group; a delivered warning consumes that group's watcher exactly once. */
  check(groupId: string): boolean {
    const watch = this.watches.get(groupId)
    if (!watch) return false
    const warning = formatAggregateBudgetWarning(watch.getSnapshot())
    if (!warning) return false
    this.watches.delete(groupId)
    watch.notify(warning)
    return true
  }

  clear(groupId: string): void {
    this.watches.delete(groupId)
  }
}

/** Formats a single user-facing notice without changing aggregate budget enforcement. */
export function formatAggregateBudgetWarning(snapshot: AggregateBudgetUsageSnapshot): string | undefined {
  const notices: string[] = []
  const { maxAggregateTokens, maxAggregateCostUsd } = snapshot.limits
  const knownLimitReached = (maxAggregateTokens !== undefined
      && snapshot.tokenUsageStatus !== 'unavailable'
      && snapshot.tokens >= maxAggregateTokens)
    || (maxAggregateCostUsd !== undefined
      && snapshot.costUsageStatus !== 'unavailable'
      && snapshot.costUsd >= maxAggregateCostUsd)
  if (!snapshot.blocked && !knownLimitReached) return undefined

  if (maxAggregateTokens !== undefined) {
    if (snapshot.tokenUsageStatus === 'unavailable' && snapshot.blocked) {
      notices.push(`Token usage is unavailable, so the ${maxAggregateTokens.toLocaleString()}-token limit cannot be verified.`)
    } else if (snapshot.tokenUsageStatus === 'partial' && snapshot.tokens >= maxAggregateTokens) {
      const outcome = snapshot.tokens > maxAggregateTokens ? 'exceeds' : 'reaches'
      notices.push(`At least ${snapshot.tokens.toLocaleString()} tokens were measured, which ${outcome} the ${maxAggregateTokens.toLocaleString()}-token limit; some usage is unavailable.`)
    } else if (snapshot.tokenUsageStatus === 'partial' && snapshot.blocked) {
      notices.push(`At least ${snapshot.tokens.toLocaleString()} tokens were measured, but some usage is unavailable against the ${maxAggregateTokens.toLocaleString()}-token limit.`)
    } else if (snapshot.tokens >= maxAggregateTokens) {
      notices.push(`The aggregate token limit was reached (${snapshot.tokens.toLocaleString()} / ${maxAggregateTokens.toLocaleString()}).`)
    }
  }

  if (maxAggregateCostUsd !== undefined) {
    if (snapshot.costUsageStatus === 'unavailable' && snapshot.blocked) {
      notices.push(`Cost usage is unavailable, so the $${maxAggregateCostUsd.toFixed(4)} limit cannot be verified.`)
    } else if (snapshot.costUsageStatus === 'partial' && snapshot.costUsd >= maxAggregateCostUsd) {
      const outcome = snapshot.costUsd > maxAggregateCostUsd ? 'exceeds' : 'reaches'
      notices.push(`At least $${snapshot.costUsd.toFixed(4)} of estimated cost was measured, which ${outcome} the $${maxAggregateCostUsd.toFixed(4)} limit; some usage is unavailable.`)
    } else if (snapshot.costUsageStatus === 'partial' && snapshot.blocked) {
      notices.push(`The partial estimated cost subtotal is $${snapshot.costUsd.toFixed(4)}; some usage is unavailable against the $${maxAggregateCostUsd.toFixed(4)} limit.`)
    } else if (snapshot.costUsd >= maxAggregateCostUsd) {
      notices.push(`The estimated aggregate cost limit was reached ($${snapshot.costUsd.toFixed(4)} / $${maxAggregateCostUsd.toFixed(4)}).`)
    }
  }

  if (notices.length === 0 && snapshot.blocked) {
    notices.push('The aggregate budget blocked a model call, but the available usage does not identify which limit caused it.')
  }
  return notices.length > 0
    ? `⚠ Aggregate budget: ${notices.join(' ')} Further model calls are blocked by the existing aggregate budget.`
    : undefined
}

export interface AggregateBudgetLease {
  /** Remaining aggregate total, suitable only as a completion-token cap; prompt usage is unknown until the provider responds. */
  maxTokens?: number
  // shortcut: prompt tokens and cost have no trusted preflight count, upgrade when each configured provider supplies one.
  /** Explicit name for callers that need to cap generated output before dispatch. */
  maxCompletionTokens?: number
  maxCostUsd?: number
  /** Reserve the exact UTF-8 size of one complete serialized provider body before dispatch. */
  reserveRequestBytes(bytes: number): number
  reportUsage(usage: AggregateBudgetUsage): { exceeded: boolean; exhausted: boolean; unavailable: boolean }
  release(): void
}

export type AggregateBudgetRequestKind = 'primary-stream' | 'side-question'

function hasMeteredLimit(limits: AggregateBudgetLimits): boolean {
  return limits.maxAggregateTokens !== undefined || limits.maxAggregateCostUsd !== undefined
}

interface RequestPermit {
  limits: AggregateBudgetLimits
  release(): void
}

interface Waiter {
  getLimits: () => AggregateBudgetLimits
  kind?: AggregateBudgetRequestKind
  resolve(permit: RequestPermit): void
  signal?: AbortSignal
  onAbort?: () => void
}

class AggregateRequestGate {
  private activeRequests = 0
  private shareableStream = false
  private readonly waiters: Waiter[] = []

  acquire(getLimits: Waiter['getLimits'], signal?: AbortSignal, kind?: AggregateBudgetRequestKind) {
    if (signal?.aborted) return Promise.reject(signal.reason ?? new TaskRuntimeError('CANCELLED', 'Budget request was cancelled'))
    return new Promise<RequestPermit>((resolve, reject) => {
      const waiter: Waiter = { getLimits, kind, resolve, signal }
      if (signal) {
        waiter.onAbort = () => {
          const index = this.waiters.indexOf(waiter)
          if (index !== -1) this.waiters.splice(index, 1)
          reject(signal.reason ?? new TaskRuntimeError('CANCELLED', 'Budget request was cancelled'))
        }
        signal.addEventListener('abort', waiter.onAbort, { once: true })
      }
      this.waiters.push(waiter)
      this.drain()
    })
  }

  private drain(): void {
    if (this.activeRequests === 0) {
      const next = this.waiters.shift()
      if (next) this.grant(next)
    }
    if (!this.shareableStream || this.activeRequests !== 1) return

    // Prompt usage cannot be reserved before dispatch, so only an uncapped pair may overlap.
    const index = this.waiters.findIndex(waiter => waiter.kind === 'side-question' && !hasMeteredLimit(waiter.getLimits()))
    if (index !== -1) this.grant(this.waiters.splice(index, 1)[0]!)
  }

  private grant(waiter: Waiter): void {
    if (waiter.signal && waiter.onAbort) waiter.signal.removeEventListener('abort', waiter.onAbort)
    const limits = waiter.getLimits()
    const canShare = waiter.kind === 'primary-stream' && !hasMeteredLimit(limits)
    if (canShare) this.shareableStream = true
    this.activeRequests++
    let released = false
    waiter.resolve({ limits, release: () => {
      if (released) return
      released = true
      this.activeRequests--
      if (canShare) this.shareableStream = false
      this.drain()
    } })
  }
}

/** Carries usage forward across model requests in one task group. */
export class TaskAggregateBudget {
  private readonly gate = new AggregateRequestGate()
  private usedBytes = 0
  private pendingUsage = 0

  constructor(private readonly usage: AggregateBudgetState, private readonly onUsageChanged: () => void) {}

  snapshotUsage(): AggregateBudgetState {
    // A restarted process cannot recover the usage of a request still in flight.
    return {
      ...this.usage,
      unmeasuredTokens: this.usage.unmeasuredTokens || this.pendingUsage > 0,
      unmeasuredCost: this.usage.unmeasuredCost || this.pendingUsage > 0,
    }
  }

  /** Charge observed output only when the full byte count fits in the shared turn pool. */
  recordOutputBytes(bytes: number): boolean {
    if (!Number.isSafeInteger(bytes) || bytes < 0) return false
    if (bytes > AGGREGATE_TURN_BYTES - this.usedBytes) {
      this.usedBytes = AGGREGATE_TURN_BYTES
      return false
    }
    this.usedBytes += bytes
    return true
  }

  async acquire(settings: AggregateBudgetLimits | (() => AggregateBudgetLimits), signal?: AbortSignal, kind?: AggregateBudgetRequestKind): Promise<AggregateBudgetLease> {
    const getLimits = typeof settings === 'function' ? settings : () => settings
    const { limits, release } = await this.gate.acquire(getLimits, signal, kind)
    if (signal?.aborted) {
      release()
      signal.throwIfAborted()
    }
    const fail = (code: string, message: string): never => { release(); throw new TaskRuntimeError(code, message) }
    if (this.usage.unavailable || (limits.maxAggregateTokens !== undefined && this.usage.unmeasuredTokens) ||
      (limits.maxAggregateCostUsd !== undefined && this.usage.unmeasuredCost)) {
      fail('AGGREGATE_BUDGET_UNAVAILABLE', 'Prior model usage in this task group could not be measured; no further model calls are allowed')
    }
    if (limits.maxAggregateTokens !== undefined && this.usage.tokens >= limits.maxAggregateTokens) {
      fail('AGGREGATE_BUDGET_EXHAUSTED', `Task group used ${this.usage.tokens} tokens; aggregate limit is ${limits.maxAggregateTokens}`)
    }
    if (limits.maxAggregateCostUsd !== undefined && this.usage.costUsd >= limits.maxAggregateCostUsd) {
      fail('AGGREGATE_BUDGET_EXHAUSTED', `Task group cost $${this.usage.costUsd.toFixed(4)} reached aggregate limit $${limits.maxAggregateCostUsd}`)
    }

    let isReleased = false
    let usageReported = false
    let requestBytesReserved = false
    const reportUsage: AggregateBudgetLease['reportUsage'] = usage => {
      if (isReleased) throw new TaskRuntimeError('BUDGET_LEASE_RELEASED', 'Cannot report usage after releasing the aggregate budget lease')
      if (usageReported) throw new TaskRuntimeError('BUDGET_USAGE_REPORTED', 'Aggregate usage can be reported only once per model request')
      usageReported = true
      if (requestBytesReserved) this.pendingUsage--
      const validTokens = typeof usage.tokens === 'number' && Number.isSafeInteger(usage.tokens) && usage.tokens >= 0
      const validCost = typeof usage.costUsd === 'number' && Number.isFinite(usage.costUsd) && usage.costUsd >= 0
      if (validTokens) this.usage.tokens += usage.tokens!
      else this.usage.unmeasuredTokens = true
      if (validCost) this.usage.costUsd += usage.costUsd!
      else this.usage.unmeasuredCost = true
      if (limits.maxAggregateTokens !== undefined && !validTokens) this.usage.unavailable = true
      if (limits.maxAggregateCostUsd !== undefined && !validCost) this.usage.unavailable = true
      this.onUsageChanged()
      return {
        unavailable: this.usage.unavailable,
        exceeded: (limits.maxAggregateTokens !== undefined && this.usage.tokens > limits.maxAggregateTokens)
          || (limits.maxAggregateCostUsd !== undefined && this.usage.costUsd > limits.maxAggregateCostUsd),
        exhausted: (limits.maxAggregateTokens !== undefined && this.usage.tokens >= limits.maxAggregateTokens)
          || (limits.maxAggregateCostUsd !== undefined && this.usage.costUsd >= limits.maxAggregateCostUsd),
      }
    }
    const maxCompletionTokens = limits.maxAggregateTokens === undefined ? undefined : Math.floor(limits.maxAggregateTokens - this.usage.tokens)
    return {
      maxTokens: maxCompletionTokens,
      maxCompletionTokens,
      maxCostUsd: limits.maxAggregateCostUsd === undefined ? undefined : limits.maxAggregateCostUsd - this.usage.costUsd,
      reserveRequestBytes: bytes => {
        if (isReleased) throw new TaskRuntimeError('BUDGET_LEASE_RELEASED', 'Cannot reserve request bytes after releasing the aggregate budget lease')
        if (requestBytesReserved) throw new TaskRuntimeError('BUDGET_REQUEST_SIZE_REPORTED', 'Request bytes can be reserved only once per model request')
        if (!Number.isSafeInteger(bytes) || bytes <= 0) {
          throw new TaskRuntimeError('AGGREGATE_BUDGET_UNAVAILABLE', 'A valid serialized request size is required before model dispatch')
        }
        if (bytes > AGGREGATE_TURN_BYTES - this.usedBytes) {
          throw new TaskRuntimeError('AGGREGATE_REQUEST_BYTES_EXCEEDED', `Serialized provider requests exceed the ${AGGREGATE_TURN_BYTES / (1024 * 1024)} MiB per-turn UTF-8 limit`)
        }
        this.usedBytes += bytes
        requestBytesReserved = true
        if (!usageReported) {
          this.pendingUsage++
          this.onUsageChanged()
        }
        return AGGREGATE_TURN_BYTES - this.usedBytes
      },
      reportUsage,
      release: () => {
        if (isReleased) return
        try {
          if (requestBytesReserved && !usageReported) reportUsage({})
        } finally {
          isReleased = true
          release()
        }
      },
    }
  }
}
