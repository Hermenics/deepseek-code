/** One in-flight tool call as the transcript shows it. */
export interface TrackedToolCall {
  /** Stable key for this call: the host call id, or a stream placeholder. */
  key: string
  name: string
  args: string
}

/**
 * Keeps one entry per in-flight tool call so a result settles only its own call. Two parallel
 * calls with the same tool name no longer mark each other complete when the faster one finishes.
 */
export class ToolCallTracker {
  private readonly active = new Map<string, TrackedToolCall>()
  private shown: string | undefined
  private anonymous = 0

  /** Registers a started call and makes it the shown card; a streamed preview stays untracked. */
  start(name: string, args: string, callId?: string): TrackedToolCall {
    const key = callId ?? `stream:${++this.anonymous}`
    const entry: TrackedToolCall = { key, name, args }
    if (callId !== undefined) this.active.set(key, entry)
    this.shown = key
    return entry
  }

  /**
   * Settles the call this result belongs to. Returns its entry only when it owns the shown card,
   * so a call that finishes out of order cannot clear the card of one still running.
   */
  finish(name: string, callId?: string): TrackedToolCall | undefined {
    const key = callId ?? this.matchShown(name)
    if (key === undefined) return undefined
    const entry = this.active.get(key)
    this.active.delete(key)
    if (this.shown !== key) return undefined
    this.shown = undefined
    return entry ?? { key, name, args: '' }
  }

  /** The most recently started call still running, promoted after the shown card clears. */
  next(): TrackedToolCall | undefined {
    const entry = [...this.active.values()].at(-1)
    if (entry) this.shown = entry.key
    return entry
  }

  clear(): void {
    this.active.clear()
    this.shown = undefined
  }

  get inFlight(): number {
    return this.active.size
  }

  private matchShown(name: string): string | undefined {
    if (this.shown?.startsWith('stream:')) return this.shown
    // Hosts without a call id: settle the newest running call with that name.
    return [...this.active.values()].filter(entry => entry.name === name).at(-1)?.key
  }
}
