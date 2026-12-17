import { lstatSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { escapesRoot } from './pathContainment.js'
import { runGitInspection } from './gitInspection.js'

/** A clean checkout can still contain local data. Never honor display preferences when deciding to remove one. */
export function worktreeStatus(cwd: string, includeIgnored = false, cancelSignal?: AbortSignal) {
  return runWorktreeGit(['status', '--porcelain=v1', '-z', '--untracked-files=normal', '--ignore-submodules=none',
    ...(includeIgnored ? ['--ignored'] : [])], cwd, { cancelSignal })
}

/** Check every component, including the worktree container and existing parents of a missing target. */
export function isManagedWorktreePath(target: string, projectRoot: string): boolean {
  const base = resolve(projectRoot, '.deepseek', 'worktrees')
  const child = relative(base, resolve(target))
  if (!child || escapesRoot(child)) return false
  let current = resolve(projectRoot)
  for (const part of ['.deepseek', 'worktrees', ...child.split(sep)]) {
    current = join(current, part)
    try {
      const info = lstatSync(current, { throwIfNoEntry: false })
      if (!info) return true
      if (!info.isDirectory()) return false
    } catch {
      return false
    }
  }
  return true
}

/** Managed worktrees use explicit application hooks, never Git checkout hooks or inherited repository overrides. */
export function runWorktreeGit(args: string[], cwd: string, options: { reject?: boolean; cancelSignal?: AbortSignal } = {}) {
  return runGitInspection(args, cwd, { timeout: 30_000, stripFinalNewline: false, disableHooks: true, ...options })
}
