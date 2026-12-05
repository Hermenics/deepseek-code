import { describe, expect, it } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { OrchestratorSession, TaskRegistry, TaskSnapshotStore, type AggregateBudgetUsage } from '../src/orchestration/index.js'
import { runSubAgentLoop } from '../src/tools/SubAgent/executor.js'
import { validateSettings } from '../src/settings/repository.js'
import { estimateCost } from '../src/agent/cost.js'
import { AGGREGATE_TURN_BYTES, formatAggregateBudgetWarning } from '../src/orchestration/aggregateBudget.js'

const provider = { provider: 'local' as const, localModel: 'fake' }

describe('aggregate worker budgets', () => {
  it('warns once the measured aggregate limit is reached and labels estimated cost', () => {
    expect(formatAggregateBudgetWarning({
      limits: { maxAggregateTokens: 10, maxAggregateCostUsd: 0.25 },
      blocked: false,
      tokens: 10,
      tokenUsageStatus: 'measured',
      costUsd: 0.25,
      costUsageStatus: 'measured',
    })).toContain('estimated aggregate cost limit was reached ($0.2500 / $0.2500)')

    expect(formatAggregateBudgetWarning({
      limits: { maxAggregateTokens: 10 },
      blocked: false,
      tokens: 9,
      tokenUsageStatus: 'measured',
      costUsd: 0,
      costUsageStatus: 'unavailable',
    })).toBeUndefined()
  })

  it('keeps unavailable cost distinct from an exceeded limit', () => {
    expect(formatAggregateBudgetWarning({
      limits: { maxAggregateCostUsd: 0.5 },
      blocked: false,
      tokens: 0,
      tokenUsageStatus: 'unavailable',
      costUsd: 0,
      costUsageStatus: 'unavailable',
    })).toBeUndefined()

    expect(formatAggregateBudgetWarning({
      limits: { maxAggregateCostUsd: 0.5 },
      blocked: true,
      tokens: 0,
      tokenUsageStatus: 'unavailable',
      costUsd: 0.2,
      costUsageStatus: 'partial',
    })).toContain('partial estimated cost subtotal is $0.2000')

    expect(formatAggregateBudgetWarning({
      limits: { maxAggregateCostUsd: 0.5 },
      blocked: true,
      tokens: 0,
      tokenUsageStatus: 'unavailable',
      costUsd: 0,
      costUsageStatus: 'unavailable',
    })).toContain('Cost usage is unavailable')

    expect(formatAggregateBudgetWarning({
      limits: { maxAggregateCostUsd: 0.5 },
      blocked: true,
      tokens: 0,
      tokenUsageStatus: 'unavailable',
      costUsd: 0.6,
      costUsageStatus: 'partial',
    })).toContain('At least $0.6000 of estimated cost was measured, which exceeds the $0.5000 limit')

    expect(formatAggregateBudgetWarning({
      limits: { maxAggregateTokens: 10 },
      blocked: true,
      tokens: 12,
      tokenUsageStatus: 'partial',
      costUsd: 0,
      costUsageStatus: 'unavailable',
    })).toContain('At least 12 tokens were measured, which exceeds the 10-token limit')
  })

  it('still explains a blocked call when measured usage does not identify the exhausted limit', () => {
    expect(formatAggregateBudgetWarning({
      limits: { maxAggregateCostUsd: 0.5 },
      blocked: true,
      tokens: 12,
      tokenUsageStatus: 'measured',
      costUsd: 0.2,
      costUsageStatus: 'measured',
    })).toContain('available usage does not identify which limit caused it')
  })

  it('serializes requests within a budget group and passes only the remaining allowance', async () => {
    const registry = new TaskRegistry({
      projectRoot: process.cwd(),
      limits: { maxAggregateTokens: 10, maxAggregateCostUsd: 1 },
    })
    const first = await registry.acquireAggregateBudget('turn')
    if (!first) throw new Error('Expected an aggregate budget lease')
    const secondPending = registry.acquireAggregateBudget('turn')
    const unrelated = await registry.acquireAggregateBudget('other')
    if (!unrelated) throw new Error('Expected an aggregate budget lease')
    expect(first.maxTokens).toBe(10)
    expect(first.maxCostUsd).toBe(1)
    expect(unrelated.maxTokens).toBe(10)
    unrelated.release()

    let secondAcquired = false
    void secondPending.then(() => { secondAcquired = true })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(secondAcquired).toBe(false)
    expect(first.reportUsage({ tokens: 6, costUsd: 0.25 })).toEqual({ exceeded: false, exhausted: false, unavailable: false })
    first.release()

    const second = await secondPending
    if (!second) throw new Error('Expected an aggregate budget lease')
    expect(second.maxTokens).toBe(4)
    expect(second.maxCostUsd).toBeCloseTo(0.75)
    expect(second.reportUsage({ tokens: 4, costUsd: 0.75 })).toEqual({ exceeded: false, exhausted: true, unavailable: false })
    second.release()
    await expect(registry.acquireAggregateBudget('turn')).rejects.toMatchObject({ code: 'AGGREGATE_BUDGET_EXHAUSTED' })
  })

  it('allows only one side question during an uncapped stream and charges the same byte pool', async () => {
    const registry = new TaskRegistry({ projectRoot: process.cwd() })
    const stream = (await registry.acquireAggregateBudget('turn', undefined, 'primary-stream'))!
    const side = (await registry.acquireAggregateBudget('turn', undefined, 'side-question'))!
    expect(stream.reserveRequestBytes(AGGREGATE_TURN_BYTES - 4)).toBe(4)
    expect(() => side.reserveRequestBytes(5)).toThrow('Serialized provider requests exceed')
    expect(side.reserveRequestBytes(3)).toBe(1)
    expect(registry.recordAggregateOutputBytes('turn', 1)).toBe(true)

    let ordinaryGranted = false
    let nextSideGranted = false
    const ordinary = registry.acquireAggregateBudget('turn').then(lease => {
      ordinaryGranted = true
      return lease!
    })
    const nextSide = registry.acquireAggregateBudget('turn', undefined, 'side-question').then(lease => {
      nextSideGranted = true
      return lease!
    })
    await Bun.sleep(0)
    expect(nextSideGranted).toBe(false)
    expect(ordinaryGranted).toBe(false)

    side.release()
    const next = await nextSide
    expect(() => next.reserveRequestBytes(1)).toThrow('Serialized provider requests exceed')
    stream.release()
    await Bun.sleep(0)
    expect(ordinaryGranted).toBe(false)
    next.release()
    ;(await ordinary).release()
  })

  for (const limits of [{ maxAggregateTokens: 10 }, { maxAggregateCostUsd: 1 }]) {
    it(`serializes side questions under ${Object.keys(limits)[0]} and blocks after unmeasured usage`, async () => {
      const registry = new TaskRegistry({ projectRoot: process.cwd(), limits })
      const stream = (await registry.acquireAggregateBudget('turn', undefined, 'primary-stream'))!
      let sideGranted = false
      const pending = registry.acquireAggregateBudget('turn', undefined, 'side-question').then(lease => {
        sideGranted = true
        return lease!
      })
      await Bun.sleep(0)
      expect(sideGranted).toBe(false)

      stream.reportUsage({ tokens: 6, costUsd: 0.25 })
      stream.release()
      const side = await pending
      expect(side.maxCompletionTokens).toBe(limits.maxAggregateTokens === undefined ? undefined : 4)
      expect(side.maxCostUsd).toBe(limits.maxAggregateCostUsd === undefined ? undefined : 0.75)
      expect(side.reportUsage({})).toEqual({ exceeded: false, exhausted: false, unavailable: true })
      side.release()
      await expect(registry.acquireAggregateBudget('turn')).rejects.toMatchObject({ code: 'AGGREGATE_BUDGET_UNAVAILABLE' })
    })
  }

  it('applies limits enabled during an overlap and refuses to use an incomplete subtotal', async () => {
    const registry = new TaskRegistry({ projectRoot: process.cwd() })
    const stream = (await registry.acquireAggregateBudget('turn', undefined, 'primary-stream'))!
    const side = (await registry.acquireAggregateBudget('turn', undefined, 'side-question'))!
    const verdict = registry.acquireAggregateBudget('turn').catch(error => error)
    registry.updateLimits({ maxAggregateTokens: 10 })

    stream.reportUsage({ tokens: 4 })
    stream.release()
    expect(side.reportUsage({}).unavailable).toBe(false)
    side.release()
    expect(await verdict).toMatchObject({ code: 'AGGREGATE_BUDGET_UNAVAILABLE' })
  })

  it('restores incomplete usage by dimension before applying newly enabled limits', async () => {
    const projectRoot = await mkdtemp(join(tmpdir(), 'deepseek-aggregate-snapshot-'))
    const snapshotFile = join(projectRoot, 'tasks.json')
    const options = { sessionId: 'persisted-budget', projectRoot, snapshotFile, logFile: null }
    const original = new OrchestratorSession(options)
    try {
      for (const [groupId, usage] of [
        ['tokens-only', { tokens: 6 }], ['cost-only', { costUsd: 0.25 }],
        ['unmeasured', {}], ['no-call', undefined], ['interrupted', undefined],
      ] satisfies Array<[string, AggregateBudgetUsage | undefined]>) {
        const task = original.spawn({ budgetGroupId: groupId }, async () => {
          const lease = (await original.registry.acquireAggregateBudget(groupId))!
          if (usage) {
            lease.reserveRequestBytes(1)
            expect(lease.reportUsage(usage).unavailable).toBe(false)
          }
          lease.release()
          return 'done'
        })
        expect((await task.awaitResult()).status).toBe('done')
      }
      const interrupted = (await original.registry.acquireAggregateBudget('interrupted'))!
      interrupted.reserveRequestBytes(1)
      await original.flush()
      expect((await TaskSnapshotStore.read(snapshotFile)).aggregateBudgets)
        .toContainEqual({ groupId: 'interrupted', tokens: 0, costUsd: 0, unmeasuredTokens: true, unmeasuredCost: true, unavailable: false })
      interrupted.release()
      await original.flush()

      const restored = await OrchestratorSession.restore(options)
      restored.registry.updateLimits({ maxAggregateTokens: 10 })
      const tokensOnly = (await restored.registry.acquireAggregateBudget('tokens-only'))!
      expect(tokensOnly.maxTokens).toBe(4)
      tokensOnly.release()
      for (const groupId of ['cost-only', 'unmeasured', 'interrupted']) {
        await expect(restored.registry.acquireAggregateBudget(groupId)).rejects.toMatchObject({ code: 'AGGREGATE_BUDGET_UNAVAILABLE' })
      }
      const noCall = (await restored.registry.acquireAggregateBudget('no-call'))!
      expect(noCall.maxTokens).toBe(10)
      noCall.release()
      await restored.flush()

      const resumed = new OrchestratorSession(options)
      expect(await resumed.restorePersisted()).toBe(true)
      resumed.registry.updateLimits({ maxAggregateCostUsd: 1 })
      const costOnly = (await resumed.registry.acquireAggregateBudget('cost-only'))!
      expect(costOnly.maxCostUsd).toBe(0.75)
      costOnly.release()
      for (const groupId of ['tokens-only', 'unmeasured', 'interrupted']) {
        await expect(resumed.registry.acquireAggregateBudget(groupId)).rejects.toMatchObject({ code: 'AGGREGATE_BUDGET_UNAVAILABLE' })
      }
      const idle = (await resumed.registry.acquireAggregateBudget('no-call'))!
      expect(idle.maxCostUsd).toBe(1)
      idle.release()
      await resumed.flush()
    } finally {
      await rm(projectRoot, { recursive: true, force: true })
    }
  })

  it('uses legacy worker metrics when a snapshot has no aggregate usage state', async () => {
    const projectRoot = await mkdtemp(join(tmpdir(), 'deepseek-aggregate-legacy-'))
    const snapshotFile = join(projectRoot, 'tasks.json')
    const sessionId = 'legacy-budget'
    const original = new OrchestratorSession({ sessionId, projectRoot, logFile: null, snapshotFile: null })
    try {
      const client = { chat: { completions: { create: async () => ({
        choices: [{ message: { content: 'done' } }], usage: { total_tokens: 6 },
      }) } } } as any
      const worker = original.spawn({ taskId: 'worker' }, context => runSubAgentLoop('system', 'task', 'worker', [], provider, 'fake', {
        client,
        context: original.toolContext({ taskId: context.taskId, signal: context.signal, budgetGroupId: context.budgetGroupId }),
      }))
      const noCall = original.spawn({ taskId: 'no-call' }, async () => 'done')
      await Promise.all([worker.awaitResult(), noCall.awaitResult()])
      const store = new TaskSnapshotStore(snapshotFile)
      store.save(sessionId, projectRoot, original.registry.listTasks(), [])
      await store.flush()

      const restored = await OrchestratorSession.restore({ projectRoot, snapshotFile, logFile: null })
      restored.registry.updateLimits({ maxAggregateTokens: 10 })
      const workerLease = (await restored.registry.acquireAggregateBudget('worker'))!
      expect(workerLease.maxTokens).toBe(4)
      workerLease.release()
      restored.registry.updateLimits({ maxAggregateCostUsd: 1 })
      await expect(restored.registry.acquireAggregateBudget('worker')).rejects.toMatchObject({ code: 'AGGREGATE_BUDGET_UNAVAILABLE' })
      const idle = (await restored.registry.acquireAggregateBudget('no-call'))!
      expect(idle.maxCostUsd).toBe(1)
      idle.release()
      await restored.flush()
    } finally {
      await rm(projectRoot, { recursive: true, force: true })
    }
  })

  it('removes an aborted waiter without stranding the group lock', async () => {
    const registry = new TaskRegistry({ projectRoot: process.cwd(), limits: { maxAggregateTokens: 10 } })
    const first = await registry.acquireAggregateBudget('turn')
    if (!first) throw new Error('Expected an aggregate budget lease')
    const controller = new AbortController()
    const cancelled = registry.acquireAggregateBudget('turn', controller.signal)
    controller.abort(new Error('cancelled while waiting'))
    await expect(cancelled).rejects.toThrow('cancelled while waiting')
    first.release()
    const next = await registry.acquireAggregateBudget('turn')
    if (!next) throw new Error('Expected an aggregate budget lease')
    expect(next.maxTokens).toBe(10)
    next.release()
  })

  it('makes child tasks inherit the parent group and refuses a child override', async () => {
    const registry = new TaskRegistry({ projectRoot: process.cwd(), limits: { concurrency: 2 } })
    const parent = registry.spawn({ taskId: 'parent', budgetGroupId: 'turn', allowDelegation: true }, ({ signal }) => new Promise<string>((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    }))
    while (parent.status().state !== 'running') await new Promise(resolve => setTimeout(resolve, 0))
    expect(() => registry.spawn({ taskId: 'wrong-group', parentTaskId: 'parent', budgetGroupId: 'other' }, async () => 'no')).toThrow('inherit its parent')
    const child = registry.spawn({ taskId: 'child', parentTaskId: 'parent' }, async context => context.budgetGroupId)
    expect(child.status().budgetGroupId).toBe('turn')
    expect((await child.awaitResult()).value).toBe('turn')
    parent.cancel()
    await parent.awaitResult()
  })

  it('reconstructs one legacy group for a nested snapshot regardless of record order', async () => {
    const source = new TaskRegistry({ sessionId: 'legacy-budget', projectRoot: process.cwd(), limits: { concurrency: 1, maxDepth: 4 } })
    const root = source.spawn({ taskId: 'root', allowDelegation: true, maxDepth: 4 }, ({ signal }) => new Promise<string>((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    }))
    while (root.status().state !== 'running') await new Promise(resolve => setTimeout(resolve, 0))
    source.spawn({ taskId: 'child', parentTaskId: 'root', allowDelegation: true }, async () => 'unused')
    source.spawn({ taskId: 'grandchild', parentTaskId: 'child' }, async () => 'unused')
    const legacy = ['grandchild', 'child', 'root'].map(taskId => {
      const record = source.getStatus(taskId)
      delete (record as any).budgetGroupId
      return record
    })
    const restored = new TaskRegistry({ sessionId: 'legacy-budget', projectRoot: process.cwd() })
    restored.restoreTasks(legacy)
    expect(restored.listTasks().map(record => record.budgetGroupId)).toEqual(['root', 'root', 'root'])
    root.cancel()
    await source.awaitIdle()
  })

  it('serializes sibling model requests and stops before an exhausted group can make another request', async () => {
    const session = new OrchestratorSession({
      projectRoot: process.cwd(),
      logFile: null,
      snapshotFile: null,
      limits: { concurrency: 2, maxAggregateTokens: 10 },
    })
    const bodies: Array<Record<string, any>> = []
    let activeRequests = 0
    let maxActiveRequests = 0
    const client = { chat: { completions: { create: async (body: Record<string, any>) => {
      bodies.push(body)
      activeRequests++
      maxActiveRequests = Math.max(maxActiveRequests, activeRequests)
      await new Promise(resolve => setTimeout(resolve, 5))
      activeRequests--
      const tokens = body.max_tokens === 10 ? 6 : 4
      return {
        choices: [{ message: { content: 'done' } }],
        usage: { total_tokens: tokens, prompt_tokens: tokens - 2, completion_tokens: 2 },
      }
    } } } } as any
    const spawn = (taskId: string) => session.spawn({ taskId, budgetGroupId: 'turn', maxRetries: 0 }, context => runSubAgentLoop(
      'system', 'task', taskId, [], provider, 'fake', {
        client,
        context: session.toolContext({ taskId, signal: context.signal, budgetGroupId: context.budgetGroupId }),
      },
    ))

    try {
      const siblings = [spawn('worker-a'), spawn('worker-b')]
      const results = await Promise.all(siblings.map(task => task.awaitResult()))
      expect(results.map(result => result.status)).toEqual(['done', 'done'])
      expect(bodies.map(body => body.max_tokens)).toEqual([10, 4])
      expect(maxActiveRequests).toBe(1)

      const extra = await spawn('worker-c').awaitResult()
      expect(extra.status).toBe('failed')
      expect(extra.error?.code).toBe('AGGREGATE_BUDGET_EXHAUSTED')
      expect(bodies).toHaveLength(2)
    } finally {
      await session.shutdown()
    }
  })

  it('rejects invalid aggregate settings at the settings boundary', () => {
    const issues = validateSettings({ agents: { maxAggregateTokens: 0, maxAggregateCostUsd: -1 } })
    expect(issues.map(issue => issue.path)).toContain('agents.maxAggregateTokens')
    expect(issues.map(issue => issue.path)).toContain('agents.maxAggregateCostUsd')
    expect(validateSettings({ agents: { maxAggregateTokens: 100, maxAggregateCostUsd: 1 } })).toEqual([])
  })

  it('caps output by remaining estimated cost and blocks another call below one output token', async () => {
    const deepseek = { provider: 'deepseek' as const, baseURL: 'https://api.deepseek.com' }
    const costPerToken = estimateCost('deepseek-flash', { promptTokens: 0, completionTokens: 1, cachedTokens: 0 })
    const session = new OrchestratorSession({
      projectRoot: process.cwd(), logFile: null, snapshotFile: null,
      limits: { concurrency: 2, maxAggregateCostUsd: costPerToken * 2.8 },
    })
    const bodies: Array<Record<string, any>> = []
    const client = { chat: { completions: { create: async (body: Record<string, any>) => {
      bodies.push(body)
      return { choices: [{ message: { content: 'done' } }], usage: { total_tokens: 1, prompt_tokens: 0, completion_tokens: 1 } }
    } } } } as any
    const spawn = (taskId: string) => session.spawn({ taskId, budgetGroupId: 'cost-turn', maxRetries: 0 }, context => runSubAgentLoop(
      'system', 'task', taskId, [], deepseek, 'deepseek-flash', {
        client,
        context: session.toolContext({ taskId, signal: context.signal, budgetGroupId: context.budgetGroupId }),
      },
    ))
    try {
      expect((await spawn('cost-a').awaitResult()).status).toBe('done')
      expect((await spawn('cost-b').awaitResult()).status).toBe('done')
      const exhausted = await spawn('cost-c').awaitResult()
      expect(exhausted.error?.code).toBe('AGGREGATE_BUDGET_EXHAUSTED')
      expect(bodies.map(body => body.max_tokens)).toEqual([2, 1])
    } finally {
      await session.shutdown()
    }
  })

  it('stops future model requests when the provider omits usage needed by the configured budget', async () => {
    const session = new OrchestratorSession({ projectRoot: process.cwd(), logFile: null, snapshotFile: null, limits: { maxAggregateTokens: 10 } })
    let requests = 0
    const client = { chat: { completions: { create: async () => {
      requests++
      return { choices: [{ message: { content: 'unmeasured response' } }] }
    } } } } as any
    const spawn = (taskId: string) => session.spawn({ taskId, budgetGroupId: 'turn', maxRetries: 0 }, context => runSubAgentLoop(
      'system', 'task', taskId, [], provider, 'fake', {
        client,
        context: session.toolContext({ taskId, signal: context.signal, budgetGroupId: context.budgetGroupId }),
      },
    ))
    try {
      const first = await spawn('unmeasured-a').awaitResult()
      const second = await spawn('unmeasured-b').awaitResult()
      expect(first.error?.code).toBe('AGGREGATE_BUDGET_UNAVAILABLE')
      expect(second.error?.code).toBe('AGGREGATE_BUDGET_UNAVAILABLE')
      expect(requests).toBe(1)
    } finally {
      await session.shutdown()
    }
  })
})
