import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BotStore } from '../src/pods/store'
import { changeSharedMemory, listSharedMemory, operatorSettings, proposeSharedMemory, saveOperatorSettings, searchSharedMemory, sharedMemory } from '../src/pods/operator-features'
import { changeIntegration, listIntegrations, readIntegration } from '../src/pods/integrations'
import { startBotWebServer } from '../src/pods/web'

let directory: string, store: BotStore
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'pods-operator-features-'))
  store = new BotStore({ path: join(directory, 'test.db') })
})
afterEach(() => {
  store.close()
  rmSync(directory, { force: true, recursive: true })
})
const pod = (name: string) => store.createBot({ name, instructions: 'Test workspace', projectRoot: directory })
const master = '2a'.repeat(32)

test('shared preferences are consolidated and versioned, with explicit Pod access', () => {
  const first = pod('First'), second = pod('Second')
  const before = store.notesRevision(second.id)
  changeSharedMemory(store, { entries: ['Use two spaces', ' Use two   spaces '], scope: 'selected', botIds: [first.id] })
  expect(sharedMemory(store, first.id)).toHaveLength(1)
  expect(sharedMemory(store, second.id)).toEqual([])
  expect(store.notesRevision(second.id)).toBe(before)
  const [entry] = listSharedMemory(store, 'spaces')
  expect(entry!.botIds).toEqual([first.id])
  expect(() => changeSharedMemory(store, { ...entry, revision: 0, scope: 'global', botIds: [] })).toThrow('Memory changed')
  changeSharedMemory(store, { ...entry, scope: 'global', botIds: [] })
  expect(store.notesRevision(second.id)).not.toBe(before)
  store.close()
  store = new BotStore({ path: join(directory, 'test.db') })
  expect(sharedMemory(store, second.id)[0]?.content).toBe('Use two spaces')
  expect(() => changeSharedMemory(store, { id: entry!.id, revision: 1, remove: true })).toThrow('Memory changed')
  changeSharedMemory(store, { id: entry!.id, revision: 2, remove: true })
  expect(store.notesRevision(second.id)).toBe(before)
})

test('older shared memory is searchable and pending preference retries stay idempotent at capacity', async () => {
  const first = pod('First')
  changeSharedMemory(store, { entries: ['Original umbrella reminder'], scope: 'global' })
  const seededAt = Date.now() + 1000
  store.store.db.transaction(() => {
    for (let i = 0; i < 505; i++) store.store.run('INSERT INTO pod_memory(id,content,scope,created_at) VALUES(?,?,?,?)',
      crypto.randomUUID(), 'Preference ' + i, 'global', seededAt + i)
  })()
  const head = await searchSharedMemory(store, '', false)
  expect(head.entries).toHaveLength(50)
  expect(head.nextCursor).toBe(50)
  expect((await searchSharedMemory(store, '', false, undefined, undefined, 500)).entries.at(-1)?.content).toBe('Original umbrella reminder')
  expect((await searchSharedMemory(store, 'umbrella', false)).entries.map(item => item.content)).toEqual(['Original umbrella reminder'])
  for (let i = 0; i < 20; i++) expect(proposeSharedMemory(store, first.id, 'Use heading style ' + i)).toBe(true)
  expect(proposeSharedMemory(store, first.id, 'Use heading style 0')).toBe(false)
  expect(() => proposeSharedMemory(store, first.id, 'Use another heading style')).toThrow('pending memory suggestions')
})

test('opt-in check-ins appear only for private Pod work and are throttled', () => {
  const first = pod('First')
  expect(operatorSettings(store, first.id).checkInHours).toBe(0)
  store.enqueue(first.id, 'A queued task', 'user', 'one')
  store.dispatchDue()
  const count = () => store.store.query<{ n: number }>(
    "SELECT count(*) n FROM events WHERE type='BotCheckIn' AND session_id=?", first.id,
  )[0]?.n
  expect(count()).toBe(0)
  saveOperatorSettings(store, first.id, { checkInHours: 2, reviewModel: 'reviewer', blockedTools: ['shell'] })
  expect(() => saveOperatorSettings(store, first.id, { revision: 0, checkInHours: 1, reviewModel: '', blockedTools: [] }))
    .toThrow('Pod policies changed')
  const now = Date.now()
  store.dispatchDue(now)
  store.dispatchDue(now + 500)
  expect(count()).toBe(1)
  store.dispatchDue(now + 7_200_500)
  expect(count()).toBe(2)
})

test('a connector token is encrypted, bound to its Pod, and replaceable through optimistic writes', async () => {
  const first = pod('First'), second = pod('Second')
  const secret = 'test-fixture-token'
  changeIntegration(store, first.id, { provider: 'github', secret, revision: 0 }, master)
  const row = store.store.query<{ secret: string }>('SELECT secret FROM pod_integrations')[0]!
  expect(row.secret).not.toContain(secret)
  expect(JSON.stringify(listIntegrations(store, first.id))).not.toContain(secret)
  expect(listIntegrations(store, second.id).connections).toEqual([])
  let calls = 0
  const reader = (async (url, init) => {
    calls++
    expect(url).toBe('https://api.github.com/user/repos?per_page=20&sort=updated')
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer ' + secret)
    expect(init?.redirect).toBe('error')
    return Response.json({ result: secret })
  }) as typeof fetch
  await expect(readIntegration(store, first.id, 'github', { masterKey: '33'.repeat(32), fetch: reader })).rejects.toThrow('unlock')
  await expect(readIntegration(store, second.id, 'github', { masterKey: master, fetch: reader })).rejects.toThrow('Connect')
  expect(await readIntegration(store, first.id, 'github', { masterKey: master, fetch: reader }))
    .toEqual({ status: 'connected', data: { result: '[redacted]' } })
  expect(calls).toBe(1)
  expect(() => changeIntegration(store, first.id, { provider: 'github', secret, revision: 0 }, master)).toThrow('Connection changed')
  changeIntegration(store, first.id, { provider: 'github', revision: listIntegrations(store, first.id).connections[0]!.revision, remove: true })
  expect(listIntegrations(store, first.id).connections).toEqual([])
})

test('concurrent checks report a status transition once and disabled monitoring cannot save a late result', async () => {
  const bot = pod('First')
  changeIntegration(store, bot.id, { provider: 'github', secret: 'test-fixture-token', revision: 0 }, master)
  const replies = Promise.withResolvers<void>()
  const unauthorized = async () => { await replies.promise; return new Response(null, { status: 401 }) }
  const first = readIntegration(store, bot.id, 'github', { masterKey: master, fetch: unauthorized })
  const second = readIntegration(store, bot.id, 'github', { masterKey: master, fetch: unauthorized })
  replies.resolve()
  await Promise.all([first, second])
  const transitions = () => store.store.query('SELECT 1 FROM events WHERE session_id=? AND type=?', bot.id, 'BotIntegrationChecked').length
  expect(transitions()).toBe(1)

  saveOperatorSettings(store, bot.id, { checkInHours: 1, reviewModel: '', blockedTools: [], monitorConnections: true })
  const scheduled = store.store.query<{ revision: number; secret: string }>('SELECT revision,secret FROM pod_integrations WHERE bot_id=?', bot.id)[0]!
  const late = Promise.withResolvers<Response>()
  const fetchLate = () => late.promise
  const check = readIntegration(store, bot.id, 'github', { masterKey: master, fetch: fetchLate, scheduled })
  saveOperatorSettings(store, bot.id, { revision: 1, checkInHours: 1, reviewModel: '', blockedTools: [], monitorConnections: false })
  late.resolve(Response.json({ connected: true }))
  await expect(check).rejects.toThrow()
  expect(listIntegrations(store, bot.id).connections[0]?.status).toBe('authorization required')
  expect(transitions()).toBe(1)
})

test('operator routes require a panel credential and do not accept a scoped webhook credential', async () => {
  const first = pod('First')
  const token = crypto.randomUUID()
  const server = startBotWebServer(store, { port: 0, token })
  const path = server.url + '/api/workspace/shared-memory'
  const webhook = store.rotateWebhookCredential(first.id, 'routine-check')
  try {
    expect((await fetch(path)).status).toBe(401)
    expect((await fetch(path, { headers: { authorization: 'Bearer ' + webhook.secret } })).status).toBe(401)
    expect((await fetch(path, { headers: { authorization: 'Bearer ' + token } })).status).toBe(200)
  } finally { server.server.stop(true) }
})

test('signed GitHub deliveries feed only the linked Pod routine and deduplicate retries', async () => {
  const { createHmac } = await import('node:crypto')
  const { changeIntegrationTrigger } = await import('../src/pods/integrations')
  const user = process.env.DEEPSEEK_PODS_VAULT_KEY
  process.env.DEEPSEEK_PODS_VAULT_KEY = master
  const first = pod('First'), second = pod('Second')
  const topic = 'repository-event'
  const signingSecret = 'test-fixture-signing-secret'
  const server = startBotWebServer(store, { port: 0, token: crypto.randomUUID() })
  try {
    for (const bot of [first, second]) store.addRoutine(bot.id, { name: 'Check repository', prompt: 'Summarize the event', schedule: { kind: 'event', topic } })
    changeIntegrationTrigger(store, first.id, { provider: 'github', topic, secret: signingSecret })
    expect(() => changeIntegrationTrigger(store, second.id, { provider: 'github', topic, secret: signingSecret })).toThrow('distinct signing secret')
    const payload = JSON.stringify({ action: 'opened' })
    const send = (signature: string, id = first.id) => fetch(server.url + '/api/bot-events/' + id + '/github', {
      method: 'POST', body: payload, headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': signature },
    })
    const signature = 'sha256=' + createHmac('sha256', signingSecret).update(payload).digest('hex')
    expect((await send('bogus')).status).toBe(401)
    expect((await send(signature, second.id)).status).toBe(401)
    expect((await send(signature)).status).toBe(202)
    expect((await send(signature)).status).toBe(202)
    expect(store.listRuns(first.id)).toHaveLength(1)
    expect(store.listRuns(second.id)).toHaveLength(0)
  } finally {
    if (user === undefined) delete process.env.DEEPSEEK_PODS_VAULT_KEY
    else process.env.DEEPSEEK_PODS_VAULT_KEY = user
    server.server.stop(true)
  }
})

test('invites are single-use, revoked immediately, and expose room text only', async () => {
  const first = pod('First'), second = pod('Second')
  const third = pod('Third')
  const room = store.createGroup({ name: 'Guest room', botIds: [first.id, second.id] })
  const other = store.createGroup({ name: 'Private room', botIds: [second.id, third.id] })
  store.sendGroupMessage(room.id, 'Visible text', 'public-example')
  store.sendGroupMessage(other.id, 'Private text', 'private-example')
  const token = crypto.randomUUID()
  const server = startBotWebServer(store, { port: 0, token })
  const path = server.url + '/api/groups/' + room.id + '/guests'
  const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' }
  try {
    const issued = await fetch(path, { method: 'POST', headers, body: '{}' })
    expect(issued.status).toBe(200)
    const { code } = await issued.json() as { code: string }
    const redeem = () => fetch(server.url + '/api/guest/redeem', {
      method: 'POST', headers: { origin: server.url, 'content-type': 'application/json' }, body: JSON.stringify({ code }),
    })
    const accepted = await redeem()
    expect(accepted.status).toBe(200)
    expect((await redeem()).status).toBe(401)
    const cookie = accepted.headers.get('set-cookie')!.split(';')[0]!
    const read = () => fetch(server.url + '/api/guest/rooms/' + room.id, { headers: { cookie } })
    const visible = await (await read()).text()
    expect(visible).toContain('Visible text')
    expect(visible).not.toContain('Private text')
    expect((await fetch(server.url + '/api/guest/rooms/' + other.id, { headers: { cookie } })).status).toBe(401)
    expect((await fetch(server.url + '/api/groups/' + other.id, { headers: { cookie } })).status).toBe(401)
    const { invites } = await (await fetch(path, { headers })).json() as { invites: { id: string }[] }
    await fetch(path, { method: 'POST', headers, body: JSON.stringify({ id: invites[0]!.id, revoke: true }) })
    expect((await read()).status).toBe(401)
  } finally { server.server.stop(true) }
})

test('learning drafts stay private and inert until the operator accepts them', async () => {
  const { proposeSharedMemory, reviewSharedMemory, memoryProposals } = await import('../src/pods/operator-features')
  const first = pod('First'), second = pod('Second')
  const content = 'Use short updates'
  expect(proposeSharedMemory(store, first.id, content)).toBe(true)
  expect(proposeSharedMemory(store, first.id, content)).toBe(false)
  expect(sharedMemory(store, first.id)).toEqual([])
  reviewSharedMemory(store, memoryProposals(store)[0]!.id, true)
  expect(sharedMemory(store, first.id)[0]?.content).toBe(content)
  expect(sharedMemory(store, second.id)).toEqual([])
  expect(proposeSharedMemory(store, second.id, content)).toBe(true)
  reviewSharedMemory(store, memoryProposals(store)[0]!.id, true)
  expect(sharedMemory(store, second.id)[0]?.content).toBe(content)
  expect(listSharedMemory(store)).toHaveLength(1)
})

test('meaning search ranks local vectors even with no shared terms', async () => {
  const { searchSharedMemory } = await import('../src/pods/operator-features')
  changeSharedMemory(store, { entries: ['Dinner', 'Moonlight'], scope: 'global' })
  const previous = process.env.DEEPSEEK_PODS_EMBEDDING_MODEL
  process.env.DEEPSEEK_PODS_EMBEDDING_MODEL = 'embedding-fixture'
  try {
    const transport = (async (url, init) => {
      expect(url).toBe('http://127.0.0.1:11434/api/embed')
      const payload = JSON.parse(String(init?.body)) as { input: string[] }
      return Response.json({ embeddings: payload.input.map(input => input === 'Moonlight' ? [0, 1] : [1, 0]) })
    }) as typeof fetch
    expect((await searchSharedMemory(store, 'Supper', false)).entries).toEqual([])
    expect((await searchSharedMemory(store, 'Supper', true, undefined, transport)).entries[0]?.content).toBe('Dinner')
  } finally {
    if (previous === undefined) delete process.env.DEEPSEEK_PODS_EMBEDDING_MODEL
    else process.env.DEEPSEEK_PODS_EMBEDDING_MODEL = previous
  }
})

test('a room worker sees status only in its room and cannot read private or other-room context', async () => {
  const { botControl } = await import('../src/pods/control')
  const first = pod('First'), second = pod('Second')
  const room = store.createGroup({ name: 'Room', botIds: [first.id, second.id] })
  const other = store.createGroup({ name: 'Other', botIds: [first.id, second.id] })
  const here = store.sendGroupMessage(room.id, 'Room request', 'local-example').runs[0]!
  const there = store.sendGroupMessage(other.id, 'Private room text', 'other-example').runs[0]!
  const direct = store.enqueue(first.id, 'Private direct text')
  store.addNote(here.botId, 'Private note', 'operator')
  const control = botControl(store, () => here)
  const scope = { bot: store.getBot(here.botId).name }
  for (let i = 0; i < 55; i++) store.enqueue(here.botId, 'Other direct task ' + i)
  expect(JSON.parse(await control.execute({ action: 'status', ...scope })).map((run: { id: string }) => run.id)).toEqual([here.id])
  const status = JSON.parse(await control.execute({ action: 'status', ...scope, runId: here.id }))
  expect(status.id).toBe(here.id)
  expect(status).not.toHaveProperty('prompt')
  expect(status).not.toHaveProperty('output')
  await expect(control.execute({ action: 'status', ...scope, runId: there.id })).rejects.toThrow()
  await expect(control.execute({ action: 'status', ...scope, runId: direct.id })).rejects.toThrow()
  expect(JSON.parse(await control.execute({ action: 'notes' }))).toEqual([])
  await expect(control.execute({ action: 'history_search', query: 'Private' })).rejects.toThrow('group_context')
})
