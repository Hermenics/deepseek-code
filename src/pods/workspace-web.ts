import { changeRoomInvite, listRoomInvites } from './guest-room.js'
import { changeSharedMemory, memoryProposals, reviewSharedMemory, searchSharedMemory, operatorSettings, saveOperatorSettings, OPERATOR_NOTICE_TYPES } from './operator-features.js'
import { changeIntegrationTrigger, changeIntegration, listIntegrations, readIntegration } from './integrations.js'
import type { BotStore } from './store.js'
import { pictureType, type ChatScope } from './workspace-chat.js'

type Body = Record<string, unknown>
const emptyLayout = { sections: [], order: ['people', 'unassigned'], agentAssignments: {}, agentOrder: [] }

function sidebar(store: BotStore) {
  const row = store.store.query<{ layout: string; revision: number }>(
    'SELECT layout,revision FROM pod_sidebar WHERE id=1',
  )[0]
  const layout = row ? JSON.parse(row.layout) : { ...emptyLayout }
  const ids = new Set(store.listBots().map((b) => b.id))
  layout.agentOrder = [...new Set([...layout.agentOrder.filter((id: string) => ids.has(id)), ...ids])]
  layout.agentAssignments = Object.fromEntries(
    Object.entries(layout.agentAssignments).filter(([id]) => ids.has(id)),
  )
  return { ...layout, revision: row?.revision ?? 0 }
}
function saveSidebar(store: BotStore, input: Body) {
  return store.store.db
    .transaction(() => {
      const current = sidebar(store)
      if (input.revision !== current.revision) throw new Error('The sidebar changed. Refresh before editing.')
      const { sections, order, agentAssignments, agentOrder } = input
      if (
        !Array.isArray(sections) ||
        sections.length > 256 ||
        !Array.isArray(order) ||
        !Array.isArray(agentOrder) ||
        !agentAssignments ||
        typeof agentAssignments !== 'object' ||
        Array.isArray(agentAssignments)
      )
        throw new Error('Invalid sidebar layout')
      if (
        !sections.every(
          (s) =>
            s &&
            typeof s.id === 'string' &&
            /^[a-f0-9-]{36}$/.test(s.id) &&
            typeof s.name === 'string' &&
            s.name.trim() &&
            s.name.length <= 100,
        )
      )
        throw new Error('Invalid section')
      const ids = new Set(sections.map((s) => s.id)),
        agents = new Set(store.listBots().map((b) => b.id))
      const complete = (values: unknown[], allowed: Set<string>) =>
        values.length === allowed.size &&
        new Set(values).size === allowed.size &&
        values.every((v) => typeof v === 'string' && allowed.has(v))
      if (
        ids.size !== sections.length ||
        !complete(order, new Set([...ids, 'people', 'unassigned'])) ||
        !complete(agentOrder, agents) ||
        Object.entries(agentAssignments).some(([id, section]) => !agents.has(id) || !ids.has(section))
      )
        throw new Error('Unknown or duplicate sidebar entry')
      const parents = new Map(sections.map((s) => [s.id, s.parentId]))
      for (const s of sections) {
        let parent = s.parentId
        for (let depth = 1; parent !== undefined; depth++) {
          if (depth >= 3 || !ids.has(parent) || parent === s.id) throw new Error('Invalid section parent')
          parent = parents.get(parent)
        }
      }
      store.store.run(
        'INSERT OR REPLACE INTO pod_sidebar(id,revision,layout) VALUES(1,?,?)',
        current.revision + 1,
        JSON.stringify({ sections, order, agentAssignments, agentOrder }),
      )
      return sidebar(store)
    })
    .immediate()
}

function workspaceRuns(store: BotStore, id: string, room: boolean) {
  const scope = room ? 'r.group_id=?' : 'r.bot_id=? AND r.group_id IS NULL'
  const prompt = room ? 'm.content' : 'r.prompt'
  return store.store.query(
    `SELECT r.id,substr(${prompt},1,200) prompt,r.status,r.created_at createdAt,r.owner IS NOT NULL hasOwner,
      (r.accepting_messages=1 AND r.owner IS NOT NULL AND r.lease_until>? AND r.status IN ('running','waiting')) acceptsGuidance,
      (r.status IN ('blocked','failed','cancelled') AND EXISTS (SELECT 1 FROM bot_actions a
        WHERE a.run_id=r.id AND a.read_only=0 AND a.checkpointed=0)) needsReconciliation
      FROM bot_runs r ${room ? 'LEFT JOIN bot_group_messages m ON m.group_id=r.group_id AND m.id=r.group_message_id' : ''}
      WHERE ${scope} AND r.retention_pending=0 AND r.source<>'conversation-deleted'
      ORDER BY r.created_at DESC,r.rowid DESC LIMIT 100`,
    Date.now(), id,
  )
}

export function workspaceUsage(store: BotStore, botId: string) {
  const scope = "bot_id=? AND retention_pending=0 AND source<>'conversation-deleted'"
  const statuses = store.store.query<{ status: string; count: number }>(
    `SELECT status,COUNT(*) count FROM bot_runs WHERE ${scope} GROUP BY status`,
    botId,
  )
  const measured = store.store.query(
    `SELECT COUNT(*) turns,SUM(tokens) tokens,SUM(cost) cost,
    COUNT(tokens) tokenReports,COUNT(cost) costReports,
    COUNT(CASE WHEN token_status<>'measured' THEN 1 END) incompleteTokens,
    COUNT(CASE WHEN cost_status<>'measured' THEN 1 END) incompleteCost,COUNT(DISTINCT run_id) reportingRuns
    FROM pod_turn_usage WHERE run_id IN (SELECT id FROM bot_runs WHERE ${scope})`,
    botId,
  )[0]
  return { statuses, ...measured }
}

export async function workspaceRoute(
  store: BotStore,
  request: Request,
  parts: string[],
  url: URL,
  body: (req: Request) => Promise<Body>,
  json: (data: unknown, status?: number) => Response,
): Promise<Response | undefined> {
  const get = request.method === 'GET',
    post = request.method === 'POST'
  const [, area, id, action, item, verb] = parts
  const db = store.store
  if (area === 'workspace' && parts.length === 3) {
    if (id === 'shared-memory' && (get || post)) {
      if (post) {
        const input = await body(request)
        if (Object.hasOwn(input, 'proposalId')) reviewSharedMemory(store, input.proposalId, input.accept)
        else changeSharedMemory(store, input)
      }
      const cursor = get ? Number(url.searchParams.get('cursor') ?? 0) : 0
      if (!Number.isSafeInteger(cursor) || cursor < 0) throw new Error('Invalid memory cursor')
      const results = await searchSharedMemory(store, get ? (url.searchParams.get('query') ?? '').slice(0, 128) : '', get && url.searchParams.get('semantic') === '1', request.signal, undefined, cursor)
      return json({ ...results, proposals: memoryProposals(store) })
    }
    if (id === 'agents' && get)
      return json(
        store.listBots().map((bot) => ({
          ...bot,
          latestRun:
            db.query(
              `SELECT substr(prompt,1,320) prompt,substr(output,1,320) output,updated_at updatedAt FROM bot_runs
        WHERE bot_id=? AND conversation_id IS ? AND group_id IS NULL AND retention_pending=0 AND source<>'conversation-deleted' ORDER BY rowid DESC LIMIT 1`,
              bot.id,
              bot.mainConversationId ?? null,
            )[0] ?? null,
        })),
      )
    if (id === 'sidebar' && get) return json(sidebar(store))
    if (id === 'sidebar' && post) return json(saveSidebar(store, await body(request)))
    if (id === 'hidden' && get)
      return json({
        agents: db.query(
          'SELECT id agentId,hidden_at hiddenAt FROM bot_instances WHERE hidden_at IS NOT NULL AND deleting=0',
        ),
      })
    if (id === 'routines' && get)
      return json(
        db.query(
          'SELECT r.id,r.bot_id agentId,b.name agentName,r.name,r.enabled FROM bot_routines r JOIN bot_instances b ON b.id=r.bot_id WHERE b.deleting=0 ORDER BY r.name',
        ),
      )
    if (id === 'unread' && get)
      return json(
        db.query(`SELECT b.id botId,count(*) count FROM events e JOIN bot_instances b ON b.id=e.session_id
      WHERE b.deleting=0 AND b.muted=0 AND e.event_seq>b.notice_cursor AND e.type IN (${OPERATOR_NOTICE_TYPES}) GROUP BY b.id`),
      )
    if (id === 'messages' && get) {
      const term = url.searchParams.get('query')?.trim(),
        offset = Number(url.searchParams.get('cursor') ?? 0),
        bot = url.searchParams.get('bot')
      if (!term || term.length < 2 || term.length > 128 || !Number.isSafeInteger(offset) || offset < 0)
        throw new Error('Invalid message search')
      const rows = db.query<{
        agentId: string
        taskId: string | null
        id: string
        turnId: string
        text: string
        createdAt: string
        author: string
        total: number
      }>(
        `WITH scoped AS (
        SELECT r.*,CASE WHEN r.conversation_id IS b.main_thread THEN NULL ELSE r.conversation_id END taskId FROM bot_runs r JOIN bot_instances b ON b.id=r.bot_id
        WHERE r.group_id IS NULL AND r.conversation_id IS NOT NULL AND r.retention_pending=0 AND b.deleting=0 AND r.source<>'conversation-deleted' AND (? IS NULL OR b.id=?)
      ), messages AS (
        SELECT bot_id agentId,taskId,id||'-prompt' id,id turnId,prompt text,created_at createdAt,'user' author FROM scoped
        UNION ALL SELECT bot_id,taskId,id||'-reply',id,trim(output||char(10)||coalesce(error,'')),updated_at,'assistant' FROM scoped
        UNION ALL SELECT r.bot_id,r.taskId,'guidance:'||m.id,r.id,m.content,m.created_at,'user' FROM scoped r JOIN bot_run_messages m ON m.run_id=r.id)
        SELECT agentId,taskId,id,turnId,substr(text,max(1,instr(lower(text),lower(?))-80),500) text,createdAt,author,count(*) OVER () total FROM messages
        WHERE instr(lower(text),lower(?))>0 ORDER BY createdAt DESC,id DESC LIMIT 31 OFFSET ?`,
        bot,
        bot,
        term,
        term,
        offset,
      )
      return json({
        results: rows.slice(0, 30).map(({ agentId, taskId, id, turnId, text, createdAt, author }) => ({
          agentId,
          ...(taskId ? { taskId } : {}),
          message: { id, turnId, text, createdAt, author, status: 'completed' },
        })),
        total: rows[0]?.total ?? 0,
        nextCursor: rows.length > 30 ? String(offset + 30) : null,
      })
    }
    if (id === 'files' && get) {
      const query = url.searchParams.get('query')?.trim(),
        offset = Number(url.searchParams.get('cursor') ?? 0)
      if (!query || query.length > 128 || !Number.isSafeInteger(offset) || offset < 0)
        throw new Error('Invalid file search')
      const hits = db.query<{
        id: string
        botId: string
        threadId: string | null
        fileThread: string | null
        messageId: string
        name: string
        size: number
        mime: string
        createdAt: string
      }>(
        `SELECT f.id,f.bot_id botId,f.thread_id fileThread,CASE WHEN f.thread_id IS b.main_thread THEN NULL ELSE f.thread_id END threadId,f.message_id messageId,f.name,length(f.bytes) size,f.mime,f.created_at createdAt FROM pod_files f
        JOIN bot_runs r ON r.id=(SELECT run_id FROM pod_chat_meta WHERE message_id=f.message_id) JOIN bot_instances b ON b.id=f.bot_id
        WHERE b.deleting=0 AND r.retention_pending=0 AND r.source<>'conversation-deleted' AND instr(lower(f.name),lower(?))>0 ORDER BY f.rowid DESC LIMIT 31 OFFSET ?`,
        query,
        offset,
      )
      return json({ results: hits.slice(0, 30), nextCursor: hits.length > 30 ? String(offset + 30) : null })
    }
  }
  if (!id || !['bots', 'groups'].includes(area!) || !action) return
  const isRoom = area === 'groups'
  const scope = (): ChatScope =>
    isRoom
      ? { group: store.getGroup(id).id, bot: null, thread: null }
      : { bot: store.getBot(id).id, group: null, thread: url.searchParams.get('thread') }
  if (action === 'files' && parts.length === 4 && post) {
    const owner = scope(),
      name = url.searchParams.get('name') ?? ''
    const bytes = new Uint8Array(await request.arrayBuffer())
    return json(store.chat.upload(owner, name, request.headers.get('content-type') ?? '', bytes), 201)
  }
  if (action === 'files' && item && parts.length === 5 && get) {
    const file = store.chat.file(scope(), item)
    return new Response(Buffer.from(file.bytes), {
      headers: {
        'content-type': file.mime,
        'content-disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(file.name),
        'content-security-policy': "default-src 'none'; sandbox",
        'x-pods-filename': encodeURIComponent(file.name),
      },
    })
  }
  if (action === 'files' && item && parts.length === 6 && verb === 'discard' && post) {
    store.chat.discard(scope(), item)
    return json({ ok: true })
  }
  if (action === 'reactions' && parts.length === 4 && post) {
    const owner = scope(),
      input = await body(request)
    if (typeof input.messageId !== 'string') throw new Error('A message is required')
    return json(store.chat.react(owner, input.messageId, input.emoji))
  }
  if (isRoom && action === 'run-controls' && get) {
    const group = store.getGroup(id)
    if (parts.length === 4) return json({ runs: workspaceRuns(store, group.id, true) })
    if (parts.length === 6 && item && verb === 'transcript') {
      const run = store.getRun(item)
      if (run.groupId !== group.id || run.retentionPending)
        throw new Error('Task does not belong to this room')
      return json({
        runId: run.id,
        messages: db.query(
          'SELECT id,sender,sender_bot_id botId,content,created_at createdAt FROM bot_group_messages WHERE group_id=? AND (id=? OR sender_run_id=?) ORDER BY sequence',
          group.id,
          run.groupMessageId,
          run.id,
        ),
      })
    }
  }
  if (isRoom && action === 'run-controls' && item && verb === 'cancel' && parts.length === 6 && post) {
    const group = store.getGroup(id), run = store.getRun(item)
    if (run.groupId !== group.id || run.retentionPending) throw new Error('Task does not belong to this room')
    store.cancel(run.id)
    return json({ ok: true })
  }
  if (isRoom && action === 'search' && get && parts.length === 4) {
    store.getGroup(id)
    const query = url.searchParams.get('query')?.trim()
    if (!query || query.length > 128) throw new Error('Invalid room search')
    return json({
      messages: db.query(
        'SELECT id,substr(content,max(1,instr(lower(content),lower(?))-80),500) content,created_at time FROM bot_group_messages WHERE group_id=? AND instr(lower(content),lower(?))>0 ORDER BY sequence DESC LIMIT 50',
        query,
        id,
        query,
      ),
      files: db.query(
        'SELECT id,name,length(bytes) size FROM pod_files WHERE group_id=? AND message_id IS NOT NULL AND instr(lower(name),lower(?))>0 ORDER BY rowid DESC LIMIT 50',
        id,
        query,
      ),
    })
  }
  if (isRoom && action === 'archive' && post && parts.length === 4) {
    const { archived } = await body(request)
    if (typeof archived !== 'boolean') throw new Error('Invalid archive setting')
    return json(db.db.transaction(() => {
      const group = store.getGroup(id)
      if (archived && db.query(
        "SELECT 1 FROM bot_runs WHERE group_id=? AND (owner IS NOT NULL OR status IN ('running','queued','waiting','blocked')) LIMIT 1",
        group.id,
      ).length) throw new Error('Finish room tasks before archiving')
      const time = new Date().toISOString()
      db.run('UPDATE bot_groups SET archived_at=?,updated_at=? WHERE id=?', archived ? time : null, time, group.id)
      return store.getGroup(group.id)
    }).immediate())
  }
  if (
    isRoom &&
    action === 'artifacts' &&
    item &&
    post &&
    (parts.length === 5 || (parts.length === 6 && verb === 'remove'))
  ) {
    store.getGroup(id)
    const input = await body(request)
    if (verb === 'remove') {
      if (
        !Number.isSafeInteger(input.version) ||
        !db.run(
          'DELETE FROM bot_group_artifacts WHERE group_id=? AND name=? AND version=?',
          id,
          item,
          input.version,
        )
      )
        throw new Error('Artifact changed. Reload before removing it.')
      return json({ removed: true })
    }
    if (typeof input.content !== 'string') throw new Error('Artifact content is required')
    return json(store.saveGroupArtifact(id, item, input.content, Number(input.version)))
  }
  if (isRoom && parts.length === 4 && action === 'guests') {
    const room = store.getGroup(id)
    if (get) return json({ invites: listRoomInvites(store, room.id) })
    if (post) return json(changeRoomInvite(store, room.id, await body(request)))
  }
  if (isRoom) return
  if (
    ![
      'duplicate',
      'hidden',
      'avatar',
      'usage',
      'activity',
      'notifications',
      'conversations',
      'workspace',
      'operator',
      'integrations',
      'threads',
      'queue',
    ].includes(action)
  )
    return
  const bot = store.getBot(id)
  if (parts.length === 4 && action === 'operator') {
    if (get) return json(operatorSettings(store, bot.id))
    if (post) return json(saveOperatorSettings(store, bot.id, await body(request)))
  }
  if (action === 'integrations') {
    if (parts.length === 4 && get) return json(listIntegrations(store, bot.id))
    if (parts.length === 4 && post) {
      changeIntegration(store, bot.id, await body(request))
      return json(listIntegrations(store, bot.id))
    }
    if (parts.length === 5 && item === 'trigger' && post) {
      changeIntegrationTrigger(store, bot.id, await body(request))
      return json(listIntegrations(store, bot.id))
    }
    if (parts.length === 5 && item === 'read' && post)
      return json(await readIntegration(store, bot.id, (await body(request)).provider, { signal: request.signal }))
  }
  if (parts.length === 4 && action === 'queue' && get) {
    const runs = db.query<{ id: string; prompt: string; createdAt: string }>(
      `SELECT id,prompt,created_at createdAt FROM bot_runs WHERE bot_id=? AND conversation_id IS ?
      AND group_id IS NULL AND retention_pending=0 AND status='queued' ORDER BY rowid`,
      bot.id,
      bot.mainConversationId ?? null,
    )
    return json({ runs, metadata: store.chat.metadata(runs.map((r) => r.id + '-prompt')) })
  }
  if (parts.length === 4 && action === 'threads' && get) {
    const archived = url.searchParams.get('archived') === '1',
      includeClosed = url.searchParams.get('includeClosed') === '1' && !archived,
      cursor = url.searchParams.get('before'),
      beforeId = url.searchParams.get('id')
    if ((cursor === null) !== (beforeId === null)) throw new Error('Invalid thread cursor')
    const threads = db.query<{
      id: string
      title: string
      createdAt: string
      updatedAt: string
      archivedAt: string | null
    }>(
      `SELECT c.id,c.title,c.created_at createdAt,c.updated_at updatedAt,c.archived_at archivedAt
      FROM bot_conversations c WHERE bot_id=? AND deleting=0 AND id IS NOT ? AND (? OR (archived_at IS NOT NULL)=?)
      AND NOT EXISTS(SELECT 1 FROM bot_runs r WHERE r.conversation_id=c.id AND r.retention_pending=1)
      AND (? IS NULL OR (c.updated_at,c.id)<(?,?)) ORDER BY c.updated_at DESC,c.id DESC LIMIT 51`,
      bot.id,
      bot.mainConversationId,
      Number(includeClosed),
      Number(archived),
      cursor,
      cursor,
      beforeId,
    )
    const tasks = threads.slice(0, 50).map((thread) => {
      const rows = db.query<{
        id: string
        status: string
        output: string
        error: string
        prompt: string
        createdAt: string
      }>(
        `SELECT id,conversation_id conversationId,status,substr(output,-500) output,substr(error,1,2000) error,substr(prompt,1,500) prompt,created_at createdAt
        FROM bot_runs WHERE conversation_id=? AND bot_id=? AND group_id IS NULL AND retention_pending=0
        AND (status IN ('running','waiting','queued') OR id=(SELECT id FROM bot_runs WHERE conversation_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1))
        ORDER BY created_at DESC,rowid DESC LIMIT 1001`,
        thread.id,
        bot.id,
        thread.id,
      )
      return { thread, runs: rows }
    })
    return json({ tasks, hasMore: threads.length > 50 })
  }
  if (parts.length === 4 && action === 'workspace' && get) {
    return json({
      bot,
      notes: store.notes(bot.id),
      procedures: store.procedures(bot.id),
      routines: store.routines(bot.id),
      runs: workspaceRuns(store, bot.id, false),
    })
  }
  if (parts.length === 4 && action === 'duplicate' && post) return json(store.duplicateBot(bot.id), 201)
  if (parts.length === 4 && action === 'hidden' && post) {
    const input = await body(request)
    if (typeof input.hidden !== 'boolean') throw new Error('Invalid hidden setting')
    db.run(
      'UPDATE bot_instances SET hidden_at=? WHERE id=?',
      input.hidden ? new Date().toISOString() : null,
      bot.id,
    )
    return json({
      agents: db.query(
        'SELECT id agentId,hidden_at hiddenAt FROM bot_instances WHERE hidden_at IS NOT NULL AND deleting=0',
      ),
    })
  }
  if (parts.length === 4 && action === 'avatar') {
    if (get) {
      const row = db.query<{ bytes: Uint8Array; mime: string }>(
        'SELECT bytes,mime FROM pod_avatars WHERE bot_id=?',
        bot.id,
      )[0]
      return row
        ? new Response(Buffer.from(row.bytes), {
            headers: { 'content-type': row.mime, 'content-security-policy': "default-src 'none'" },
          })
        : json({ error: 'Picture unavailable' }, 404)
    }
    if (post) {
      const bytes = new Uint8Array(await request.arrayBuffer()),
        mime = pictureType(bytes)
      if (
        bytes.length > 2 * 1024 * 1024 ||
        (bytes.length && !['image/png', 'image/jpeg', 'image/webp'].includes(mime ?? ''))
      )
        throw new Error('Choose a PNG, JPEG or WebP image up to 2 MiB')
      db.db
        .transaction(() => {
          if (bytes.length)
            db.run('INSERT OR REPLACE INTO pod_avatars(bot_id,bytes,mime) VALUES(?,?,?)', bot.id, bytes, mime)
          else db.run('DELETE FROM pod_avatars WHERE bot_id=?', bot.id)
          db.run(
            'UPDATE bot_instances SET avatar_revision=CASE WHEN ? THEN 0 ELSE max(avatar_revision+1,?) END WHERE id=?',
            Number(!bytes.length),
            Date.now(),
            bot.id,
          )
        })
        .immediate()
      return json({ ok: true })
    }
  }
  if (parts.length === 6 && action === 'conversations' && verb === 'archive' && post) {
    const { archived } = await body(request)
    if (typeof archived !== 'boolean') throw new Error('Choose a side thread')
    db.db.transaction(() => {
      if (store.getBot(bot.id).mainConversationId === item) throw new Error('Choose a side thread')
      if (archived && db.query(
        "SELECT 1 FROM bot_runs WHERE conversation_id=? AND bot_id=? AND (owner IS NOT NULL OR status IN ('queued','waiting','running','blocked')) LIMIT 1",
        item,
        bot.id,
      ).length) throw new Error('Finish the thread before archiving')
      const time = new Date().toISOString()
      if (!db.run('UPDATE bot_conversations SET archived_at=?,updated_at=? WHERE id=? AND bot_id=? AND deleting=0',
        archived ? time : null, time, item, bot.id)) throw new Error('Unknown thread')
    }).immediate()
    return json({ ok: true })
  }
  if (parts.length === 4 && action === 'usage' && get) return json(workspaceUsage(store, bot.id))
  if (parts.length === 4 && (action === 'activity' || action === 'notifications')) {
    const before = Number(url.searchParams.get('before') ?? Number.MAX_SAFE_INTEGER)
    if ((get || post && action === 'notifications') && (!Number.isSafeInteger(before) || before < 1))
      throw new Error('Invalid activity cursor')
    if (post && action === 'notifications') {
      const input = await body(request)
      if (typeof input.muted === 'boolean')
        db.run('UPDATE bot_instances SET muted=? WHERE id=?', Number(input.muted), bot.id)
      else if (Number.isSafeInteger(input.through) && Number(input.through) >= 0)
        db.run(
          'UPDATE bot_instances SET notice_cursor=max(notice_cursor,min(?,(SELECT coalesce(max(event_seq),0) FROM events WHERE session_id=?))) WHERE id=?',
          input.through,
          bot.id,
          bot.id,
        )
      else throw new Error('Invalid notification preference')
    }
    if (get || (post && action === 'notifications')) {
      const events = db.query(
        `SELECT event_seq seq,type,created_at time,json_extract(payload,'$.status') status,json_extract(payload,'$.runId') runId
        FROM events WHERE session_id=? AND event_seq<? ${action === 'notifications' ? `AND type IN (${OPERATOR_NOTICE_TYPES})` : ''} ORDER BY event_seq DESC LIMIT 51`,
        bot.id,
        before,
      )
      return json({
        events: events.slice(0, 50),
        hasMore: events.length > 50,
        ...db.query('SELECT notice_cursor through,muted FROM bot_instances WHERE id=?', bot.id)[0],
      })
    }
  }
}
