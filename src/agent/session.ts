import { basename, dirname, join, resolve } from 'path'
import { homedir } from 'os'
import { mkdir, open, readdir, rename, stat, unlink, rm, writeFile } from 'fs/promises'
import { readFileSync, readdirSync } from 'fs'
import { createHash, randomBytes, randomUUID } from 'crypto'
import { readJson, writeRaw } from '../utils/fs.js'
import type { MessageOrBoundary } from './compactBoundary.js'
import type { Message } from '../ui/App.js'
import { redactSecrets } from '../orchestration/events.js'
import type { Goal } from './goal.js'
import { deleteFileCheckpoints } from './fileCheckpoint.js'

function resolvedCwd(cwd = process.cwd()): string {
  return resolve(cwd)
}

function readableProjectName(cwd = process.cwd()): string {
  return basename(resolvedCwd(cwd)).replace(/[^a-zA-Z0-9._-]/g, '-') || 'project'
}

/** Per-project session directory: `~/.deepseek/sessions/<name>-<hash8>`, keyed by the absolute cwd so same-named projects never collide. */
function getSessionsDir(cwd = process.cwd()): string {
  const absoluteCwd = resolvedCwd(cwd)
  const hash = createHash('sha256').update(absoluteCwd).digest('hex').slice(0, 8)
  return join(process.env.HOME || homedir(), '.deepseek', 'sessions', `${readableProjectName(absoluteCwd)}-${hash}`)
}

/** Older per-project layout (name only, no hash); still read and cleaned for backward compatibility. */
function getPreviousProjectDir(cwd = process.cwd()): string {
  return join(process.env.HOME || homedir(), '.deepseek', 'sessions', readableProjectName(cwd))
}

/** Oldest flat layout where all sessions lived directly in `~/.deepseek/sessions`. */
function getLegacySessionsDir(): string {
  return join(process.env.HOME || homedir(), '.deepseek', 'sessions')
}

function validSession(session: Partial<SessionData> | null, id: string): session is SessionData {
  return !!session && session.id === id && !!id && id !== '.' && id !== '..'
    && typeof session.cwd === 'string' && session.cwd.length > 0
    && typeof session.createdAt === 'string' && typeof session.updatedAt === 'string'
    && typeof session.model === 'string' && !!session.model
    && typeof session.provider === 'string' && !!session.provider
    && Array.isArray(session.agentMessages) && Array.isArray(session.uiMessages)
    && session.uiMessages.every(message => typeof message?.content === 'string' && typeof message.role === 'string')
    && Array.isArray(session.filesModified)
}

async function readSessionsDir(dir: string): Promise<SessionData[]> {
  const files = await readdir(dir).catch(() => [] as string[])
  const records = await Promise.all(files.filter(f => f.endsWith('.json')).map(async file => {
    const data = await readJson<SessionData>(join(dir, file)).catch(() => null)
    return validSession(data, file.slice(0, -5)) ? redactSecrets(data) as SessionData : null
  }))
  return records.filter((record): record is SessionData => !!record)
}

let maxSessions = 50

/** Sets how many sessions are kept globally before the oldest are pruned (minimum 1). */
export function setSessionRetention(value: number): void {
  // Invalid hand-edited values must never collapse retention to a single chat.
  maxSessions = Number.isSafeInteger(value) && value > 0 ? value : Infinity
}

export interface SessionData {
  id: string
  /** The source session when this transcript was created with /branch. */
  parentSessionId?: string
  title?: string
  createdAt: string
  updatedAt: string
  cwd: string
  model: string
  provider: string
  language: string | null
  activeAgent: string | null
  agentMessages: MessageOrBoundary[]
  uiMessages: Message[]
  filesModified: string[]
  goal?: Goal
}

/** Persist an independent transcript copy; the source object is never mutated. */
export async function createSessionBranch(source: SessionData, title?: string): Promise<SessionData> {
  const now = new Date().toISOString()
  if (maxSessions < 2) throw new Error('Branching requires session retention of at least 2. The original session was kept.')
  const label = title?.trim() || source.title || source.uiMessages.find(message => message.role === 'user')?.content?.split('\n')[0] || 'session'
  const branch: SessionData = {
    ...structuredClone(source),
    id: newSessionId(),
    parentSessionId: source.id,
    title: `Branch of ${label}`.slice(0, 120),
    createdAt: now,
    updatedAt: now,
  }
  await saveSessionCheckpoint(branch)
  await pruneOldSessions([source.id, branch.id])
  return branch
}

/** Load and branch a persisted session, retaining the original session file. */
export async function branchSession(id: string, cwd = process.cwd(), title?: string): Promise<SessionData> {
  const source = await loadSession(id, cwd)
  if (!source) throw new Error(`Session ${id} not found.`)
  return createSessionBranch(source, title)
}

/** Renames a saved session; does nothing when the session does not exist. */
export async function updateSessionTitle(id: string, title: string, cwd = process.cwd()): Promise<void> {
  const session = await loadSession(id, cwd)
  if (session) await saveSessionCheckpoint({ ...session, title })
}

/** Generates a 12-hex-char session id (the format exportSession validates). */
export function newSessionId(): string {
  return randomBytes(6).toString('hex')
}

/** The exit hint must name the actual project, even after /cwd. */
export function savedSessionCwd(id: string): string | undefined {
  if (!/^[a-f0-9]{12}$/i.test(id)) return
  const root = getLegacySessionsDir()
  let newest: SessionData | undefined
  try {
    const dirs = readdirSync(root, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => join(root, e.name))
    for (const dir of [...dirs, root]) {
      try {
        const record = JSON.parse(readFileSync(join(dir, id + '.json'), 'utf8'))
        if (!validSession(record, id)) continue
        const current = dir === getSessionsDir(record.cwd)
        if (!current && dir !== root && dir !== getPreviousProjectDir(record.cwd)) continue
        if (!newest || Date.parse(record.updatedAt) > Date.parse(newest.updatedAt)
          || (record.updatedAt === newest.updatedAt && current)) newest = record
      } catch { /* Missing or incomplete record. */ }
    }
  } catch { return }
  return newest?.cwd
}

export function hasSavedSession(id: string): boolean {
  return !!savedSessionCwd(id)
}

async function syncDirectory(path: string): Promise<void> {
  // shortcut: Windows has no portable Node directory-fsync path; use a platform-specific primitive to cover rename loss there.
  if (process.platform === 'win32') return
  const directory = await open(path, 'r')
  try { await directory.sync() } finally { await directory.close() }
}

async function ensureSessionDirectory(dir: string, durable: boolean): Promise<void> {
  if (!durable) {
    await mkdir(dir, { recursive: true, mode: 0o700 })
    return
  }
  const missing: string[] = []
  let current = dir
  while (true) {
    try { await stat(current); break }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      missing.push(current)
      const parent = dirname(current)
      if (parent === current) throw error
      current = parent
    }
  }
  for (const path of missing.reverse()) {
    try { await mkdir(path, { mode: 0o700 }) }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error }
    await syncDirectory(dirname(path))
  }
}

async function writeSession(data: SessionData, durable = false): Promise<void> {
  const dir = getSessionsDir(data.cwd)
  await ensureSessionDirectory(dir, durable)
  const path = join(dir, `${data.id}.json`)
  const temporary = `${path}.${randomUUID()}.tmp`
  try {
    const persisted = redactSecrets({ ...data, updatedAt: new Date().toISOString() })
    const contents = JSON.stringify(persisted, null, 2)
    if (durable) {
      const file = await open(temporary, 'wx', 0o600)
      try { await file.writeFile(contents, 'utf8'); await file.sync() } finally { await file.close() }
    } else await writeRaw(temporary, contents)
    await rename(temporary, path)
    if (durable) await syncDirectory(dir)
  } finally {
    await unlink(temporary).catch(() => {})
  }
}

/** Flushes the secret-redacted checkpoint before returning; throws if the file or supported directory sync fails. */
export async function saveSessionCheckpoint(data: SessionData): Promise<void> {
  await writeSession(data, true)
}

/** Publish the completed turn atomically. Report write failures to the UI. */
export async function saveSession(data: SessionData): Promise<void> {
  await writeSession(data)
  await pruneOldSessions([data.id])
}

/** Finds a session by id, searching only the given project's sessions when `cwd` is passed, otherwise all projects. */
export async function loadSession(id: string, cwd?: string): Promise<SessionData | null> {
  if (cwd) return (await listSessions(cwd)).find(session => session.id === id) ?? null
  const sessions = await listSessions()
  return sessions.find(session => session.id === id) ?? null
}

/**
 * Lists sessions newest first. With `cwd`, reads the current and both legacy layouts and keeps only sessions for that
 * directory; without it, returns sessions across every project. Never throws.
 */
export async function listSessions(cwd?: string): Promise<SessionData[]> {
  const records = await sessionRecords(cwd)
  const seen = new Map<string, SessionData>()
  for (const record of records) {
    const prior = seen.get(record.id)
    if (!prior || (Date.parse(record.updatedAt) || 0) > (Date.parse(prior.updatedAt) || 0)) seen.set(record.id, record)
  }
  return [...seen.values()].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
}

async function sessionRecords(cwd?: string): Promise<SessionData[]> {
  const root = getLegacySessionsDir()
  const dirs = cwd ? [getSessionsDir(cwd), getPreviousProjectDir(cwd)] :
    (await readdir(root, { withFileTypes: true }).catch(() => [])).filter(e => e.isDirectory()).map(e => join(root, e.name))
  const groups = await Promise.all([...new Set([...dirs, root])].map(async dir => {
    const sessions = await readSessionsDir(dir)
    return sessions.filter(session => (!cwd || resolvedCwd(session.cwd) === resolvedCwd(cwd))
      && (dir === root || dir === getSessionsDir(session.cwd) || dir === getPreviousProjectDir(session.cwd)))
      .map(session => ({ session, current: dir === getSessionsDir(session.cwd) }))
  }))
  return groups.flat().sort((a,b) => Number(b.current) - Number(a.current)).map(entry => entry.session)
}

/** Deletes sessions beyond the global retention limit (oldest by updatedAt) from all three directory layouts. Best-effort. */
async function pruneOldSessions(keep: string[] = []): Promise<void> {
  try {
    const sessions = (await sessionRecords()).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    if (sessions.length <= maxSessions) return
    const retained = new Set(keep)
    for (const session of sessions) if (retained.size < maxSessions) retained.add(session.id)
    const toDelete = sessions.filter(session => !retained.has(session.id))
    await Promise.all([...new Set(toDelete.map(session => session.id))].map(id => deleteFileCheckpoints(id)))
    await Promise.all(
      toDelete.map((s) => Promise.all([
        unlink(join(getSessionsDir(s.cwd), `${s.id}.json`)).catch(() => {}),
        unlink(join(getPreviousProjectDir(s.cwd), `${s.id}.json`)).catch(() => {}),
        unlink(join(getLegacySessionsDir(), `${s.id}.json`)).catch(() => {}),
      ]))
    )
  } catch {}
}

/** Deletes one saved session from every directory layout; a missing file is expected, any other failure is thrown. */
export async function deleteSession(session: Pick<SessionData, 'id' | 'cwd'>): Promise<void> {
  await deleteFileCheckpoints(session.id)
  await Promise.all([getSessionsDir(session.cwd), getPreviousProjectDir(session.cwd), getLegacySessionsDir()]
    .map(dir => unlink(join(dir, `${session.id}.json`)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
    })))
}

/** Deletes all sessions for the current project, or every session when scope is `global`; returns how many were removed. */
export async function clearSessions(scope: 'project' | 'global', cwd = process.cwd()): Promise<number> {
  const selected = scope === 'global' ? await sessionRecords() : await listSessions(cwd)
  const ids = new Set(selected.map(session => session.id))
  await Promise.all([...ids].map(id => deleteFileCheckpoints(id)))
  await Promise.all(selected.map(session => Promise.all([
    rm(join(getSessionsDir(session.cwd), `${session.id}.json`), { force: true }),
    rm(join(getPreviousProjectDir(session.cwd), `${session.id}.json`), { force: true }),
    rm(join(getLegacySessionsDir(), `${session.id}.json`), { force: true }),
  ])))
  return ids.size
}

/** Returns the most recently updated session for the project, or null. */
export async function getLastProjectSession(cwd = process.cwd()): Promise<SessionData | null> {
  return (await listSessions(cwd))[0] ?? null
}

export type SessionExportFormat = 'json' | 'md'
const SESSION_ID = /^[a-f0-9]{12}$/i

/** Renders one UI message as a Markdown section titled by its role, with secrets redacted. */
function formatExportMessage(message: Message): string {
  const title = message.role[0]!.toUpperCase() + message.role.slice(1)
  return `## ${title}\n\n${String(redactSecrets(message.content))}`
}

/** Serialises a secret-redacted session as pretty JSON or as a Markdown transcript of its UI messages. */
export function formatSessionExport(session: SessionData, format: SessionExportFormat): string {
  const sanitized = redactSecrets(session) as SessionData
  if (format === 'json') return `${JSON.stringify(sanitized, null, 2)}\n`
  return [
    '# DeepSeek Code session',
    '',
    `- ID: ${sanitized.id}`,
    `- Updated: ${sanitized.updatedAt}`,
    `- Workspace: ${sanitized.cwd}`,
    `- Provider/model: ${sanitized.provider} / ${sanitized.model}`,
    '',
    ...sanitized.uiMessages.map(formatExportMessage),
    '',
  ].join('\n')
}

/** Writes a sanitised export of a session to `.deepseek/session-<id>.sanitized.<format>` (mode 0600) and returns the path. */
export async function exportSession(id: string, format: SessionExportFormat, cwd = process.cwd()): Promise<string> {
  if (!SESSION_ID.test(id)) throw new Error('Invalid session ID.')
  const session = await loadSession(id, cwd)
  if (!session) throw new Error(`Session ${id} not found.`)
  const dir = join(cwd, '.deepseek')
  const path = join(dir, `session-${id}.sanitized.${format}`)
  await mkdir(dir, { recursive: true })
  const temporary = path + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temporary, formatSessionExport(session, format), { flag: 'wx', mode: 0o600 })
    await rename(temporary, path)
  } finally {
    await unlink(temporary).catch(() => {})
  }
  return path
}
