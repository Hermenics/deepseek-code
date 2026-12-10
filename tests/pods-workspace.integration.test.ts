import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BotStore } from '../src/pods/store'
import { startBotWebServer } from '../src/pods/web'
import { operatorSettings, saveOperatorSettings } from '../src/pods/operator-features'

let folder: string, store: BotStore, server: ReturnType<typeof startBotWebServer>, token: string
const start = () => {
  store = new BotStore({ path: join(folder, 'workspace.db') })
  server = startBotWebServer(store, { port: 0, token })
}
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'pods-workspace-test-'))
  token = crypto.randomUUID()
  start()
})
afterEach(() => {
  server.server.stop(true)
  store.close()
  rmSync(folder, { recursive: true, force: true })
})
function restart() {
  server.server.stop(true)
  store.close()
  start()
}
const pod = (name: string) =>
  store.createBot({ name, projectRoot: folder, instructions: 'Review local fixtures.' })
const p = (id: string) => '/api/pods/' + id
const g = (id: string) => '/api/groups/' + id
const headers = () => ({ authorization: 'Bearer ' + token })
const get = (path: string) => fetch(server.url + path, { headers: headers() })
const post = (path: string, body: unknown) =>
  fetch(server.url + path, {
    method: 'POST',
    headers: { ...headers(), 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
async function value(response: Promise<Response>) {
  const res = await response,
    data = (await res.json()) as any
  if (!res.ok) throw Error(res.status + ' ' + JSON.stringify(data))
  return data
}
const raw = (path: string, bytes: Uint8Array, type = 'application/octet-stream') =>
  fetch(server.url + path, {
    method: 'POST',
    headers: { ...headers(), 'content-type': type },
    body: Buffer.from(bytes),
  })
const bytes = new Uint8Array([0, 13, 127, 128, 255, 0])
const send = (id: string, text: string, extra: Record<string, unknown> = {}) =>
  value(post(p(id) + '/messages', { message: text, occurrenceId: crypto.randomUUID(), ...extra }))

test('room retries retain original recipients and stop scopes do not depend on the latest page', async () => {
  const a = pod('Alpha'), b = pod('Beta')
  const room = await value(post('/api/groups', { name: 'Studio', botIds: [a.id, b.id], leadAgentId: a.id }))
  const other = store.createGroup({ name: 'Other', botIds: [a.id, b.id] })
  const message = { messageId: 'keep-recipient', message: 'Review the file' }
  const original = await value(post(g(room.id) + '/messages', message))
  await value(post(g(room.id) + '/settings', { name: 'Studio', botIds: [a.id, b.id], leadAgentId: b.id }))
  expect((await value(post(g(room.id) + '/messages', message))).runs[0].id).toBe(original.runs[0].id)
  expect((await post(g(room.id) + '/messages', { ...message, recipients: [b.id] })).status).toBe(400)
  for (let i = 0; i < 101; i++) store.sendGroupMessage(room.id, 'Newer task ' + i, 'task-' + i)
  expect((await value(get(g(room.id)))).runs.some((run: { id: string }) => run.id === original.runs[0].id)).toBe(false)
  const action = '/run-controls/' + original.runs[0].id + '/cancel'
  expect((await post(g(other.id) + action, {})).status).toBe(400)
  await value(post(g(room.id) + action, {}))
  expect(store.getRun(original.runs[0].id).status).toBe('cancelled')
})

test('archiving and queueing preserve the room and side-thread lifecycle', async () => {
  const a = pod('Alpha'), b = pod('Beta')
  const room = store.createGroup({ name: 'Studio', botIds: [a.id, b.id] })
  const roomRun = store.sendGroupMessage(room.id, 'Room task', 'room-task', [a.id]).runs[0]!
  expect((await post(g(room.id) + '/archive', { archived: true })).status).toBe(400)
  expect(store.claim(a.id, 'fixture')?.id).toBe(roomRun.id)
  store.finish(roomRun.id, 'fixture', 'failed', '', 'Fixture failure')
  store.acknowledgeStop(roomRun.id, 'fixture')
  await value(post(g(room.id) + '/archive', { archived: true }))
  expect(() => store.retry(roomRun.id)).toThrow('Restore the room')
  expect(() => store.sendGroupMessage(room.id, 'New task', 'new-task')).toThrow('Restore the room')

  const side = await send(a.id, 'Side task', { sideThread: true, occurrenceId: 'side-task' })
  const archive = p(a.id) + '/conversations/' + side.conversationId + '/archive'
  expect(store.claim(a.id, 'fixture')?.id).toBe(side.id)
  store.finish(side.id, 'fixture', 'failed', '', 'Fixture failure')
  store.acknowledgeStop(side.id, 'fixture')
  await value(post(archive, { archived: true }))
  expect((await send(a.id, 'Side task', { conversationId: side.conversationId, occurrenceId: 'side-task' })).id).toBe(side.id)
  expect((await post(p(a.id) + '/messages', { message: 'New task', conversationId: side.conversationId, occurrenceId: 'new-thread-work' })).status).toBe(400)
  expect(() => store.retry(side.id)).toThrow('Restore the conversation')
  await value(post(archive, { archived: false }))
  store.retry(side.id)
  expect(store.getRun(side.id).status).toBe('queued')
  expect((await post(archive, { archived: true })).status).toBe(400)
})

test('an attachment uploaded before the main thread exists can follow the first message from another tab', async () => {
  const bot = pod('Alpha'), path = p(bot.id)
  const draft = await value(raw(path + '/files?name=draft.bin', bytes))
  const main = await send(bot.id, 'Message from another tab', { main: true })
  const side = await send(bot.id, 'Side task', { sideThread: true })
  expect((await post(path + '/messages', {
    message: 'Do not move this draft to a side thread', occurrenceId: 'side-draft',
    conversationId: side.conversationId, main: true, attachments: [draft.id],
  })).status).toBe(400)
  const run = await send(bot.id, 'Attach the draft', {
    main: true, conversationId: main.conversationId, attachments: [draft.id],
  })
  expect(run.conversationId).toBe(main.conversationId)
  const attachment = await get(path + '/files/' + encodeURIComponent(draft.id) + '?thread=' + main.conversationId)
  expect(new Uint8Array(await attachment.arrayBuffer())).toEqual(bytes)
})

test('large images remain downloadable without embedding them in model context', async () => {
  const bot = pod('Alpha'), path = p(bot.id)
  const signature = [137, 80, 78, 71, 13, 10, 26, 10]
  const large = new Uint8Array(3 * 1024 * 1024)
  large.set(signature)
  const largeFile = await value(raw(path + '/files?name=large.png', large, 'image/png'))
  const smallFile = await value(raw(path + '/files?name=small.png', new Uint8Array(signature), 'image/png'))
  const run = await send(bot.id, 'Review two images', { main: true, attachments: [largeFile.id, smallFile.id] })
  const context = store.chat.context(store.getRun(run.id))
  expect(context.images.map(image => image.data)).toEqual([Buffer.from(signature).toString('base64')])
  expect(context.text).toContain(largeFile.id)
  expect(context.text).toContain('Image kept as an attachment')
  const download = await get(path + '/files/' + encodeURIComponent(largeFile.id) + '?thread=' + run.conversationId)
  expect((await download.arrayBuffer()).byteLength).toBe(large.length)
})

test('binary and text attachments, links and reactions survive restart and remain in their own thread', async () => {
  const a = pod('Alpha'),
    b = pod('Beta')
  const file = await value(raw(p(a.id) + '/files?name=sample.bin', bytes))
  const first = await send(a.id, 'Review the file', { main: true, attachments: [file.id] })
  const target = first.conversationId,
    mid = first.id + '-prompt',
    direct = p(a.id) + '/conversations/' + target + '/runs'
  const download = (id: string, thread: string) =>
    p(id) + '/files/' + encodeURIComponent(file.id) + '?thread=' + thread
  const attachment = await get(download(a.id, target))
  expect(new Uint8Array(await attachment.arrayBuffer())).toEqual(bytes)
  expect(attachment.headers.get('content-disposition')).toContain('attachment;')
  expect((await get(download(b.id, target))).status).toBe(400)
  const other = await send(a.id, 'Separate task', { sideThread: true })
  expect((await get(download(a.id, other.conversationId))).status).toBe(400)
  expect((await fetch(server.url + download(a.id, target))).status).toBe(401)
  const uploadPath = p(a.id) + '/files?thread=' + target + '&name=notes.txt'
  const draft = await value(
    raw(uploadPath, new TextEncoder().encode('Text from the attachment.'), 'text/plain'),
  )
  const bad = { message: 'Wrong thread', occurrenceId: 'bad', conversationId: other.conversationId }
  const before = store.listRuns(a.id).length
  expect((await post(p(a.id) + '/messages', { ...bad, attachments: [draft.id] })).status).toBe(400)
  expect((await post(p(a.id) + '/messages', { ...bad, replyToMessageId: mid })).status).toBe(400)
  expect(store.listRuns(a.id)).toHaveLength(before)
  const payload = {
    message: 'Linked answer',
    occurrenceId: 'linked',
    conversationId: target,
    attachments: [draft.id],
    replyToMessageId: mid,
  }
  const reply = await value(post(p(a.id) + '/messages', payload))
  expect((await value(post(p(a.id) + '/messages', payload))).id).toBe(reply.id)
  expect((await post(p(a.id) + '/messages', { ...payload, attachments: [] })).status).toBe(400)
  expect(store.chat.context(store.getRun(reply.id)).text).toContain('Text from the attachment.')
  expect(store.chat.context(store.getRun(reply.id)).text).toContain('Review the file')
  expect(store.chat.readChunk(store.getRun(first.id), file.id, 0).data).toBe(
    Buffer.from(bytes).toString('base64'),
  )
  expect(() => store.chat.readChunk(store.getRun(other.id), file.id, 0)).toThrow()
  expect(
    (await post(p(a.id) + '/reactions?thread=' + other.conversationId, { emoji: '👍', messageId: mid }))
      .status,
  ).toBe(400)
  await value(post(p(a.id) + '/reactions?thread=' + target, { emoji: '👍', messageId: mid }))
  restart()
  const page = await value(get(direct))
  expect(page.metadata[mid]).toMatchObject({
    reaction: '👍',
    attachments: [{ id: file.id, name: 'sample.bin' }],
  })
  expect(page.references[mid].text).toBe('Review the file')
  expect(page.metadata[reply.id + '-prompt'].replyToMessageId).toBe(mid)
  expect((await value(get('/api/workspace/files?query=sample'))).results[0]).toMatchObject({
    botId: a.id,
    fileThread: target,
    threadId: null,
  })
  expect((await value(get('/api/workspace/messages?query=Separate'))).results[0].taskId).toBe(
    other.conversationId,
  )
  expect((await value(get('/api/workspace/messages?query=Separate&bot=' + b.id))).total).toBe(0)
  expect(
    (await post(p(a.id) + '/files/' + encodeURIComponent(file.id) + '/discard?thread=' + target, {})).ok,
  ).toBe(true)
  expect((await get(download(a.id, target))).status).toBe(200)
})

test('open and archived threads share a stable cursor across workspace pages', async () => {
  const a = pod('Threads')
  const ids = Array.from({ length: 65 }, (_, i) => store.createConversation(a.id, 'Thread ' + i).id)
  store.store.run('UPDATE bot_instances SET main_thread=? WHERE id=?', ids[0], a.id)
  for (const id of ids.filter((_, i) => i > 0 && i % 2 === 0))
    store.store.run('UPDATE bot_conversations SET archived_at=updated_at WHERE id=?', id)
  const all = p(a.id) + '/threads?includeClosed=1'
  const first = await value(get(all)),
    last = first.tasks.at(-1).thread
  expect(first.hasMore).toBe(true)
  const next = await value(get(all + '&before=' + encodeURIComponent(last.updatedAt) + '&id=' + last.id))
  expect(next.hasMore).toBe(false)
  expect([...first.tasks, ...next.tasks].map((t) => t.thread.id).sort()).toEqual(ids.slice(1).sort())
})

test('room leads, artifacts, messages, reactions, drafts and search stay inside each room', async () => {
  const a = pod('Alpha'),
    b = pod('Beta'),
    c = pod('Gamma')
  const room = await value(
    post('/api/groups', {
      name: 'Studio',
      title: 'Studio title',
      instructions: 'Check receipts.',
      leadAgentId: b.id,
      botIds: [a.id, b.id],
    }),
  )
  const outside = store.createGroup({ name: 'Elsewhere', botIds: [a.id, c.id] })
  expect(room.shareBrowser).toBe(false)
  const icon = { name: 'rocket', hue: 45 }
  await value(post(g(room.id) + '/settings', { name: 'Studio', botIds: [a.id, b.id], icon }))
  expect(await value(post(g(room.id) + '/settings', { name: 'Studio', botIds: [a.name, b.name] }))).toMatchObject(
    {
      icon,
      leadAgentId: b.id,
      title: 'Studio title',
      instructions: 'Check receipts.',
    },
  )
  const path = g(room.id),
    file = await value(raw(path + '/files?name=studio.bin', bytes))
  const sent = await value(
    post(path + '/messages', { messageId: 'm1', message: 'Room evidence', attachments: [file.id] }),
  )
  expect(sent.runs.map((r: any) => r.botId)).toEqual([b.id])
  expect(store.chat.readChunk(store.getRun(sent.runs[0].id), file.id, 1).data).toBe(
    Buffer.from(bytes.slice(1)).toString('base64'),
  )
  expect((await get(g(outside.id) + '/files/' + file.id)).status).toBe(400)
  expect(
    (
      await post(g(outside.id) + '/messages', {
        messageId: 'foreign',
        message: 'reference',
        replyToMessageId: sent.message.id,
      })
    ).status,
  ).toBe(400)
  await value(
    post(path + '/messages', { messageId: 'm2', message: 'Answer', replyToMessageId: sent.message.id }),
  )
  await value(post(path + '/reactions', { messageId: sent.message.id, emoji: '🎉' }))
  const info = await value(get(path))
  expect(info.group).toMatchObject({ activeTasks: 2, lastMessage: { content: 'Answer' } })
  const preview = (await value(get('/api/groups?preview=1'))).groups.find((g: any) => g.id === room.id)
  expect(preview.lastMessage.id).toBe(info.group.lastMessage.id)
  expect(preview.activeTasks).toBe(2)
  expect((await value(get(p(b.id) + '/workspace'))).runs).toEqual([])
  const roomRuns = (await value(get(path + '/run-controls'))).runs
  expect(roomRuns.map((r: any) => r.prompt)).toEqual(['Answer', 'Room evidence'])
  const transcriptPath = '/run-controls/' + sent.runs[0].id + '/transcript'
  expect((await value(get(path + transcriptPath))).messages.map((m: any) => m.content)).toEqual([
    'Room evidence',
  ])
  expect((await get(g(outside.id) + transcriptPath)).status).toBe(400)
  expect(info.metadata[sent.message.id].reaction).toBe('🎉')
  expect(info.references[sent.message.id].text).toBe('Room evidence')
  expect((await value(get(p(b.id) + '/queue'))).runs).toEqual([])
  expect((await value(get('/api/workspace/agents'))).find((pod: any) => pod.id === b.id).latestRun).toBeNull()
  const settings = {
    name: 'Studio',
    title: 'Updated',
    instructions: 'Review files.',
    leadAgentId: b.id,
    botIds: [a.id, b.id],
  }
  expect((await post(path + '/settings', { ...settings, shareBrowser: true })).status).toBe(400)
  expect((await value(post(path + '/settings', settings))).shareBrowser).toBe(false)
  expect((await value(get(path + '/search?query=Studio'))).files).toHaveLength(1)
  expect((await value(get('/api/workspace/files?query=Studio'))).results).toHaveLength(0)
  expect((await value(get('/api/workspace/messages?query=evidence'))).total).toBe(0)
  const artifact = path + '/artifacts/report.md'
  await value(post(artifact, { version: 0, content: 'Draft' }))
  await value(post(artifact, { version: 1, content: 'Reviewed' }))
  expect((await post(artifact, { version: 1, content: 'Stale' })).status).toBe(400)
  restart()
  expect(await value(get(artifact))).toMatchObject({ version: 2, content: 'Reviewed' })
  expect((await get(g(outside.id) + '/artifacts/report.md')).status).toBe(400)
  expect((await post(artifact + '/remove', { version: 1 })).status).toBe(400)
  await value(post(artifact + '/remove', { version: 2 }))
  expect((await get(artifact)).status).toBe(400)
  const replacement = await value(post(artifact, { version: 0, content: 'Replacement' }))
  expect(replacement.version).toBeGreaterThan(2)
  expect((await post(artifact, { version: 1, content: 'Stale editor' })).status).toBe(400)
  expect((await post(artifact + '/remove', { version: 2 })).status).toBe(400)
  for (const r of store.listRuns(b.id).filter((r) => r.groupId === room.id && r.status === 'queued'))
    store.cancel(r.id)
  expect(store.updateGroupMembers(room.id, [a.id, c.id]).leadAgentId).toBeNull()
})

test('copies carry configuration without conversations; organization and unread state persist', async () => {
  const a = pod('Alpha'),
    b = pod('Beta'),
    path = p(a.id)
  const pic = Uint8Array.from(
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jB1sAAAAASUVORK5CYII=',
      'base64',
    ),
  )
  await value(raw(path + '/avatar', pic, 'image/png'))
  expect((await raw(path + '/avatar', new TextEncoder().encode('<svg/>'), 'image/png')).status).toBe(400)
  const run = await send(a.id, 'Private work', { main: true })
  store.claim(a.id, 'fixture')
  store.finish(run.id, 'fixture', 'completed', 'Private result')
  await value(post(path + '/notes', { content: 'Only Alpha', source: 'operator' }))
  store.setRetentionDays(a.id, 45)
  store.setEnabled(a.id, false)
  saveOperatorSettings(store, a.id, { checkInHours: 2, reviewModel: '', blockedTools: ['shell'] })
  saveOperatorSettings(store, a.id, { revision: 1, checkInHours: 2, reviewModel: '', blockedTools: ['shell'] })
  const copy = await value(post(path + '/duplicate', {})),
    copyPath = p(copy.id)
  expect(copy).toMatchObject({ retentionDays: 45, enabled: false })
  expect(copy.name).toBe('Alpha copy')
  expect(copy.id).not.toBe(a.id)
  expect(operatorSettings(store, copy.id)).toMatchObject({ revision: 1, checkInHours: 2, blockedTools: ['shell'] })
  const longName = pod('𐐀'.repeat(40))
  expect(store.duplicateBot(longName.id).name).toBe('𐐀'.repeat(37) + ' copy')
  expect(store.duplicateBot(longName.id).name).toBe('𐐀'.repeat(36) + ' copy 2')
  expect(new Uint8Array(await (await get(copyPath + '/avatar')).arrayBuffer())).toEqual(pic)
  expect((await value(get(copyPath + '/workspace'))).notes).toEqual([])
  expect((await value(get(copyPath + '/workspace'))).runs).toEqual([])
  const layout = await value(get('/api/workspace/sidebar')),
    section = crypto.randomUUID()
  const next = {
    ...layout,
    sections: [{ id: section, name: 'Review' }],
    order: [...layout.order, section],
    agentAssignments: { [b.id]: section },
  }
  await value(post('/api/workspace/sidebar', next))
  expect((await post('/api/workspace/sidebar', next)).status).toBe(400)
  await value(post(copyPath + '/hidden', { hidden: true }))
  const notices = await value(get(path + '/notifications'))
  expect((await post(path + '/notifications?before=0', { muted: true })).status).toBe(400)
  expect((await value(get(path + '/notifications'))).muted).toBe(notices.muted)
  expect(notices.events.some((event: any) => event.type === 'BotRunFinished')).toBe(true)
  await value(post(path + '/notifications', { through: notices.events[0].seq }))
  await value(post(path + '/notifications', { muted: true }))
  restart()
  expect((await value(get('/api/workspace/sidebar'))).agentAssignments[b.id]).toBe(section)
  expect((await value(get('/api/workspace/hidden'))).agents[0].agentId).toBe(copy.id)
  expect(await value(get(path + '/notifications'))).toMatchObject({
    through: notices.events[0].seq,
    muted: 1,
  })
  expect((await value(get('/api/workspace/unread'))).some((r: any) => r.botId === a.id)).toBe(false)
  expect((await value(get(path + '/activity'))).events.length).toBeGreaterThan(0)
  const copyDetails = await value(get(copyPath + '/activity'))
  expect(copyDetails.events.some((r: any) => r.runId === run.id)).toBe(false)
})

test('usage keeps missing, partial and measured zero distinct; archived threads can be restored after restart', async () => {
  const a = pod('Alpha'),
    path = p(a.id)
  const main = await send(a.id, 'Older run', { main: true }),
    side = await send(a.id, 'Side work', { sideThread: true })
  const empty = await value(get(path + '/usage'))
  expect(empty).toMatchObject({ tokens: null, cost: null, turns: 0, reportingRuns: 0 })
  store.store.run(
    'INSERT INTO pod_turn_usage VALUES(?,?,?,?,?,?)',
    side.id,
    'one',
    0,
    'measured',
    null,
    'unavailable',
  )
  store.store.run(
    'INSERT INTO pod_turn_usage VALUES(?,?,?,?,?,?)',
    side.id,
    'two',
    12,
    'partial',
    0,
    'measured',
  )
  const stats = await value(get(path + '/usage'))
  expect(stats).toMatchObject({
    tokens: 12,
    cost: 0,
    turns: 2,
    reportingRuns: 1,
    tokenReports: 2,
    costReports: 1,
    incompleteTokens: 1,
    incompleteCost: 1,
  })
  const archive = path + '/conversations/' + side.conversationId + '/archive'
  expect((await post(archive, { archived: true })).status).toBe(400)
  store.cancel(side.id)
  await value(post(archive, { archived: true }))
  expect(
    (await post(path + '/conversations/' + main.conversationId + '/archive', { archived: true })).status,
  ).toBe(400)
  restart()
  expect((await value(get(path + '/threads'))).tasks.map((v: any) => v.thread.id)).not.toContain(
    side.conversationId,
  )
  expect((await value(get(path + '/threads?archived=1'))).tasks[0].thread.id).toBe(side.conversationId)
  await value(post(archive, { archived: false }))
  expect((await value(get(path + '/threads'))).tasks[0].thread.id).toBe(side.conversationId)
})
