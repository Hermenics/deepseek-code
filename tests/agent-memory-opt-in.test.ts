import { afterEach, expect, it, mock } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Agent } from '../src/agent/agent.js'

const roots: string[] = []
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))) })

it('does not write inferred user preferences from syncTurn', async () => {
  const root = await mkdtemp(join(tmpdir(), 'deepseek-memory-opt-in-'))
  roots.push(root)
  const agent = new Agent({ provider: 'local', localModel: 'fixture' }, {
    projectRoot: root,
    memoryDirectory: join(root, 'memory'),
    logFile: null,
    snapshotFile: null,
  })

  try {
    await agent.readyPromise
    const internal = agent as any
    internal.messages = [
      { role: 'assistant', content: 'I prefer concise replies.' },
      { role: 'assistant', content: 'Understood.' },
    ]
    const budgetGroup = 'fixture'
    internal.turnBudgetGroupId = budgetGroup
    internal.aggregateTurnUsageByGroup.set(budgetGroup, {
      tokens: 10, tokenUsageObserved: true, tokenUsageAvailable: true,
      costUsd: 0, costUsageObserved: true, costUsageAvailable: true, blocked: false,
    })
    const response = Promise.withResolvers<object>()
    internal.createProviderCompletion = () => response.promise
    const add = mock(agent.orchestrator.memory.add.bind(agent.orchestrator.memory))
    agent.orchestrator.memory.add = add

    internal.syncTurn()
    expect(agent.getAggregateBudgetUsageSnapshot(budgetGroup)).toMatchObject({ tokenUsageStatus: 'partial', costUsageStatus: 'partial' })
    const cancelled = new AbortController()
    const interruptedSettlement = agent.settleMemoryUsage([budgetGroup], cancelled.signal)
    cancelled.abort()
    await interruptedSettlement
    expect(agent.getAggregateBudgetUsageSnapshot(budgetGroup).tokenUsageStatus).toBe('partial')
    const settlement = agent.settleMemoryUsage([budgetGroup], new AbortController().signal)
    response.resolve({ choices: [{ message: { content: JSON.stringify({ kind: 'user_preference', fact: 'Prefers concise replies' }) } }], usage: {} })
    await settlement
    expect(agent.getAggregateBudgetUsageSnapshot(budgetGroup)).toMatchObject({ tokenUsageStatus: 'measured', costUsageStatus: 'measured' })

    expect(add).not.toHaveBeenCalledWith('user', expect.any(String), expect.anything())
    expect(await agent.orchestrator.memory.load('user')).toEqual([])
  } finally {
    await agent.shutdown()
  }
})
