import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execa } from 'execa'
import {
  createWorktree, enterWorktree, exitWorktree, generateWorktreeName, getActiveWorktree,
  isGitRepository, isInsideWorktree, listWorktrees, validatePathUnderWorktrees, type WorktreeState,
} from '../src/agent/worktree.js'

let root = ''

async function initializeGit(): Promise<void> {
  await execa('git', ['init', '-q'], { cwd: root })
  await execa('git', ['config', 'core.autocrlf', 'false'], { cwd: root })
  await execa('git', ['config', 'user.email', 'test@example.com'], { cwd: root })
  await execa('git', ['config', 'user.name', 'Test'], { cwd: root })
  await writeFile(join(root, 'tracked.txt'), 'base\n')
  await execa('git', ['add', '--', 'tracked.txt'], { cwd: root })
  await execa('git', ['commit', '-qm', 'base'], { cwd: root })
}

beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'deepseek-wt-test-')) })
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

describe('worktree path primitives', () => {
  it('detects Git repositories without depending on the process cwd', async () => {
    expect(isGitRepository(root)).toBe(false)
    await mkdir(join(root, '.git'))
    expect(isGitRepository(root)).toBe(true)
  })

  it('generates adjective-noun names without relying on a global cwd', () => {
    expect(generateWorktreeName()).toMatch(/^[a-z]+-[a-z]+$/)
    expect(new Set(Array.from({ length: 20 }, generateWorktreeName)).size).toBeGreaterThan(1)
  })

  it('accepts only explicit paths below the registered worktree root', () => {
    expect(validatePathUnderWorktrees(join(root, '.deepseek', 'worktrees', 'swift-fox'), root)).toBe(true)
    expect(validatePathUnderWorktrees(join(root, 'outside'), root)).toBe(false)
    expect(validatePathUnderWorktrees(join(root, '.deepseek', 'worktrees', '..', '..', 'escape'), root)).toBe(false)
    expect(validatePathUnderWorktrees('/tmp/evil', root)).toBe(false)
    expect(isInsideWorktree(root, join(root, '.deepseek', 'worktrees-shadow', 'chat'))).toBe(false)
    expect(isInsideWorktree(root, join(root, '.deepseek', 'worktrees', 'chat'))).toBe(true)
    expect(isInsideWorktree(root, join(root, '.deepseek', 'worktrees'))).toBe(false)
  })
})

describe('safe interactive worktrees', () => {
  it('refuses the old filesystem-copy fallback outside a Git repository', async () => {
    await expect(createWorktree(root)).rejects.toThrow('unsafe copied-workspace fallback')
    expect(await listWorktrees(root)).toEqual([])
  })

  it('creates, records, lists and re-enters a real Git worktree', async () => {
    await initializeGit()
    const created = await createWorktree(root, 'session')
    expect(created.isGitWorktree).toBe(true)
    expect(existsSync(join(created.path, '.git'))).toBe(true)
    expect((await getActiveWorktree(root))?.name).toBe(created.name)
    expect((await listWorktrees(root)).some(item => item.name === created.name)).toBe(true)

    await exitWorktree(root, true)
    const entered = await enterWorktree(root, created.name, 'session')
    expect(entered.path).toBe(created.path)
    expect((await getActiveWorktree(root))?.name).toBe(created.name)
  })

  it('keeps another chat from removing the active worktree', async () => {
    await initializeGit()
    const first = await createWorktree(root, 'first-chat')
    await expect(exitWorktree(root, false, 'second-chat')).rejects.toThrow(/another session/)
    expect((await getActiveWorktree(root))?.path).toBe(first.path)
    expect(existsSync(first.path)).toBe(true)
  })

  it('removes only a clean Git worktree and records the history', async () => {
    await initializeGit()
    const created = await createWorktree(root)
    const result = await exitWorktree(root, false)
    expect(result).toContain('removed')
    expect(existsSync(created.path)).toBe(false)
    expect(await getActiveWorktree(root)).toBeNull()
    const state = JSON.parse(await readFile(join(root, '.deepseek', 'worktree-state.json'), 'utf8')) as WorktreeState
    expect(state.history.at(-1)?.name).toBe(created.name)
  })

  it('preserves dirty work and keeps it active for recovery', async () => {
    await initializeGit()
    const created = await createWorktree(root)
    await writeFile(join(created.path, 'uncommitted.txt'), 'do not lose\n')
    await expect(exitWorktree(root, false)).rejects.toThrow('uncommitted changes')
    expect(existsSync(join(created.path, 'uncommitted.txt'))).toBe(true)
    expect((await getActiveWorktree(root))?.name).toBe(created.name)
  })

  it('rejects missing names and reports an empty active state', async () => {
    await mkdir(join(root, '.deepseek'), { recursive: true })
    await expect(enterWorktree(root, 'missing')).rejects.toThrow('not found')
    expect(await exitWorktree(root, false)).toContain('No active worktree')
  })
})

it.skipIf(process.platform === 'win32')('creates interactive worktrees without running repository checkout hooks', async () => {
  await initializeGit()
  const marker = join(root, '.git', 'checkout-hook-started')
  await writeFile(join(root, '.git', 'hooks', 'post-checkout'), `#!${process.execPath}\nawait Bun.write(${JSON.stringify(marker)}, 'executed')\n`, { mode: 0o700 })
  const created = await createWorktree(root)
  expect(created.isGitWorktree).toBe(true)
  expect(existsSync(marker)).toBe(false)
  await exitWorktree(root, false)
  expect(existsSync(created.path)).toBe(false)
})

it('preserves ignored files during worktree removal, even with hidden untracked files', async () => {
  await initializeGit()
  await execa('git', ['config', 'status.showUntrackedFiles', 'no'], { cwd: root })
  await writeFile(join(root, '.git', 'info', 'exclude'), 'local-notes.txt\n')
  const created = await createWorktree(root, 'chat')
  const notes = join(created.path, 'local-notes.txt')
  await writeFile(notes, 'personal notes\n')
  await expect(exitWorktree(root, false, 'chat')).rejects.toThrow('/worktree exit keep')
  expect(await readFile(notes, 'utf8')).toBe('personal notes\n')
  expect((await getActiveWorktree(root))?.name).toBe(created.name)
  await exitWorktree(root, true, 'chat')
  expect(await readFile(notes, 'utf8')).toBe('personal notes\n')
})

it.skipIf(process.platform === 'win32')('refuses linked storage before creating a worktree or writing the state file', async () => {
  await initializeGit()
  const dir = join(root, '.deepseek')
  const other = join(root, 'unrelated')
  await mkdir(dir)
  await mkdir(other)
  await symlink(other, join(dir, 'worktrees'))
  expect(isInsideWorktree(root, join(dir, 'worktrees', 'test'))).toBe(false)
  await expect(createWorktree(root, 'chat')).rejects.toThrow(/symbolic link/)
  await rm(join(dir, 'worktrees'))
  const notes = join(other, 'notes')
  await writeFile(notes, 'existing text')
  await symlink(notes, join(dir, 'worktree-state.json'))
  await expect(createWorktree(root, 'chat')).rejects.toThrow(/symbolic link/)
  expect(await readFile(notes, 'utf8')).toBe('existing text')
  expect(await listWorktrees(root)).toEqual([])
})

it('refuses to silently replace corrupt worktree state', async () => {
  await initializeGit()
  await mkdir(join(root, '.deepseek'))
  const file = join(root, '.deepseek', 'worktree-state.json')
  for (const text of ['{', '{"active":true}', '{"history":[],"active":{"name":"broken"}}']) {
    await writeFile(file, text)
    await expect(createWorktree(root, 'chat')).rejects.toThrow(/worktree-state\.json/)
    expect(await readFile(file, 'utf8')).toBe(text)
    expect(await listWorktrees(root)).toEqual([])
  }
})

it('does not let a second chat claim and delete another active checkout by entering it', async () => {
  await initializeGit()
  const created = await createWorktree(root, 'owner')
  await expect(enterWorktree(root, created.name, 'another')).rejects.toThrow(/another session/)
  await expect(exitWorktree(root, false, 'another')).rejects.toThrow(/another session/)
  expect((await getActiveWorktree(root))?.sessionId).toBe('owner')
  expect(existsSync(created.path)).toBe(true)
})

it('keeps separate active worktrees for two chats, even if both start together', async () => {
  await initializeGit()
  const [a, b] = await Promise.all([createWorktree(root, 'one'), createWorktree(root, 'two')])
  expect((await getActiveWorktree(root, 'one'))?.path).toBe(a.path)
  expect((await getActiveWorktree(root, 'two'))?.path).toBe(b.path)
  expect(await getActiveWorktree(root, 'three')).toBeNull()
  await expect(enterWorktree(root, a.name, 'two')).rejects.toThrow(/another session/)
  await exitWorktree(root, true, 'one')
  expect((await getActiveWorktree(root, 'two'))?.path).toBe(b.path)
  expect(await getActiveWorktree(root, 'one')).toBeNull()
  await exitWorktree(root, false, 'two')
  expect(await getActiveWorktree(root)).toBeNull()
  expect(existsSync(a.path)).toBe(true)
  expect(existsSync(b.path)).toBe(false)
})
