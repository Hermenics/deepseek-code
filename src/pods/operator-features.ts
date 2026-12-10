import { randomUUID } from 'node:crypto'
import { isSafeMemoryEntry, normalizeMemoryEntry } from '../agent/memory.js'
import { rankMemoryText } from '../agent/memorySearch.js'
import type { Migration } from '../kernel/store/migrations.js'
import { redactSecrets } from '../orchestration/events.js'
import type { BotStore } from './store.js'

export const OPERATOR_MIGRATION: Migration = {
  version: 38, name: 'pod-operator-features', up: `
    CREATE TABLE pod_memory (
      id TEXT PRIMARY KEY, content TEXT NOT NULL, scope TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX pod_memory_content ON pod_memory(scope,content);
    CREATE TABLE pod_memory_shares (
      memory_id TEXT NOT NULL REFERENCES pod_memory(id) ON DELETE CASCADE,
      bot_id TEXT NOT NULL REFERENCES bot_instances(id) ON DELETE CASCADE,
      PRIMARY KEY(memory_id,bot_id)
    );
    CREATE TABLE pod_memory_proposals (
      id TEXT PRIMARY KEY, bot_id TEXT NOT NULL REFERENCES bot_instances(id) ON DELETE CASCADE,
      content TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE(bot_id,content)
    );
    CREATE TABLE pod_operator_settings (
      bot_id TEXT PRIMARY KEY REFERENCES bot_instances(id) ON DELETE CASCADE,
      check_in_hours INTEGER NOT NULL DEFAULT 0, next_check INTEGER,
      monitor_connections INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 1,
      review_model TEXT NOT NULL DEFAULT '', review_guidance TEXT NOT NULL DEFAULT '', blocked_tools TEXT NOT NULL DEFAULT '[]'
    );
  `,
}

export type OperatorSettings = { revision: number; checkInHours: number; reviewModel: string; reviewGuidance: string; blockedTools: string[]; monitorConnections: boolean }

export function operatorSettings(store: BotStore, botId: string): OperatorSettings {
  const row = store.store.query<{ revision: number; check_in_hours: number; monitor_connections: number; review_model: string; review_guidance: string; blocked_tools: string }>(
    'SELECT revision,check_in_hours,monitor_connections,review_model,review_guidance,blocked_tools FROM pod_operator_settings WHERE bot_id=?', botId,
  )[0]
  return row ? { revision: row.revision, checkInHours: row.check_in_hours, reviewModel: row.review_model, reviewGuidance: row.review_guidance, blockedTools: JSON.parse(row.blocked_tools), monitorConnections: Boolean(row.monitor_connections) }
    : { revision: 0, checkInHours: 0, reviewModel: '', reviewGuidance: '', blockedTools: [], monitorConnections: false }
}

export function saveOperatorSettings(store: BotStore, botId: string, input: Record<string, unknown>) {
  const { checkInHours, reviewModel, reviewGuidance = '', blockedTools, monitorConnections = false, revision = 0 } = input
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0 || typeof checkInHours !== 'number' || !Number.isSafeInteger(checkInHours) || checkInHours < 0 || checkInHours > 168 ||
    typeof reviewGuidance !== 'string' || reviewGuidance.length > 2000 || typeof monitorConnections !== 'boolean' || typeof reviewModel !== 'string' || reviewModel.length > 128 || /[\x00-\x1f\x7f]/.test(reviewModel) ||
    !Array.isArray(blockedTools) || blockedTools.length > 50 || blockedTools.some(name => typeof name !== 'string' || !/^[\w.-]{1,128}$/.test(name)))
    throw new Error('Invalid check-in or action review settings')
  return store.store.db.transaction(() => {
    if (operatorSettings(store, botId).revision !== revision) throw new Error('Pod policies changed. Refresh before saving.')
    store.store.run(`INSERT INTO pod_operator_settings(bot_id,check_in_hours,next_check,review_model,review_guidance,blocked_tools,monitor_connections) VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(bot_id) DO UPDATE SET next_check=CASE WHEN check_in_hours<>excluded.check_in_hours THEN excluded.next_check ELSE next_check END,
      revision=revision+1,check_in_hours=excluded.check_in_hours,review_model=excluded.review_model,review_guidance=excluded.review_guidance,blocked_tools=excluded.blocked_tools,monitor_connections=excluded.monitor_connections`,
    botId, checkInHours, checkInHours ? Date.now() : null, reviewModel.trim(), reviewGuidance.trim(), JSON.stringify([...new Set(blockedTools)]), Number(monitorConnections))
    return operatorSettings(store, botId)
  }).immediate()
}

type Memory = { id: string; content: string; scope: 'global' | 'selected'; revision: number }

export function sharedMemory(store: BotStore, botId: string) {
  return store.store.query<Memory>(`SELECT id,content,scope,revision FROM pod_memory WHERE scope='global'
    OR id IN (SELECT memory_id FROM pod_memory_shares WHERE bot_id=?) ORDER BY created_at DESC,id LIMIT 100`, botId)
}

export function recallSharedMemory(store: BotStore, botId: string, prompt: string) {
  const visible = sharedMemory(store, botId)
  const relevant = rankMemoryText(visible, prompt.slice(0, 4096), entry => entry.content).map(hit => hit.item)
  return [...new Set([...relevant, ...visible])].slice(0, 12).map(entry => entry.content)
}

export function listSharedMemory(store: BotStore, query = '', offset = 0, limit = 500) {
  const sql = 'SELECT id,content,scope,revision FROM pod_memory ORDER BY created_at DESC,id'
  const notes = query ? rankMemoryText(store.store.query<Memory>(sql), query, note => note.content)
    .slice(offset, offset + limit).map(hit => hit.item) : store.store.query<Memory>(sql + ' LIMIT ? OFFSET ?', limit, offset)
  return notes
    .map(note => ({ ...note, botIds: store.store.query<{ bot_id: string }>(
      'SELECT bot_id FROM pod_memory_shares WHERE memory_id=? ORDER BY bot_id', note.id,
    ).map(row => row.bot_id) }))
}

function memoryContent(entry: unknown) {
  if (typeof entry !== 'string' || entry.length > 2000) throw new Error('Each memory needs 1 to 2,000 characters')
  const value = normalizeMemoryEntry(entry)
  if (!value || !isSafeMemoryEntry(value) || redactSecrets(value) !== value)
    throw new Error('Memory contains invalid instructions or sensitive data')
  return value
}

export function proposeSharedMemory(store: BotStore, botId: string, entry: unknown) {
  const content = memoryContent(entry)
  return store.store.db.transaction(() => {
    if (sharedMemory(store, botId).some(note => note.content === content)) return false
    if (store.store.query('SELECT 1 FROM pod_memory_proposals WHERE bot_id=? AND content=?', botId, content).length) return false
    if (store.store.query<{ count: number }>('SELECT count(*) count FROM pod_memory_proposals WHERE bot_id=?', botId)[0]!.count >= 20)
      throw new Error('The operator must review pending memory suggestions first')
    return Boolean(store.store.run('INSERT OR IGNORE INTO pod_memory_proposals VALUES(?,?,?,?)', randomUUID(), botId, content, Date.now()))
  })()
}

export function memoryProposals(store: BotStore) {
  return store.store.query<{ id: string; botId: string; botName: string; content: string }>(
    `SELECT p.id,p.bot_id botId,b.name botName,p.content FROM pod_memory_proposals p
    JOIN bot_instances b ON b.id=p.bot_id WHERE b.deleting=0 ORDER BY p.created_at DESC,p.id LIMIT 100`,
  )
}

export function reviewSharedMemory(store: BotStore, id: unknown, accept: unknown) {
  if (typeof id !== 'string' || typeof accept !== 'boolean') throw new Error('Choose a pending memory suggestion')
  store.store.db.transaction(() => {
    const proposal = store.store.query<{ botId: string; content: string }>(
      'SELECT bot_id botId,content FROM pod_memory_proposals WHERE id=?', id,
    )[0]
    if (!proposal) throw new Error('Memory suggestion is no longer pending')
    if (accept && !sharedMemory(store, proposal.botId).some(note => note.content === proposal.content)) {
      const selected = store.store.query<{ id: string }>(
        "SELECT id FROM pod_memory WHERE scope='selected' AND content=?", proposal.content,
      )[0]
      if (selected) {
        store.store.run('INSERT OR IGNORE INTO pod_memory_shares VALUES(?,?)', selected.id, proposal.botId)
        store.store.run('UPDATE pod_memory SET revision=revision+1 WHERE id=?', selected.id)
      } else changeSharedMemory(store, { content: proposal.content, scope: 'selected', botIds: [proposal.botId] })
    }
    store.store.run('DELETE FROM pod_memory_proposals WHERE id=?', id)
  }).immediate()
}

export function changeSharedMemory(store: BotStore, input: Record<string, unknown>) {
  return store.store.db.transaction(() => {
    const { id, revision, remove } = input
    if (remove === true) {
      if (typeof id !== 'string' || typeof revision !== 'number' || !store.store.run(
        'DELETE FROM pod_memory WHERE id=? AND revision=?', id, revision,
      )) throw new Error('Memory changed. Refresh before removing it.')
      return
    }
    const scope = input.scope
    if (scope !== 'global' && scope !== 'selected') throw new Error('Choose who can read this memory')
    const botIds = input.botIds ?? []
    if (!Array.isArray(botIds) || botIds.length > 100 || !botIds.every(id => typeof id === 'string') ||
      (scope === 'selected' ? !botIds.length : botIds.length)) throw new Error('Choose valid Pods for this memory')
    botIds.forEach(id => store.getBot(id))
    const entries = Array.isArray(input.entries) ? input.entries : [input.content]
    if (!entries.length || entries.length > 50 || (id !== undefined && entries.length !== 1))
      throw new Error('Import between 1 and 50 entries at a time')
    const contents = entries.map(memoryContent)
    for (const content of new Set(contents)) {
      const noteId = typeof id === 'string' ? id : randomUUID()
      if (id !== undefined) {
        if (typeof id !== 'string' || typeof revision !== 'number' || !store.store.run(
          'UPDATE pod_memory SET content=?,scope=?,revision=revision+1 WHERE id=? AND revision=?', content, scope, id, revision,
        )) throw new Error('Memory changed. Refresh before editing it.')
        store.store.run('DELETE FROM pod_memory_shares WHERE memory_id=?', noteId)
      } else if (!store.store.run(
        'INSERT OR IGNORE INTO pod_memory(id,content,scope,created_at) VALUES(?,?,?,?)', noteId, content, scope, Date.now(),
      )) {
        if (scope === 'selected') throw new Error('Edit the existing entry to change who can read it.')
        continue
      }
      for (const botId of new Set(botIds)) store.store.run('INSERT INTO pod_memory_shares VALUES(?,?)', noteId, botId)
    }
  }).immediate()
}

export const OPERATOR_NOTICE_TYPES = "'BotRunFinished','BotDecisionRequired','BotRunRecovered','BotCheckIn','BotIntegrationChecked'"

export function publishDueCheckIns(store: BotStore, time: number) {
  const due = store.store.query<{ botId: string; hours: number; next: number }>(
    `SELECT s.bot_id botId,s.check_in_hours hours,s.next_check next FROM pod_operator_settings s
    JOIN bot_instances b ON b.id=s.bot_id WHERE b.enabled=1 AND b.deleting=0 AND s.next_check<=? LIMIT 16`, time,
  )
  for (const { botId, hours, next } of due) {
    if (!store.store.run('UPDATE pod_operator_settings SET next_check=? WHERE bot_id=? AND next_check=?',
      time + hours * 3_600_000, botId, next)) continue
    const counts = store.store.query<{ status: string; count: number }>(
      `SELECT status,count(*) count FROM bot_runs WHERE bot_id=? AND group_id IS NULL AND retention_pending=0
      AND (status IN ('blocked','waiting','queued') OR status='failed' AND updated_at>=?) GROUP BY status`,
      botId, new Date(time - hours * 3_600_000).toISOString(),
    )
    const repeated = store.store.query<{ count: number }>(
      `SELECT count(*) count FROM (SELECT 1 FROM bot_runs WHERE bot_id=? AND group_id IS NULL AND retention_pending=0
      AND source='user' AND status='completed' GROUP BY prompt HAVING count(*)>=3 LIMIT 20)`, botId,
    )[0]?.count ?? 0
    const parts = counts.map(({ status, count }) => status + ': ' + count)
    if (repeated) parts.push('Repeated requests: ' + repeated + '. Consider a routine.')
    if (parts.length) store.events(botId).emit('BotCheckIn', { status: parts.join(' · ') })
  }
}

export async function searchSharedMemory(
  store: BotStore, query: string, semantic: boolean, signal?: AbortSignal, transport: typeof fetch = fetch, offset = 0,
) {
  const model = process.env.DEEPSEEK_PODS_EMBEDDING_MODEL
  if (!semantic || !query.trim() || !model) {
    const entries = listSharedMemory(store, query.trim(), offset, 51)
    return { entries: entries.slice(0, 50), nextCursor: entries.length > 50 ? offset + 50 : null, semanticAvailable: !!model }
  }
  if (/:cloud$|-cloud$/i.test(model)) throw new Error('Choose a local embedding model for shared memory')
  const candidates = listSharedMemory(store, '', 0, 100)
  if (!candidates.length) return { entries: [], nextCursor: null, semanticAvailable: true }
  const response = await transport('http://127.0.0.1:11434/api/embed', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, redirect: 'error',
    body: JSON.stringify({ model, input: [query, ...candidates.map(entry => entry.content)] }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),
  }).catch(() => { throw new Error('The local embedding service could not complete this search') })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error('The local embedding service rejected this search')
  }
  const { embeddings } = await response.json() as { embeddings?: number[][] }
  const width = embeddings?.[0]?.length ?? 0
  if (!Array.isArray(embeddings) || embeddings.length !== candidates.length + 1 || width < 1 || width > 8192 ||
    !embeddings.every(vector => Array.isArray(vector) && vector.length === width && vector.every(Number.isFinite)))
    throw new Error('Invalid embeddings from the local service')
  const [target, ...vectors] = embeddings
  const norm = (vector: number[]) => Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0))
  const targetNorm = norm(target!)
  if (!targetNorm) throw new Error('The embedding service returned an empty query vector')
  const scored = vectors.map((vector, index) => ({
    entry: candidates[index]!,
    score: vector.reduce((sum, value, column) => sum + value * target![column]!, 0) / (norm(vector) * targetNorm || 1),
  }))
  return { entries: scored.sort((left, right) => right.score - left.score).slice(0, 20).map(hit => hit.entry), nextCursor: null, semanticAvailable: true }
}
