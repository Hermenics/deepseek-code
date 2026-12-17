import { basename, dirname, join, relative, resolve } from 'path'
import { mkdir, readFile, writeFile, readdir, realpath, rename, rm, stat } from 'fs/promises'
import { existsSync } from 'fs'
import { isManagedWorktreePath, runWorktreeGit, worktreeStatus } from '../utils/worktreeGit.js'
import { randomBytes, randomUUID } from 'crypto'
import { loadMergedSettings } from '../settings/loader.js'
import { runClaudeHookEvent } from '../hooks/lifecycle.js'
import { acquireFileLease } from '../orchestration/fileLease.js'
import { assertProjectConfigPath } from '../settings/projectPath.js'

const ADJECTIVES = [
  'swift', 'bold', 'calm', 'dark', 'keen', 'warm', 'wild', 'sure', 'vast', 'pure',
  'crisp', 'fresh', 'brave', 'sharp', 'clear', 'quick', 'neat', 'soft', 'bright', 'light',
  'deep', 'thin', 'free', 'cool', 'fair', 'gold', 'iron', 'jade', 'lean', 'raw',
]
const NOUNS = [
  'fox', 'owl', 'elk', 'wolf', 'bear', 'hawk', 'lynx', 'crow', 'deer', 'hare',
  'eagle', 'otter', 'raven', 'tiger', 'crane', 'bison', 'puma', 'dove', 'seal', 'wren',
  'finch', 'viper', 'moth', 'bass', 'carp', 'lark', 'swan', 'toad', 'mole', 'wasp',
]

const WORKTREES_DIR = '.deepseek/worktrees'
const STATE_FILE = '.deepseek/worktree-state.json'

export interface WorktreeInfo {
  name: string
  path: string
  originalCwd: string
  createdAt: string
  isGitWorktree: boolean
  branch?: string
  sessionId?: string
}

export interface WorktreeState {
  active: WorktreeInfo | null
  history: WorktreeInfo[]
  /** The most recently selected checkout stays in active for compatibility. */
  otherActive?: WorktreeInfo[]
}

/** Returns a random `adjective-noun` name for a new worktree. Not guaranteed unique; callers retry on collision. */
export function generateWorktreeName(): string {
  // Derive both indices from a crypto UUID so names are unique per call and no
  // Math.random is used (CodeQL js/insecure-randomness).
  const seed = randomUUID().replace(/-/g, '')
  const adj = ADJECTIVES[parseInt(seed.slice(0, 2), 16) % ADJECTIVES.length]!
  const noun = NOUNS[parseInt(seed.slice(2, 4), 16) % NOUNS.length]!
  return `${adj}-${noun}`
}

/** Cheap check for a `.git` entry (directory or worktree file) directly in `dir`. */
export function isGitRepository(dir: string): boolean {
  return existsSync(join(dir, '.git'))
}

/** A corrupt state file cannot safely be treated as an empty project. */
async function loadState(projectRoot: string): Promise<WorktreeState> {
  const stateFile = join(projectRoot, STATE_FILE)
  await assertProjectConfigPath(projectRoot, stateFile)
  let raw: string
  try {
    raw = await readFile(stateFile, 'utf-8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { active: null, history: [] }
    throw error
  }
  const valid = (info: WorktreeInfo) =>
    info && typeof info.name === 'string' && !!info.name && !/[\\/\0]/.test(info.name) &&
    typeof info.path === 'string' && typeof info.isGitWorktree === 'boolean' &&
    (info.sessionId === undefined || typeof info.sessionId === 'string') &&
    relative(join(projectRoot, WORKTREES_DIR), info.path) === info.name &&
    isManagedWorktreePath(info.path, projectRoot)
  try {
    const state = JSON.parse(raw) as WorktreeState
    if (Array.isArray(state.history) && (state.active === null || valid(state.active)) &&
      (state.otherActive === undefined || (Array.isArray(state.otherActive) && state.otherActive.every(valid)))) return state
  } catch { /* Use a repairable error without copying file contents into the terminal. */ }
  throw new Error('Cannot load .deepseek/worktree-state.json. Check its contents and worktree paths before retrying.')
}

function activeWorktrees(state: WorktreeState): WorktreeInfo[] {
  return state.active ? [state.active, ...(state.otherActive ?? [])] : []
}

function activate(state: WorktreeState, next: WorktreeInfo): WorktreeInfo {
  const previous = activeWorktrees(state)
  if (previous.some(info => info.name === next.name && info.sessionId && info.sessionId !== next.sessionId)) {
    throw new Error('This worktree belongs to another session. Use /worktree exit keep in that chat first.')
  }
  state.history.push(...previous.filter(info => info.sessionId === next.sessionId && info.name !== next.name))
  state.otherActive = previous.filter(info => info.sessionId !== next.sessionId && info.name !== next.name)
  state.active = next
  return next
}

/** Serialize across concurrent CLI windows. Publish only a successful change, without following linked state files. */
async function updateWorktrees<T>(projectRoot: string, update: (state: WorktreeState) => Promise<T>): Promise<T> {
  const root = await realpath(projectRoot)
  const lease = await acquireFileLease(`worktrees:${root}`, {}, AbortSignal.timeout(45_000))
  const file = join(projectRoot, STATE_FILE)
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    const state = await loadState(projectRoot)
    const before = JSON.stringify(state)
    const result = await update(state)
    if (JSON.stringify(state) === before) return result
    await assertProjectConfigPath(projectRoot, file)
    await mkdir(join(projectRoot, '.deepseek'), { recursive: true })
    await writeFile(temporary, JSON.stringify(state, null, 2), { mode: 0o600, flag: 'wx' })
    await rename(temporary, file)
    return result
  } finally {
    await rm(temporary, { force: true }).catch(() => {})
    await lease.release()
  }
}

export const validatePathUnderWorktrees = isManagedWorktreePath

/**
 * Creates a git worktree on a new branch under `.deepseek/worktrees/<name>` and marks it active, pushing any previous
 * active worktree to history. Refuses outside git repos, and a `WorktreeCreate` hook can block it.
 */
export async function createWorktree(projectRoot: string, sessionId?: string): Promise<WorktreeInfo> {
  return updateWorktrees(projectRoot, async state => {
    if (!isGitRepository(projectRoot)) throw new Error('Git worktrees are unavailable. Refusing an unsafe copied-workspace fallback.')
    await assertProjectConfigPath(projectRoot, join(projectRoot, WORKTREES_DIR))
    const settings = await loadMergedSettings(projectRoot)

    // Generate unique name with retry
    let name = ''
    let worktreePath = ''
    for (let attempt = 0; attempt < 10; attempt++) {
      name = generateWorktreeName()
      worktreePath = join(projectRoot, WORKTREES_DIR, name)
      if (!existsSync(worktreePath)) break
      if (attempt === 9) throw new Error('Failed to generate unique worktree name after 10 attempts.')
    }

    const worktreesDir = join(projectRoot, WORKTREES_DIR)
    const pattern = settings.git?.branchPattern ?? 'deepseek/{slug}-{shortId}'
    const branch = pattern
      .replaceAll('{slug}', name)
      .replaceAll('{shortId}', randomBytes(3).toString('hex'))
      .replace(/[^a-zA-Z0-9/_-]/g, '-')
    const hook = await runClaudeHookEvent(settings.hooks, 'WorktreeCreate', sessionId ?? 'worktree', {
      cwd: projectRoot, name, path: worktreePath,
    })
    if (hook.decision === 'block') throw new Error(hook.reason ?? 'Worktree creation blocked by hook')
    try {
      await assertProjectConfigPath(projectRoot, worktreePath)
      if (!existsSync(worktreesDir)) await mkdir(worktreesDir, { recursive: true })
      await runWorktreeGit(['worktree', 'add', '-b', branch, worktreePath], projectRoot)
    } catch (e) {
      throw new Error(`git worktree add failed: ${(e as Error).message}`)
    }

    return activate(state, {
      name,
      path: worktreePath,
      originalCwd: projectRoot,
      createdAt: new Date().toISOString(),
      isGitWorktree: true,
      branch,
      sessionId,
    })
  })
}

/** Makes an existing worktree under `.deepseek/worktrees` the active one; rejects names that resolve outside that directory. */
export async function enterWorktree(projectRoot: string, name: string, sessionId?: string): Promise<WorktreeInfo> {
  return updateWorktrees(projectRoot, async state => {
    const worktreePath = join(projectRoot, WORKTREES_DIR, name)

    if (!name || relative(join(projectRoot, WORKTREES_DIR), worktreePath) !== name ||
        /[\\/]/.test(name) || !isInsideWorktree(projectRoot, worktreePath)) {
      throw new Error(`Invalid worktree name: "${name}" resolves outside worktrees directory`)
    }

    if (!existsSync(worktreePath)) {
      throw new Error(`Worktree "${name}" not found at ${worktreePath}`)
    }

    return activate(state, {
      name,
      path: worktreePath,
      originalCwd: projectRoot,
      createdAt: new Date().toISOString(), // approximate
      isGitWorktree: existsSync(join(worktreePath, '.git')),
      sessionId,
    })
  })
}

/**
 * Deactivates the current worktree. Without `keep` it also removes it via `git worktree remove`, but only when a
 * `WorktreeRemove` hook allows it, the path is under `.deepseek/worktrees`, and there are no uncommitted changes.
 */
export async function exitWorktree(projectRoot: string, keep: boolean, sessionId?: string): Promise<string> {
  return updateWorktrees(projectRoot, async state => {
    if (!state.active) return 'No active worktree.'
    const all = activeWorktrees(state)
    const current = sessionId ? all.find(info => info.sessionId === sessionId) : state.active
    if (!current) throw new Error('The active worktree belongs to another session. Open that chat to exit it.')
    const { name, path, isGitWorktree } = current

    if (!keep) {
      const settings = await loadMergedSettings(projectRoot)
      const hook = await runClaudeHookEvent(settings.hooks, 'WorktreeRemove', current.sessionId ?? 'worktree', {
        cwd: projectRoot, name, path,
      })
      if (hook.decision === 'block') throw new Error(hook.reason ?? 'Worktree removal blocked by hook')
      if (!isManagedWorktreePath(path, projectRoot)) throw new Error('Unsafe worktree path. No files removed.')
      if (!isGitWorktree) throw new Error(`Legacy copied worktree "${name}" was preserved; remove it manually after inspection.`)
      const status = await worktreeStatus(path, true)
      if (status.stdout.trim()) throw new Error(`Worktree "${name}" has uncommitted changes or ignored files. Use /worktree exit keep to preserve them.`)
      const removed = await runWorktreeGit(['worktree', 'remove', path], projectRoot, { reject: false })
      if (removed.exitCode !== 0) throw new Error(removed.stderr || removed.stdout || `Unable to remove worktree "${name}"`)
    }

    state.history.push(current)
    const remaining = all.filter(info => info !== current)
    state.active = remaining.shift() ?? null
    state.otherActive = remaining

    return keep
      ? `Worktree "${name}" kept at ${path}. Use /worktree enter ${name} to return.`
      : `Worktree "${name}" removed.`
  })
}

/** Lists the directories under `.deepseek/worktrees`, whether or not they are tracked in the state file. */
export async function listWorktrees(projectRoot: string): Promise<WorktreeInfo[]> {
  const worktreesDir = join(projectRoot, WORKTREES_DIR)
  await assertProjectConfigPath(projectRoot, worktreesDir)
  if (!existsSync(worktreesDir)) return []

  const entries = await readdir(worktreesDir, { withFileTypes: true })
  const results: WorktreeInfo[] = []

  for (const entry of entries) {
    if (entry.isDirectory()) {
      const fullPath = join(worktreesDir, entry.name)
      const stats = await stat(fullPath).catch(() => null)
      results.push({
        name: entry.name,
        path: fullPath,
        originalCwd: projectRoot,
        createdAt: stats?.birthtime?.toISOString() ?? 'unknown',
        isGitWorktree: existsSync(join(fullPath, '.git')),
      })
    }
  }

  return results
}

/** Look up a single chat's checkout, or the last active checkout when no chat is specified. */
export async function getActiveWorktree(projectRoot: string, sessionId?: string): Promise<WorktreeInfo | null> {
  const state = await loadState(projectRoot)
  return sessionId ? activeWorktrees(state).find(info => info.sessionId === sessionId) ?? null : state.active
}

/** A worktree is a descendant, never the container itself or a similarly named sibling. */
export function isInsideWorktree(projectRoot: string, cwd = process.cwd()): boolean {
  return isManagedWorktreePath(cwd, projectRoot)
}

/** Older chats were keyed by the temporary checkout. Only the recorded owner can reconnect it to the parent. */
export async function chatWorktree(cwd: string, sessionId: string): Promise<WorktreeInfo | null> {
  let root = cwd
  const parent = dirname(cwd)
  const legacy = basename(parent) === 'worktrees' && basename(dirname(parent)) === '.deepseek'
  if (legacy) root = dirname(dirname(parent))
  if (!existsSync(join(root, STATE_FILE))) return null
  const active = await getActiveWorktree(root, sessionId)
  if (!active || (legacy && resolve(active.path) !== resolve(cwd))) return null
  if (!isGitRepository(active.path)) throw new Error('Saved worktree is missing. Restore the checkout or use /worktree exit keep from the project.')
  return { ...active, originalCwd: root }
}
