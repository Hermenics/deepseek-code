import { afterEach, beforeEach, expect, it } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newSessionId, saveSessionCheckpoint, type SessionData } from '../src/agent/session.js'
import { prepareSessionSwitch } from '../src/entrypoints/sessionTarget.js'

let project: string
let session: SessionData
beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'dsc-target-'))
  const now = new Date().toISOString()
  session = {
    id: newSessionId(), cwd: project, createdAt: now, updatedAt: now, title: 'Loaded',
    activeAgent: null, language: null, provider: 'local', model: 'test',
    uiMessages: [], agentMessages: [], filesModified: [],
  }
})
afterEach(async () => { await rm(project, { force: true, recursive: true }) })

it('refreshes the project settings and latest saved transcript before opening a different chat', async () => {
  await mkdir(join(project, '.deepseek'))
  await writeFile(join(project, '.deepseek', 'settings.json'), JSON.stringify({
    interaction: { defaultMode: 'review' }, interface: { language: 'French' },
  }))
  await saveSessionCheckpoint(session)
  const result = await prepareSessionSwitch({ ...session, title: 'Stale' }, process.cwd())
  expect(result.cwd).toBe(project)
  expect(result.session?.title).toBe('Loaded')
  expect(result.snapshot.effective.interaction?.defaultMode).toBe('review')
  expect(result.snapshot.effective.interface?.language).toBe('French')
  const fresh = await prepareSessionSwitch(null, project)
  expect(fresh.session).toBeNull()
  expect(fresh.cwd).toBe(project)
  expect(fresh.snapshot.effective.interaction?.defaultMode).toBe('review')
})

it('never moves a deleted chat or an inaccessible project to the launch folder', async () => {
  await expect(prepareSessionSwitch(session, process.cwd())).rejects.toThrow(/no longer available/)
  await saveSessionCheckpoint(session)
  await rm(project, { recursive: true, force: true })
  await expect(prepareSessionSwitch(session, process.cwd())).rejects.toThrow(/folder unavailable/i)
  await writeFile(project, '')
  await expect(prepareSessionSwitch(session, process.cwd())).rejects.toThrow(/folder unavailable/i)
})

it('finds a legacy worktree transcript by ID from its owner project only', async () => {
  const { loadProjectSession } = await import('../src/entrypoints/sessionTarget.js')
  const child = join(project, '.deepseek', 'worktrees', 'swift-fox')
  await mkdir(join(child, '.git'), { recursive: true })
  const record = { name: 'swift-fox', path: child, originalCwd: project, sessionId: session.id, isGitWorktree: true }
  const stateFile = join(project, '.deepseek', 'worktree-state.json')
  await writeFile(stateFile, JSON.stringify({ active: record, history: [] }))
  await saveSessionCheckpoint({ ...session, cwd: child })
  expect((await loadProjectSession(session.id, project))?.id).toBe(session.id)
  await writeFile(stateFile, JSON.stringify({ active: { ...record, sessionId: 'other' }, history: [] }))
  expect(await loadProjectSession(session.id, project)).toBeNull()
})
