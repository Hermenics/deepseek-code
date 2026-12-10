import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import type { Migration } from '../kernel/store/migrations.js'
import type { BotStore } from './store.js'

export const INTEGRATIONS_MIGRATION: Migration = {
  version: 39, name: 'pod-integrations', up: `
    CREATE TABLE pod_integrations (
      bot_id TEXT NOT NULL REFERENCES bot_instances(id) ON DELETE CASCADE,
      provider TEXT NOT NULL, secret TEXT NOT NULL, revision INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'untested', checked_at INTEGER,
      PRIMARY KEY(bot_id,provider)
    );
    CREATE TABLE pod_integration_triggers (
      bot_id TEXT NOT NULL REFERENCES bot_instances(id) ON DELETE CASCADE,
      provider TEXT NOT NULL, topic TEXT NOT NULL, secret TEXT NOT NULL, fingerprint TEXT NOT NULL,
      PRIMARY KEY(bot_id,provider), UNIQUE(provider,fingerprint)
    );
  `,
}

const providers = {
  gmail: ['Gmail', 'https://gmail.googleapis.com/gmail/v1/users/me/labels'],
  calendar: ['Google Calendar', 'https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=20'],
  drive: ['Google Drive', 'https://www.googleapis.com/drive/v3/files?pageSize=20&fields=files(id,name,mimeType)'],
  github: ['GitHub', 'https://api.github.com/user/repos?per_page=20&sort=updated'],
  slack: ['Slack', 'https://slack.com/api/conversations.list?limit=20&exclude_archived=true'],
  teams: ['Microsoft Teams', 'https://graph.microsoft.com/v1.0/me/joinedTeams'],
  discord: ['Discord', 'https://discord.com/api/v10/users/@me'],
  telegram: ['Telegram', 'https://api.telegram.org/'],
} as const

type Provider = keyof typeof providers
type RecordView = { provider: string; revision: number; status: string; checkedAt: number | null }
type Connection = RecordView & { secret: string }

function key(raw = process.env.DEEPSEEK_PODS_VAULT_KEY) {
  if (!raw || !/^[A-Fa-f0-9]{64}$/.test(raw)) throw new Error('Set DEEPSEEK_PODS_VAULT_KEY to 32 random bytes in hexadecimal on the supervisor')
  return Buffer.from(raw, 'hex')
}

function aad(botId: string, provider: string, revision: number) {
  return Buffer.from(JSON.stringify([botId, provider, revision]))
}

function encrypt(secret: string, context: Buffer, masterKey?: string) {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(masterKey), nonce)
  cipher.setAAD(context)
  const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
  return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]).toString('base64')
}

function decrypt(secret: string, context: Buffer, masterKey?: string) {
  const bytes = Buffer.from(secret, 'base64')
  const decipher = createDecipheriv('aes-256-gcm', key(masterKey), bytes.subarray(0, 12))
  decipher.setAAD(context)
  decipher.setAuthTag(bytes.subarray(12, 28))
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8')
}

const triggerProviders = ['github', 'slack', 'telegram'] as const
type TriggerProvider = typeof triggerProviders[number]

function typedProvider(provider: unknown): Provider {
  if (typeof provider !== 'string' || !Object.hasOwn(providers, provider)) throw new Error('Unknown integration')
  return provider as Provider
}

export function listIntegrations(store: BotStore, botId: string) {
  return {
    available: Object.entries(providers).map(([id, [name]]) => ({ id, name })),
    connections: store.store.query<RecordView>(
      'SELECT provider,revision,status,checked_at checkedAt FROM pod_integrations WHERE bot_id=? ORDER BY provider', botId,
    ),
    triggerProviders,
    triggers: store.store.query<{ provider: string; topic: string }>(
      'SELECT provider,topic FROM pod_integration_triggers WHERE bot_id=? ORDER BY provider', botId,
    ),
    vaultReady: /^[A-Fa-f0-9]{64}$/.test(process.env.DEEPSEEK_PODS_VAULT_KEY ?? ''),
  }
}

export function changeIntegration(store: BotStore, botId: string, input: Record<string, unknown>, masterKey?: string) {
  const provider = typedProvider(input.provider)
  return store.store.db.transaction(() => {
    const current = store.store.query<{ revision: number }>(
      'SELECT revision FROM pod_integrations WHERE bot_id=? AND provider=?', botId, provider,
    )[0]
    if (input.revision !== (current?.revision ?? 0)) throw new Error('Connection changed. Refresh before updating it.')
    if (input.remove === true) {
      store.store.run('DELETE FROM pod_integrations WHERE bot_id=? AND provider=?', botId, provider)
      store.events(botId).emit('BotIntegrationChanged', { provider, status: 'removed' })
      return
    }
    const secret = input.secret
    if (typeof secret !== 'string' || !/^[\x21-\x7e]{8,4096}$/.test(secret) ||
      (provider === 'telegram' && !/^\d+:[\w-]+$/.test(secret))) throw new Error('Enter a valid access token')
    const revision = randomInt(1, 2 ** 47)
    const encrypted = encrypt(secret, aad(botId, provider, revision), masterKey)
    store.store.run(`INSERT INTO pod_integrations(bot_id,provider,secret,revision) VALUES(?,?,?,?)
      ON CONFLICT(bot_id,provider) DO UPDATE SET secret=excluded.secret,revision=excluded.revision,status='untested',checked_at=NULL`,
      botId, provider, encrypted, revision)
    store.events(botId).emit('BotIntegrationChanged', { provider, status: 'saved' })
  }).immediate()
}

type ConnectionVersion = Pick<Connection, 'revision' | 'secret'>

function saveCheckStatus(store: BotStore, botId: string, provider: string, expected: ConnectionVersion, status: string, scheduled: boolean) {
  return store.store.db.transaction(() => {
    const current = store.store.query<{ status: string }>(`SELECT i.status FROM pod_integrations i
      WHERE i.bot_id=? AND i.provider=? AND i.revision=? AND i.secret=? AND (?=0 OR EXISTS (
        SELECT 1 FROM pod_operator_settings p JOIN bot_instances b ON b.id=p.bot_id
        WHERE p.bot_id=i.bot_id AND p.monitor_connections=1 AND p.check_in_hours>0 AND b.enabled=1 AND b.deleting=0
      ))`, botId, provider, expected.revision, expected.secret, Number(scheduled))[0]
    if (!current) return false
    store.store.run('UPDATE pod_integrations SET checked_at=?,status=? WHERE bot_id=? AND provider=?', Date.now(), status, botId, provider)
    if (status !== current.status) store.events(botId).emit('BotIntegrationChecked', { provider, status })
    return true
  }).immediate()
}

export async function readIntegration(store: BotStore, botId: string, requested: unknown, opts: { fetch?: (url: string, init: RequestInit) => Promise<Response>; masterKey?: string; signal?: AbortSignal; scheduled?: ConnectionVersion } = {}) {
  const provider = typedProvider(requested)
  const record = store.store.query<Connection>(
    'SELECT provider,revision,status,checked_at checkedAt,secret FROM pod_integrations WHERE bot_id=? AND provider=?', botId, provider,
  )[0]
  if (!record) throw new Error('Connect this service first')
  if (opts.scheduled && (record.revision !== opts.scheduled.revision || record.secret !== opts.scheduled.secret))
    throw new Error('Connection changed before it could be checked')
  let token: string
  try {
    token = decrypt(record.secret, aad(botId, provider, record.revision), opts.masterKey)
  } catch {
    throw new Error('The supervisor could not unlock this connection')
  }
  const [, endpoint] = providers[provider]
  const headers: Record<string, string> = { Accept: 'application/json', 'User-Agent': 'DeepSeek-Pods' }
  if (provider !== 'telegram') headers.Authorization = (provider === 'discord' ? 'Bot ' : 'Bearer ') + token
  const url = provider === 'telegram' ? endpoint + 'bot' + token + '/getMe' : endpoint
  const signal = opts.signal ? AbortSignal.any([opts.signal, AbortSignal.timeout(10_000)]) : AbortSignal.timeout(10_000)
  let status = 'unavailable'
  let data: unknown
  try {
    const response = await (opts.fetch ?? fetch)(url, { headers, redirect: 'error', signal })
    if (!response.ok) {
      status = response.status === 401 || response.status === 403 ? 'authorization required' : 'unavailable'
      await response.body?.cancel()
    } else if (response.body) {
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let length = 0, raw = ''
      try {
        for (;;) {
          const { value, done } = await reader.read()
          if (done) break
          length += value.byteLength
          if (length > 256_000) throw new Error('Response exceeds the limit')
          raw += decoder.decode(value, { stream: true })
        }
        const parsed = JSON.parse(raw + decoder.decode())
        if (parsed?.ok === false) status = ['invalid_auth', 'token_revoked', 'account_inactive', 'missing_scope', 'not_authed'].includes(parsed.error) ? 'authorization required' : 'unavailable'
        else {
          const strip = (value: unknown): unknown => {
            if (typeof value === 'string') return value.replaceAll(token, '[redacted]')
            if (typeof value === 'number' && String(value) === token) return '[redacted]'
            if (Array.isArray(value)) return value.map(strip)
            if (value && typeof value === 'object') return Object.fromEntries(
              Object.entries(value).map(([name, entry]) => [name.replaceAll(token, '[redacted]'), strip(entry)]),
            )
            return value
          }
          data = strip(parsed)
          status = 'connected'
        }
      } finally {
        await reader.cancel().catch(() => {})
      }
    }
  } catch { /* Never disclose request URLs, authentication headers, or upstream error bodies. */ }
  opts.signal?.throwIfAborted()
  const saved = saveCheckStatus(store, botId, provider, record, status, Boolean(opts.scheduled))
  if (!saved) throw new Error('Connection changed while it was being checked')
  return { status, data }
}


export function changeIntegrationTrigger(store: BotStore, botId: string, input: Record<string, unknown>) {
  const provider = typedProvider(input.provider) as TriggerProvider
  if (!triggerProviders.includes(provider)) throw new Error('This service needs a signed relay to use event routines')
  if (input.remove === true) {
    store.store.run('DELETE FROM pod_integration_triggers WHERE bot_id=? AND provider=?', botId, provider)
    return
  }
  const { topic, secret } = input
  if (typeof topic !== 'string' || !/^[a-zA-Z0-9._:-]{1,128}$/.test(topic) ||
    typeof secret !== 'string' || !/^[\x21-\x7e]{16,256}$/.test(secret) ||
    provider === 'telegram' && !/^[\w-]+$/.test(secret))
    throw new Error('Enter an event topic and a signing secret of at least 16 characters')
  if (!store.routines(botId).some(routine => routine.schedule.kind === 'event' && routine.schedule.topic === topic))
    throw new Error('Create a matching event routine for this Pod first')
  const sealed = encrypt(secret, aad(botId, 'trigger:' + provider + ':' + topic, 0))
  const fingerprint = createHmac('sha256', key()).update(provider + ':' + secret).digest('hex')
  store.store.db.transaction(() => {
    if (store.store.query('SELECT 1 FROM pod_integration_triggers WHERE provider=? AND fingerprint=? AND bot_id<>?',
      provider, fingerprint, botId).length) throw new Error('Use a distinct signing secret for this Pod')
    store.store.run(`INSERT INTO pod_integration_triggers VALUES(?,?,?,?,?)
      ON CONFLICT(bot_id,provider) DO UPDATE SET topic=excluded.topic,secret=excluded.secret,fingerprint=excluded.fingerprint`,
      botId, provider, topic, sealed, fingerprint)
  }).immediate()
}

export async function integrationWebhook(
  store: BotStore, request: Request, botId: string, provider: string,
  rateLimit: { maxEvents: number; windowMs: number },
) {
  const denied = () => Response.json({ error: 'Invalid integration signature' }, { status: 401 })
  if (!triggerProviders.includes(provider as TriggerProvider) || !request.headers.get('content-type')?.startsWith('application/json'))
    return denied()
  const connection = store.store.query<{ topic: string; secret: string }>(
    'SELECT topic,secret FROM pod_integration_triggers WHERE bot_id=? AND provider=?', botId, provider,
  )[0]
  if (!connection) return denied()
  let secret: string
  try { secret = decrypt(connection.secret, aad(botId, 'trigger:' + provider + ':' + connection.topic, 0)) }
  catch { return denied() }
  const raw = new Uint8Array(await request.arrayBuffer())
  if (raw.byteLength > 128 * 1024) return Response.json({ error: 'Event exceeds 128 KiB' }, { status: 413 })
  const matches = (expected: string, given: string | null) => given !== null && timingSafeEqual(
    createHash('sha256').update(expected).digest(), createHash('sha256').update(given).digest(),
  )
  if (provider === 'github') {
    if (!matches('sha256=' + createHmac('sha256', secret).update(raw).digest('hex'), request.headers.get('x-hub-signature-256'))) return denied()
    if (request.headers.get('x-github-event') === 'ping') return Response.json({ ok: true })
  } else if (provider === 'slack') {
    const stamp = request.headers.get('x-slack-request-timestamp') ?? ''
    if (!/^\d{1,12}$/.test(stamp) || Math.abs(Date.now() / 1000 - Number(stamp)) > 300 ||
      !matches('v0=' + createHmac('sha256', secret).update('v0:' + stamp + ':').update(raw).digest('hex'), request.headers.get('x-slack-signature'))) return denied()
  } else if (!matches(secret, request.headers.get('x-telegram-bot-api-secret-token'))) return denied()
  let payload: Record<string, unknown>
  try {
    const parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error()
    payload = parsed
  } catch { return Response.json({ error: 'Invalid event JSON' }, { status: 400 }) }
  if (provider === 'slack' && payload.type === 'url_verification' && typeof payload.challenge === 'string')
    return Response.json({ challenge: payload.challenge })
  const identifier = provider === 'slack' && typeof payload.event_id === 'string' ? payload.event_id
    : provider === 'telegram' && Number.isSafeInteger(payload.update_id) ? String(payload.update_id) : null
  if (provider !== 'github' && !identifier) return Response.json({ error: 'Missing provider event ID' }, { status: 400 })
  const eventId = provider + ':' + createHash('sha256').update(identifier ?? raw).digest('hex')
  return store.store.db.transaction(() => {
    const current = store.store.query('SELECT 1 FROM pod_integration_triggers WHERE bot_id=? AND provider=? AND topic=? AND secret=?',
      botId, provider, connection.topic, connection.secret)
    if (!current.length) return denied()
    const jobs = store.dispatchEvent(connection.topic, eventId, payload, botId, rateLimit)
    return Response.json({ accepted: jobs.length }, { status: 202 })
  }).immediate()
}


/** One connection per pass. Read credentials only in the supervisor. */
export async function checkDueIntegration(store: BotStore, signal: AbortSignal) {
  if (!/^[A-Fa-f0-9]{64}$/.test(process.env.DEEPSEEK_PODS_VAULT_KEY ?? '')) return
  const next = store.store.query<{ botId: string; provider: string } & ConnectionVersion>(
    `SELECT i.bot_id botId,i.provider,i.revision,i.secret FROM pod_integrations i
    JOIN pod_operator_settings p ON p.bot_id=i.bot_id JOIN bot_instances b ON b.id=i.bot_id
    WHERE p.monitor_connections=1 AND p.check_in_hours>0 AND b.enabled=1 AND b.deleting=0
    AND coalesce(i.checked_at,0)<=?-(p.check_in_hours*3600000)
    ORDER BY coalesce(i.checked_at,0) LIMIT 1`, Date.now(),
  )[0]
  if (!next) return
  try {
    await readIntegration(store, next.botId, next.provider, { signal, scheduled: next })
  } catch {
    if (!signal.aborted) saveCheckStatus(store, next.botId, next.provider, next, 'unavailable', true)
  }
}
