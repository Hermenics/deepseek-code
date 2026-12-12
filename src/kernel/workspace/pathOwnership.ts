import type { Store } from '../store/store.js'
import type { EventBus } from '../events/eventBus.js'

// ── Simple glob matching (no extra deps) ────────────────────────────

/** Deliberately small glob matcher: exact match, a trailing double-star segment (directory subtree), a leading double-star segment (path suffix), single `*` within one segment, and a trailing slash as a prefix. No `?`, character classes or mid-pattern double stars. */
function matchGlob(pattern: string, filePath: string): boolean {
  if (pattern === filePath) return true
  if (pattern.endsWith('/**')) {
    const dir = pattern.slice(0, -3)
    return filePath.startsWith(dir + '/') || filePath === dir
  }
  if (pattern.startsWith('**/')) {
    const suffix = pattern.slice(3)
    return filePath.endsWith('/' + suffix) || filePath === suffix
  }
  if (pattern.includes('*')) {
    const regex = new RegExp(
      '^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*') + '$'
    )
    return regex.test(filePath)
  }
  if (pattern.endsWith('/')) return filePath.startsWith(pattern)
  return false
}

/**
 * Static root of a pattern, split into path segments, or null when the pattern
 * begins with a wildcard (which can match anywhere).
 */
function staticSegments(pattern: string): string[] | null {
  const beforeWildcard = pattern.split(/[*?[]/)[0]
  if (!beforeWildcard) return null
  // A partial filename before '*' cannot establish that two roots are disjoint.
  const root = pattern.includes('*') ? beforeWildcard.slice(0, beforeWildcard.lastIndexOf('/') + 1) : beforeWildcard
  return root.split('/').filter(Boolean)
}

function isSegmentPrefixOf(a: string[], b: string[]): boolean {
  if (a.length > b.length) return false
  return a.every((seg, i) => seg === b[i])
}

// ── Path Ownership ──────────────────────────────────────────────────

export interface PathClaim {
  task_id: string
  paths: string[]  // glob patterns
  acquired_at: string
}

export interface OverlapReport {
  task_a: string
  task_b: string
  overlapping_paths: string[]
}

/**
 * Durable path ownership. Claims are persisted to the `path_claims` table
 * (migration v4) and read inside the declaration transaction, so active claims survive
 * process restarts.
 */
export class PathOwnership {
  constructor(
    private readonly store: Store,
    private readonly events: EventBus,
  ) {}

  /** Declare path ownership for a task. Fails if overlap with another active task. */
  declare(taskId: string, paths: string[]): { ok: true } | { ok: false; overlaps: OverlapReport[] } {
    const overlaps = this.store.db.transaction(() => {
      const conflicts: OverlapReport[] = []
      for (const existing of this.listClaims()) {
        if (existing.task_id === taskId) continue
        const overlapping = this.findOverlap(paths, existing.paths)
        if (overlapping.length) conflicts.push({ task_a: taskId, task_b: existing.task_id, overlapping_paths: overlapping })
      }
      if (!conflicts.length) this.store.run(
        'INSERT OR REPLACE INTO path_claims (task_id, paths, acquired_at) VALUES (?, ?, ?)',
        taskId, JSON.stringify(paths), new Date().toISOString(),
      )
      return conflicts
    }).immediate()
    if (overlaps.length) {
      this.events.emit('PathOverlapDetected', { task_id: taskId, overlaps }, { task_id: taskId })
      return { ok: false, overlaps }
    }
    this.events.emit('PathClaimed', { task_id: taskId, paths: [...paths] }, { task_id: taskId })
    return { ok: true }
  }

  /** Release all path claims for a task. */
  release(taskId: string): void {
    if (!this.store.run('DELETE FROM path_claims WHERE task_id = ?', taskId)) return
    this.events.emit('PathReleased', { task_id: taskId }, { task_id: taskId })
  }

  /** Check if a specific file matches any claimed path. */
  isClaimed(filePath: string, excludeTaskId?: string): string | null {
    for (const claim of this.listClaims()) {
      const taskId = claim.task_id
      if (taskId === excludeTaskId) continue
      for (const pattern of claim.paths) {
        if (matchGlob(pattern, filePath)) return taskId
      }
    }
    return null
  }

  /** Get all active claims. */
  listClaims(): PathClaim[] {
    return this.store.query<{ task_id: string; paths: string; acquired_at: string }>(
      'SELECT task_id, paths, acquired_at FROM path_claims',
    ).map(row => ({ ...row, paths: JSON.parse(row.paths) as string[] }))
  }

  /** Returns `a ↔ b` labels for every pattern pair that matches or could match the same files. */
  private findOverlap(pathsA: string[], pathsB: string[]): string[] {
    const overlapping: string[] = []
    for (const a of pathsA) {
      for (const b of pathsB) {
        if (matchGlob(a, b) || matchGlob(b, a) || this.globsIntersect(a, b)) {
          overlapping.push(`${a} ↔ ${b}`)
        }
      }
    }
    return overlapping
  }

  /** Conservative overlap check on static roots: patterns intersect when one root is a segment prefix of the other, or when either starts with a wildcard. */
  private globsIntersect(a: string, b: string): boolean {
    // Disjoint literal prefixes rule out a match even within the same directory.
    const prefixA = a.split('*', 1)[0]!
    const prefixB = b.split('*', 1)[0]!
    if (!prefixA.startsWith(prefixB) && !prefixB.startsWith(prefixA)) return false
    const segmentsA = staticSegments(a)
    const segmentsB = staticSegments(b)

    // A pattern with no static root (starts with a wildcard) can match anywhere.
    if (segmentsA === null || segmentsB === null) return true

    // Compare static roots by complete path segments, not raw string prefixes,
    // so 'src/a/**' and 'src/ab/**' do not overlap.
    return isSegmentPrefixOf(segmentsA, segmentsB) || isSegmentPrefixOf(segmentsB, segmentsA)
  }
}
