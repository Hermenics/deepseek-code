import { stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { loadSession, type SessionData } from '../agent/session.js'
import { getActiveWorktree } from '../agent/worktree.js'
import { loadSettingsSnapshot } from '../settings/repository.js'
import { previewLine } from '../utils/terminalPreview.js'

/** Resolve the entire destination before replacing a usable chat. The picker can be stale. */
export async function prepareSessionSwitch(selected: SessionData | null, currentDirectory: string) {
  const cwd = selected?.cwd ?? currentDirectory
  if (!isAbsolute(cwd) || !(await stat(cwd).catch(() => null))?.isDirectory()) {
    throw new Error(`Project folder unavailable · ${previewLine(cwd)}`)
  }
  const [session, snapshot] = await Promise.all([
    selected ? loadSession(selected.id, cwd) : null,
    loadSettingsSnapshot(cwd),
  ])
  if (selected && !session) throw new Error('This chat is no longer available.')
  return { cwd, session, snapshot }
}

/** Resolve explicit IDs in this project, including its active checkouts created by older clients. */
export async function loadProjectSession(id: string, cwd: string): Promise<SessionData | null> {
  const local = await loadSession(id, cwd)
  if (local) return local
  const legacy = await getActiveWorktree(cwd, id).catch(() => null)
  return legacy ? loadSession(id, legacy.path) : null
}
