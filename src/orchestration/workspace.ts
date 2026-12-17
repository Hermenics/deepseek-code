import { createHash, randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { appendFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, isAbsolute, join, relative, resolve } from 'node:path'
import { isManagedWorktreePath, runWorktreeGit, worktreeStatus } from '../utils/worktreeGit.js'
import { TaskEventSink } from './events.js'
import { acquireFileLease } from './fileLease.js'
import type { PermissionProfile, TaskWorkspaceV1 } from './types.js'
import { BLOCKED_DIRS, isSensitiveWorkspacePath } from '../tools/shared/pathSafety.js'
import { loadMergedSettings } from '../settings/loader.js'
import { runClaudeHookEvent } from '../hooks/lifecycle.js'
import { escapesRoot } from '../utils/pathContainment.js'

interface ManagedWorkspace extends TaskWorkspaceV1 {
  taskId: string
  integratedPatchHash?: string
  releaseLock?: () => Promise<void>
}

export interface WorkspaceLease {
  workspace: TaskWorkspaceV1
  release(): Promise<void>
}

/** Thrown when a WorktreeCreate hook blocks worktree creation; unlike other worktree failures it does not fall back to a serialized writer. */
export class WorktreeHookBlockedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WorktreeHookBlockedError'
  }
}

export interface IntegrationResult {
  integrated: boolean
  conflict?: string
  patchHash?: string
  files: string[]
}

/** Assigns task workspaces by permission profile: read-only tasks share the project root, writers get a detached Git worktree under .deepseek/worktrees, or a cross-process writer lock on the project root when no worktree can be created. */
export class TaskWorkspaceManager {
  private readonly workspaces = new Map<string, ManagedWorkspace>()

  constructor(
    public projectRoot: string,
    readonly sessionId: string,
    private readonly events: TaskEventSink,
  ) {}

  /** Get or create a task's workspace. Worktree and shared workspaces are reused on re-acquire, and releasing a worktree lease keeps it for integration; a serialized-writer workspace can only be leased once at a time. */
  async acquire(taskId: string, profile: PermissionProfile, signal?: AbortSignal): Promise<WorkspaceLease> {
    signal?.throwIfAborted()
    const existing = this.workspaces.get(taskId)
    if (existing?.isolation === 'git-worktree' || existing?.isolation === 'readonly-shared') {
      return { workspace: this.snapshot(existing), release: async () => { existing.preserved = true } }
    }
    if (existing?.isolation === 'serialized-writer' && !existing.releaseLock) {
      existing.releaseLock = await this.acquireWriterLock(taskId, signal)
      return { workspace: this.snapshot(existing), release: async () => { await existing.releaseLock?.(); existing.releaseLock = undefined } }
    }
    if (existing?.isolation === 'serialized-writer') throw new Error(`Writer workspace for task '${taskId}' is already leased`)
    if (!['writer-worktree', 'coordinator-integrator'].includes(profile)) {
      const workspace: ManagedWorkspace = {
        taskId, path: this.projectRoot, projectRoot: this.projectRoot,
        isolation: 'readonly-shared', integrated: true,
      }
      this.workspaces.set(taskId, workspace)
      return { workspace: this.snapshot(workspace), release: async () => {} }
    }

    let isolated: ManagedWorkspace | null
    try {
      isolated = await this.createGitWorktree(taskId, signal)
    } catch (error) {
      if (signal?.aborted) throw signal.reason ?? error
      if (error instanceof WorktreeHookBlockedError) throw error
      this.events.emit('workspace_fallback', { reason: error instanceof Error ? error.message : String(error) }, taskId)
      isolated = null
    }
    if (isolated) {
      this.workspaces.set(taskId, isolated)
      this.events.emit('workspace_created', { workspace: isolated }, taskId)
      return { workspace: this.snapshot(isolated), release: async () => { isolated.preserved = true } }
    }

    const releaseLock = await this.acquireWriterLock(taskId, signal)
    const workspace: ManagedWorkspace = {
      taskId, path: this.projectRoot, projectRoot: this.projectRoot,
      isolation: 'serialized-writer', integrated: true, releaseLock,
    }
    this.workspaces.set(taskId, workspace)
    return {
      workspace: this.snapshot(workspace),
      release: async () => { await workspace.releaseLock?.(); workspace.releaseLock = undefined },
    }
  }

  get(taskId: string): TaskWorkspaceV1 | undefined {
    const workspace = this.workspaces.get(taskId)
    return workspace ? this.snapshot(workspace) : undefined
  }

  /** Map a path inside the project root to the same relative path inside the task's workspace. Relative paths resolve against the workspace; paths outside the project are returned unchanged. */
  translatePath(inputPath: string, workspace: TaskWorkspaceV1): string {
    if (!isAbsolute(inputPath)) return resolve(workspace.path, inputPath)
    const rel = relative(workspace.projectRoot, inputPath)
    if (rel === '' || !escapesRoot(rel)) return resolve(workspace.path, rel)
    return inputPath
  }

  /** Apply a task worktree's changes to the parent checkout under the project-wide lease. Serialized writers already wrote in place; read-only workspaces have nothing to integrate. */
  async integrate(taskId: string): Promise<IntegrationResult> {
    const workspace = this.required(taskId)
    if (workspace.isolation === 'serialized-writer') return { integrated: true, files: [] }
    if (workspace.isolation !== 'git-worktree') return { integrated: false, conflict: 'Read-only workspace has nothing to integrate', files: [] }

    const releaseIntegration = await this.acquireProjectLease('integration', taskId)
    try {
      return await this.integrateWorktree(taskId, workspace)
    } finally {
      await releaseIntegration()
    }
  }

  /** Rebuild the workspace map from snapshot records after validating each path; only allowed on an empty manager. */
  restore(records: Array<{ taskId: string; workspace?: TaskWorkspaceV1; metadata?: Record<string, unknown> }>): void {
    if (this.workspaces.size > 0) throw new Error('Workspaces can only be restored into an empty manager')
    for (const record of records) {
      if (!record.workspace) continue
      this.assertRestoredWorkspace(record.workspace)
      const integration = record.metadata?.integration as { patchHash?: unknown } | undefined
      this.workspaces.set(record.taskId, {
        ...structuredClone(record.workspace), taskId: record.taskId,
        integratedPatchHash: typeof integration?.patchHash === 'string' ? integration.patchHash : undefined,
      })
    }
  }

  /** Capture the worktree diff and apply it to the parent checkout, refusing patches that touch protected paths, overlap local changes in the parent or fail `git apply --check`. Stores the patch hash so cleanup can confirm nothing changed since. */
  private async integrateWorktree(taskId: string, workspace: ManagedWorkspace): Promise<IntegrationResult> {
    if (!await this.hasOriginalHead(workspace)) {
      const conflict = 'Worker HEAD changed. The worktree was preserved for manual review at ' + workspace.path
      this.events.emit('integration', { integrated: false, conflict, files: [] }, taskId)
      return { integrated: false, conflict, files: [] }
    }
    const { patch, files } = await this.capturePatch(workspace)
    if (!patch) {
      workspace.integrated = true
      workspace.integratedPatchHash = createHash('sha256').update('').digest('hex')
      return { integrated: true, files: [], patchHash: workspace.integratedPatchHash }
    }
    const forbidden = files.find(file => BLOCKED_DIRS.includes(file.split('/')[0] ?? '') || isSensitiveWorkspacePath(file))
    if (forbidden) {
      const conflict = `Patch contains protected path '${forbidden}'`
      this.events.emit('integration', { integrated: false, conflict, files }, taskId)
      return { integrated: false, conflict, files }
    }
    const projectRoot = workspace.projectRoot
    const dirtyParent = await this.changedPaths(projectRoot)
    const overlap = files.find(file => dirtyParent.has(file))
    if (overlap) {
      const conflict = `Parent checkout has local changes in '${overlap}'`
      this.events.emit('integration', { integrated: false, conflict, files }, taskId)
      return { integrated: false, conflict, files }
    }

    const check = await this.runGitApply(projectRoot, patch, true)
    if (check.exitCode !== 0) {
      const conflict = check.stderr || check.stdout || 'Patch does not apply cleanly'
      this.events.emit('integration', { integrated: false, conflict, files }, taskId)
      return { integrated: false, conflict, files }
    }
    const apply = await this.runGitApply(projectRoot, patch, false)
    if (apply.exitCode !== 0) {
      const conflict = apply.stderr || apply.stdout || 'Patch application failed'
      this.events.emit('integration', { integrated: false, conflict, files }, taskId)
      return { integrated: false, conflict, files }
    }
    const patchHash = createHash('sha256').update(patch).digest('hex')
    workspace.integrated = true
    workspace.integratedPatchHash = patchHash
    this.events.emit('integration', { integrated: true, patchHash, files }, taskId)
    return { integrated: true, patchHash, files }
  }

  /** Remove an integrated worktree, only if no WorktreeRemove hook blocks it, its current diff still matches the integrated patch hash and it holds no ignored files. Returns whether it was removed. */
  async cleanup(taskId: string): Promise<boolean> {
    const workspace = this.required(taskId)
    if (workspace.isolation !== 'git-worktree') return false
    if (!workspace.integrated || !workspace.integratedPatchHash) return false
    const settings = await loadMergedSettings(this.projectRoot)
    const worktreeName = basename(workspace.path)
    const hook = await runClaudeHookEvent(settings.hooks, 'WorktreeRemove', this.sessionId, {
      cwd: this.projectRoot, name: worktreeName, path: worktreeName,
    } as Record<string, unknown>)
    if (hook.decision === 'block') return false
    if (!await this.hasOriginalHead(workspace)) return false
    const { patch } = await this.capturePatch(workspace)
    const currentHash = createHash('sha256').update(patch).digest('hex')
    if (currentHash !== workspace.integratedPatchHash) return false
    // A patch against HEAD omits ignored files and intermediate, index-only versions.
    const status = await worktreeStatus(workspace.path, true)
    if (status.stdout.split('\0').some(entry => /^\S\S /.test(entry))) return false
    this.assertOwnedPath(workspace.path, workspace.projectRoot)
    const result = await runWorktreeGit(['worktree', 'remove', '--force', workspace.path], workspace.projectRoot, { reject: false })
    if (result.exitCode !== 0) return false
    this.workspaces.delete(taskId)
    return true
  }

  /** A worker can commit after starting or after integration. Its detached commits are absent from git diff HEAD. */
  private async hasOriginalHead(workspace: ManagedWorkspace): Promise<boolean> {
    this.assertOwnedPath(workspace.path, workspace.projectRoot)
    const head = await runWorktreeGit(['rev-parse', 'HEAD'], workspace.path)
    return !!workspace.baseHead && head.stdout.trim() === workspace.baseHead
  }

  /** Create a detached worktree at HEAD under .deepseek/worktrees. Requires the session root to be the repository root with a clean checkout; runs the WorktreeCreate hook and excludes the directory from Git. */
  private async createGitWorktree(taskId: string, signal?: AbortSignal): Promise<ManagedWorkspace> {
    const projectRoot = await realpath(this.projectRoot).catch(() => resolve(this.projectRoot))
    signal?.throwIfAborted()
    const root = (await runWorktreeGit(['rev-parse', '--show-toplevel'], projectRoot, { cancelSignal: signal })).stdout.trim()
    if (resolve(root) !== resolve(projectRoot)) throw new Error('Session root is not the Git repository root')
    if ((await this.changedPaths(projectRoot, signal)).size > 0) throw new Error('Session checkout has uncommitted changes; writer fallback must be serialized')
    const baseHead = (await runWorktreeGit(['rev-parse', 'HEAD'], projectRoot, { cancelSignal: signal })).stdout.trim()
    const path = join(projectRoot, '.deepseek', 'worktrees', `${this.sessionId.slice(0, 8)}-${taskId.slice(0, 8)}-${randomUUID().slice(0, 6)}`)
    this.assertOwnedPath(path, projectRoot)
    const settings = await loadMergedSettings(projectRoot)
    signal?.throwIfAborted()
    const worktreeName = basename(path)
    const hook = await runClaudeHookEvent(settings.hooks, 'WorktreeCreate', this.sessionId, {
      cwd: projectRoot, name: worktreeName, path: worktreeName,
    } as Record<string, unknown>, undefined, signal)
    signal?.throwIfAborted()
    if (hook.decision === 'block') throw new WorktreeHookBlockedError(hook.reason ?? 'Worktree creation blocked by hook')
    await this.ensureWorktreeIgnored(signal)
    signal?.throwIfAborted()
    await mkdir(join(projectRoot, '.deepseek', 'worktrees'), { recursive: true })
    signal?.throwIfAborted()
    try {
      await runWorktreeGit(['worktree', 'add', '--detach', path, baseHead], projectRoot, { cancelSignal: signal })
      signal?.throwIfAborted()
    } catch (error) {
      await this.removePartialWorktree(path, projectRoot)
      throw error
    }
    return { taskId, path, projectRoot, isolation: 'git-worktree', baseHead, integrated: false, preserved: true }
  }

  /** Append `.deepseek/worktrees/` to the repository's info/exclude file unless it is already listed. */
  private async ensureWorktreeIgnored(signal?: AbortSignal): Promise<void> {
    const gitPath = (await runWorktreeGit(['rev-parse', '--git-path', 'info/exclude'], this.projectRoot, { cancelSignal: signal })).stdout.trim()
    const excludePath = resolve(this.projectRoot, gitPath)
    const content = await readFile(excludePath, 'utf8').catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''
      throw error
    })
    signal?.throwIfAborted()
    if (!content.split(/\r?\n/).includes('.deepseek/worktrees/')) await appendFile(excludePath, '\n.deepseek/worktrees/\n')
  }

  /** Remove only the uniquely generated task path if Git setup was interrupted after creating it. */
  private async removePartialWorktree(path: string, projectRoot: string): Promise<void> {
    try { this.assertOwnedPath(path, projectRoot) } catch { return }
    await runWorktreeGit(['worktree', 'remove', '--force', path], projectRoot, { reject: false }).catch(() => undefined)
    await rm(path, { recursive: true, force: true }).catch(() => undefined)
  }

  /** Build a binary diff against HEAD plus the changed paths. Side effect: untracked files are marked intent-to-add (`git add -N`) in the worktree so they appear in the diff. */
  private async capturePatch(workspace: ManagedWorkspace): Promise<{ patch: string; files: string[] }> {
    const files = [...await this.changedPaths(workspace.path)]
    const untracked = await runWorktreeGit(['ls-files', '--others', '--exclude-standard', '-z'], workspace.path)
    const untrackedFiles = untracked.stdout.split('\0').filter(Boolean)
    if (untrackedFiles.length > 0) await runWorktreeGit(['add', '-N', '--', ...untrackedFiles], workspace.path)
    const diff = await runWorktreeGit(['diff', '--binary', 'HEAD'], workspace.path)
    return { patch: diff.stdout, files: [...new Set([...files, ...untrackedFiles])] }
  }

  /** Parse `git status --porcelain=v1 -z` into changed paths, skipping the extra source-path entry that renames and copies carry. */
  private async changedPaths(cwd: string, signal?: AbortSignal): Promise<Set<string>> {
    const result = await worktreeStatus(cwd, false, signal)
    const entries = result.stdout.split('\0').filter(Boolean)
    const paths = new Set<string>()
    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]!
      const status = entry.slice(0, 2)
      const path = entry.slice(3)
      if (path) paths.add(path)
      if (status.includes('R') || status.includes('C')) index++
    }
    return paths
  }

  /** Run git apply without relying on Bun's incomplete execa stdin support. */
  private async runGitApply(projectRoot: string, patch: string, check: boolean) {
    const directory = await mkdtemp(join(tmpdir(), 'deepseek-git-patch-'))
    const patchPath = join(directory, 'change.patch')
    try {
      await writeFile(patchPath, patch, { encoding: 'utf8', mode: 0o600 })
      return await runWorktreeGit(['apply', ...(check ? ['--check'] : []), patchPath], projectRoot, { reject: false })
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }

  private async acquireWriterLock(taskId: string, signal?: AbortSignal): Promise<() => Promise<void>> {
    return this.acquireProjectLease('writer', taskId, signal)
  }

  /** Take a cross-process file lease keyed on the canonical project root. Writer and integration leases share the key, so they exclude each other. */
  private async acquireProjectLease(kind: 'writer' | 'integration', taskId: string, signal?: AbortSignal): Promise<() => Promise<void>> {
    const canonicalRoot = await realpath(this.projectRoot).catch(() => resolve(this.projectRoot))
    const lease = await acquireFileLease(canonicalRoot, { kind, sessionId: this.sessionId, taskId }, signal)
    return () => lease.release()
  }

  private required(taskId: string): ManagedWorkspace {
    const workspace = this.workspaces.get(taskId)
    if (!workspace) throw new Error(`Workspace for task '${taskId}' was not found`)
    return workspace
  }

  /** Clone the public workspace fields, dropping internal ones such as the lock release function. */
  private snapshot(workspace: ManagedWorkspace): TaskWorkspaceV1 {
    return structuredClone({
      path: workspace.path, projectRoot: workspace.projectRoot, isolation: workspace.isolation,
      baseHead: workspace.baseHead, integrated: workspace.integrated, preserved: workspace.preserved,
    })
  }

  /** Throw unless `path` resolves (following symlinks) inside the project's .deepseek/worktrees directory. */
  private assertOwnedPath(path: string, projectRoot = this.projectRoot): void {
    if (!isManagedWorktreePath(path, projectRoot)) throw new Error('Refused workspace path outside the managed worktree directory')
  }

  /** Reject restored workspaces from another project root, worktrees outside .deepseek/worktrees and shared workspaces not located at the project root. */
  private assertRestoredWorkspace(workspace: TaskWorkspaceV1): void {
    const existing = (path: string): string => {
      try { return realpathSync(path) } catch { return resolve(path) }
    }
    if (existing(workspace.projectRoot) !== existing(this.projectRoot)) throw new Error('Restored workspace belongs to a different project root')
    if (workspace.isolation === 'git-worktree') this.assertOwnedPath(workspace.path, workspace.projectRoot)
    else if (existing(workspace.path) !== existing(workspace.projectRoot)) throw new Error('Shared restored workspace must equal the project root')
  }
}
