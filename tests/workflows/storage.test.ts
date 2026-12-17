import { afterEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { WorkflowApprovalStore, WorkflowStore, hashWorkflowValue } from '../../src/workflows/storage.js'
import type { WorkflowRun } from '../../src/workflows/types.js'

const roots: string[] = []
afterEach(async () => Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))))

function run(projectRoot: string): WorkflowRun {
  return {
    runId: 'run-1', sessionId: 'session-1', projectRoot,
    meta: { name: 'stored' }, status: 'queued', scriptHash: 'script', argsHash: 'args', optionsHash: 'options', options: {},
    createdAt: new Date().toISOString(), usage: { agents: 0, tokens: 0, costUsd: 0 }, failures: [], worktrees: [],
  }
}

describe('workflow storage', () => {
  test('prefers a useful completed prefix over a budget-exhausted journal', async () => {
    const root = await mkdtemp(join(tmpdir(), 'deepseek-workflow-store-'))
    roots.push(root)
    const store = new WorkflowStore({ projectRoot: root, sessionId: 'session-1', baseDirectory: join(root, 'state') })
    for (const exhausted of [false, true]) {
      const record: WorkflowRun = {
        ...run(root), runId: exhausted ? 'exhausted' : 'useful', status: 'completed', replayContextHash: 'context',
        createdAt: exhausted ? '2026-10-25T01:00:00Z' : '2026-10-25T00:00:00Z',
      }
      await store.createRun(record, 'return 1', {})
      await store.writeJournal(record.runId, {
        schemaVersion: 1, scriptHash: 'script', argsHash: 'args', optionsHash: 'options', replayContextHash: 'context',
        entries: [
          { index: 0, method: 'agent', args: ['first'], fingerprint: record.runId, status: 'completed', result: exhausted ? null : 'ok', budgetExhausted: exhausted, timestamp: record.createdAt },
          ...exhausted ? [] : [{ index: 1, method: 'agent' as const, args: ['second'], fingerprint: 'next', status: 'running' as const, timestamp: record.createdAt }],
        ],
      })
    }
    const journal = await store.findReplay('script', 'args', 'options', 'context')
    expect(journal?.entries[0]?.fingerprint).toBe('useful')
  })

  test('writes and restores a run atomically with private permissions', async () => {
    const root = await mkdtemp(join(tmpdir(), 'deepseek-workflow-store-'))
    roots.push(root)
    const project = join(root, 'project')
    const store = new WorkflowStore({ projectRoot: project, sessionId: 'session-1', baseDirectory: join(root, 'state') })
    const record = run(project)
    await store.createRun(record, 'return 1', { answer: 42 })
    record.status = 'completed'
    record.result = 1
    await store.writeRun(record)

    expect((await store.readRun('run-1'))?.result).toBe(1)
    expect(await store.readArgs('run-1')).toEqual({ answer: 42 })
    if (process.platform !== 'win32') {
      expect((await stat(store.runDirectory('run-1'))).mode & 0o077).toBe(0)
      expect((await stat(join(store.runDirectory('run-1'), 'run.json'))).mode & 0o077).toBe(0)
    }
  })

  test('lists runs from every project session', async () => {
    const root = await mkdtemp(join(tmpdir(), 'deepseek-workflow-store-'))
    roots.push(root)
    const store = new WorkflowStore({ projectRoot: join(root, 'project'), sessionId: 'current' })
    Object.defineProperties(store, {
      projectDirectory: { value: root },
      root: { value: join(root, 'current', 'workflows') },
    })
    const older = { ...run(store.options.projectRoot), runId: 'older', sessionId: 'older', createdAt: '2025-01-01T00:00:00.000Z' }
    const current = { ...run(store.options.projectRoot), runId: 'current', sessionId: 'current', createdAt: '2026-01-01T00:00:00.000Z' }
    await Promise.all([
      mkdir(join(root, 'older', 'workflows', older.runId), { recursive: true }),
      mkdir(join(root, 'current', 'workflows', current.runId), { recursive: true }),
    ])
    await Promise.all([
      writeFile(join(root, 'older', 'workflows', older.runId, 'run.json'), JSON.stringify(older)),
      writeFile(join(root, 'current', 'workflows', current.runId, 'run.json'), JSON.stringify(current)),
    ])

    expect((await store.listRuns()).map(record => record.runId)).toEqual(['current', 'older'])
  })

  test('stores approvals by project and content hash', async () => {
    const root = await mkdtemp(join(tmpdir(), 'deepseek-workflow-approval-'))
    roots.push(root)
    const file = join(root, 'approvals.json')
    const approvals = new WorkflowApprovalStore('/project/a', file)
    const hash = hashWorkflowValue('script')
    expect(await approvals.isApproved(hash)).toBe(false)
    await approvals.approve(hash)
    expect(await approvals.isApproved(hash)).toBe(true)
    expect(JSON.parse(await readFile(file, 'utf8'))).toBeTruthy()
    if (process.platform !== 'win32') expect((await stat(file)).mode & 0o777).toBe(0o600)
  })

  test('preserves concurrent approvals in the shared file', async () => {
    const root = await mkdtemp(join(tmpdir(), 'deepseek-workflow-approval-'))
    roots.push(root)
    const file = join(root, 'approvals.json')
    const first = new WorkflowApprovalStore('/project/a', file)
    const second = new WorkflowApprovalStore('/project/b', file)
    await Promise.all([first.approve('hash-a'), second.approve('hash-b')])
    expect(await first.isApproved('hash-a')).toBe(true)
    expect(await second.isApproved('hash-b')).toBe(true)
  })
})

test('separates typed arguments and skips malformed neighboring runs', async () => {
  expect(hashWorkflowValue('{"a":1}')).not.toBe(hashWorkflowValue({ a: 1 }))
  const root = await mkdtemp(join(tmpdir(), 'deepseek-run-'))
  roots.push(root)
  const store = new WorkflowStore({ projectRoot: root, sessionId: 'session-1', baseDirectory: join(root, 'state') })
  await store.createRun(run(root), 'return 1', {})
  await mkdir(store.runDirectory('broken'), { recursive: true })
  await writeFile(join(store.runDirectory('broken'), 'run.json'), '{}')
  expect((await store.listActiveRuns()).map(r => r.runId)).toEqual(['run-1'])
})
