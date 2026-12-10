import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { Migration } from '../kernel/store/migrations.js'
import { redactSecrets } from '../orchestration/events.js'
import type { BotStore } from './store.js'

export const GUEST_ROOM_MIGRATION: Migration = {
  version: 40, name: 'read-only-room-guests', up: `
    CREATE TABLE pod_room_invites (
      id TEXT PRIMARY KEY, group_id TEXT NOT NULL REFERENCES bot_groups(id) ON DELETE CASCADE,
      invite_hash TEXT UNIQUE, session_hash TEXT UNIQUE,
      created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
    );
  `,
}

const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const capability = /^[A-Za-z0-9_-]{43}$/
const lifetime = 24 * 3_600_000

export function listRoomInvites(store: BotStore, groupId: string) {
  return store.store.query(`SELECT id,created_at createdAt,expires_at expiresAt,session_hash IS NOT NULL redeemed
    FROM pod_room_invites WHERE group_id=? AND expires_at>? ORDER BY created_at DESC`, groupId, Date.now())
}

export function changeRoomInvite(store: BotStore, groupId: string, input: Record<string, unknown>) {
  return store.store.db.transaction(() => {
    const room = store.getGroup(groupId)
    if (input.revoke === true) {
      if (typeof input.id !== 'string') throw new Error('Invite ID is required')
      store.store.run('DELETE FROM pod_room_invites WHERE group_id=? AND id=?', room.id, input.id)
      return { revoked: true }
    }
    if (room.archivedAt) throw new Error('Restore the room before inviting a guest')
    const now = Date.now()
    store.store.run('DELETE FROM pod_room_invites WHERE expires_at<=?', now)
    if (listRoomInvites(store, room.id).length >= 25) throw new Error('Revoke an active invite before creating another')
    const code = randomBytes(32).toString('base64url')
    store.store.run('INSERT INTO pod_room_invites(id,group_id,invite_hash,created_at,expires_at) VALUES(?,?,?,?,?)',
      randomUUID(), room.id, hash(code), now, now + lifetime)
    return { code, expiresAt: now + lifetime }
  }).immediate()
}

export async function guestRoomRoute(store: BotStore, request: Request, url: URL, origin: URL) {
  const reply = (data: unknown, status = 200, headers?: HeadersInit) => Response.json(redactSecrets(data), { status, headers })
  const unauthorized = () => reply({ error: 'This room invite is unavailable or has expired' }, 401)
  const name = origin.protocol === 'https:' ? '__Secure-deepseek_room' : 'deepseek_room'
  const now = Date.now()
  if (request.method === 'POST' && url.pathname === '/api/guest/redeem') {
    if (request.headers.get('origin') !== origin.origin ||
      !request.headers.get('content-type')?.startsWith('application/json')) return unauthorized()
    const input = await request.json() as { code?: unknown } | null
    if (typeof input?.code !== 'string' || !capability.test(input.code)) return unauthorized()
    const session = randomBytes(32).toString('base64url')
    const consumed = store.store.query<{ groupId: string; expiresAt: number }>(
      `UPDATE pod_room_invites SET session_hash=?,invite_hash=NULL WHERE invite_hash=? AND expires_at>?
       AND EXISTS (SELECT 1 FROM bot_groups g WHERE g.id=group_id AND g.deleting=0 AND g.archived_at IS NULL)
       RETURNING group_id groupId,expires_at expiresAt`, hash(session), hash(input.code), now,
    )[0]
    if (!consumed) return unauthorized()
    return reply({ roomId: consumed.groupId }, 200, { 'Set-Cookie': `${name}=${session}; Path=/api/guest/rooms/${encodeURIComponent(consumed.groupId)}; HttpOnly; SameSite=Strict; Max-Age=${Math.floor((consumed.expiresAt - now) / 1000)}${origin.protocol === 'https:' ? '; Secure' : ''}` })
  }
  const roomPath = /^\/api\/guest\/rooms\/([a-zA-Z0-9_-]{1,128})$/.exec(url.pathname)
  if (request.method !== 'GET' || !roomPath) return reply({ error: 'Not found' }, 404)
  const session = request.headers.get('cookie')?.split(';').map(cookie => cookie.trim()).find(cookie => cookie.startsWith(name + '='))?.slice(name.length + 1)
  if (!session || !capability.test(session)) return unauthorized()
  const allowed = store.store.query<{ groupId: string }>(
    `SELECT i.group_id groupId FROM pod_room_invites i JOIN bot_groups g ON g.id=i.group_id
     WHERE i.session_hash=? AND i.expires_at>? AND i.group_id=? AND g.deleting=0 AND g.archived_at IS NULL`, hash(session), now, roomPath[1],
  )[0]
  if (!allowed) return unauthorized()
  const room = store.getGroup(allowed.groupId)
  const cursor = url.searchParams.has('before') ? Number(url.searchParams.get('before')) : undefined
  const rows = store.groupMessages(room.id, 51, cursor)
  const messages = rows.slice(-50)
  return reply({
    name: room.title || room.name,
    before: rows.length > 50 ? messages[0]!.sequence : null,
    messages: messages.map(({ id, botId, content, createdAt }) => ({
      id, author: room.members.find(member => member.botId === botId)?.name ?? (botId ? 'Pod' : 'Operator'),
      content, createdAt,
    })),
  })
}
