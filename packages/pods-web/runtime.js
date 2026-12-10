import { podChannels } from './channels'
// Transport for OpenBot's browser workspace. All operations use the Pods session cookie.
export async function api(path, body) {
  const response = await fetch(path, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  const data = await response.json()
  if (!response.ok) {
    const error = new Error(data.error || response.statusText)
    error.status = response.status
    if (response.status === 401) window.dispatchEvent(new Event('pods-session-ended'))
    throw error
  }
  return data
}

const host = { hostId: 'deepseek', name: 'DeepSeek Code', membershipId: 'local', role: 'owner', logoKey: null, devicePublicKey: '' }
const agentPath = id => '/api/pods/' + encodeURIComponent(id)
const busy = run => ['queued', 'running', 'waiting'].includes(run.status)
const emptyRead = { unreadCount: 0, firstUnreadMessageId: null, throughMessageId: null }

export function podsRuntime(accountId, events, applyLayout) {
  const memberId = 'local-user:' + accountId
  const decisions = new Map()
  const threads = new Map()
  const fileThreads = new Map()
  const reads = new Map()
  const profileUpdates = new Map()
  const channels = podChannels(api, (channelId, revision) => events.event(host.hostId, {type:'channels-changed', channelId, revision}), memberId)
  let selected = null
  let watchedTask, lastMain, lastTask
  let timer, checking = false, uploading
  let profile = null
  const summary = bot => ({
    id: bot.id, name: bot.name, title: bot.title ?? bot.instructions.split('\n')[0], description: bot.instructions,
    provider: 'deepseek', model: profile?.model || 'deepseek', reasoningEffort: 'medium',
    notifications: !bot.notificationsMuted, threadId: bot.mainConversationId ?? null, workspacePath: bot.projectRoot,
    preview: bot.latestRun?.output || bot.latestRun?.prompt || '', updatedAt: bot.latestRun?.updatedAt || bot.updatedAt,
    avatarSeed: bot.openbotAvatar?.seed || bot.id, avatarHue: bot.openbotAvatar?.hue ?? null, avatarColor: bot.openbotAvatar?.color || bot.appearance?.bodyColor || null, avatarUrl: bot.avatarRevision ? agentPath(bot.id)+'/avatar?v='+bot.avatarRevision : null,
  })
  const listAgents = async () => (await api('/api/workspace/agents')).map(summary)
  async function refreshRoster() {
    events.event(host.hostId, {type:'agents-changed', agents:await listAgents()})
  }
  async function conversation(agentId, before, taskId) {
    const data = await api(agentPath(agentId))
    const threadId = taskId ?? (data.bot.mainConversationId === undefined ? data.conversations.find(t=>!t.deleting && !t.archivedAt)?.id : data.bot.mainConversationId) ?? null
    if (!taskId) threads.set(agentId, threadId)
    const pagePath = agentPath(agentId) + '/conversations/' + encodeURIComponent(threadId ?? 'direct') + '/runs'
    const page = await api(pagePath + (before ? '?before=' + encodeURIComponent(before) : ''))
    for (const item of data.decisions) {
      if (item.status !== 'pending' || decisions.has(item.id)) continue
      if (item.groupId ? taskId : item.conversationId !== threadId) continue
      const meta = {requestId:item.id, agentId, threadId, turnId:item.runId}
      if (item.kind === 'permission') {
        const approval = {...meta, kind:'command', command:JSON.stringify(item.request, null, 2),
          cwd:data.bot.projectRoot, reason:item.request.riskDescription || item.request.message || null, grantRoot:null, permissions:null}
        decisions.set(item.id,item)
        events.event(host.hostId, {type:'approval',approval})
      } else if (item.kind === 'question' && Array.isArray(item.request.questions)) {
        const questions = item.request.questions.map((q,index)=>({id:String(index),header:q.header || '',question:q.question,
          isSecret:false,multiSelect:!!q.multiSelect,options:q.options?.map(o=>({label:o.label,description:o.description || ''})) || null}))
        decisions.set(item.id,item)
        events.event(host.hostId,{...meta,type:'prompt',questions})
      }
    }
    for (const [id, previous] of decisions) {
      if (previous.botId !== agentId || data.decisions.some(d=>d.id===id && d.status==='pending')) continue
      decisions.delete(id)
      events.event(host.hostId,{type:'agent-input-resolved',agentId,requestId:id,kind:previous.kind==='question'?'prompt':'approval'})
    }
    const watch = taskId && watchedTask?.agentId === agentId && watchedTask.taskId === taskId ? watchedTask : null
    const signature = watch && JSON.stringify([page.revision, page.activeTurnId, page.olderCursor, page.guidance.at(-1)?.id, page.runs.length,page.metadata])
    if (watch?.snapshot && watch.signature === signature) return watch.snapshot
    // The standalone Threads view consumes full snapshots. Main chat requests its older pages on scroll.
    if (taskId) {
      while (page.olderCursor) {
        const older = await api(pagePath + '?before=' + encodeURIComponent(page.olderCursor))
        page.runs.push(...older.runs)
        page.guidance.push(...older.guidance)
        page.metadata = {...page.metadata,...older.metadata}; page.references = {...page.references,...older.references}
        page.olderCursor = older.olderCursor
      }
    }
    const messages = []
    for (const run of page.runs) {
      messages.push({id: run.id + '-prompt', turnId:run.id, author:'user', text:run.prompt, createdAt:run.createdAt, status:'completed'})
      for (const item of page.guidance.filter(item => item.runId === run.id))
        messages.push({id:'guidance:'+item.id, turnId:run.id, author:'user', text:item.content, createdAt:item.createdAt, status:'completed'})
      if (run.output || run.error) messages.push({id:run.id + '-reply', turnId:run.id, author:'assistant',
        text: [run.output, run.error].filter(Boolean).join('\n'), createdAt:run.updatedAt,
        status:run.status === 'failed' ? 'failed' : busy(run) ? 'streaming' : 'completed'})
    }
    for (const message of messages) {
      Object.assign(message,page.metadata?.[message.id]); for (const file of message.attachments ?? []) fileThreads.set(file.id,threadId)
    }
    messages.sort((a,b) => a.createdAt.localeCompare(b.createdAt))
    const snapshot = {agentId, threadId, revision: page.revision, activeTurnId:page.activeTurnId,
      messages, references:page.references ?? {}, pageInfo:{hasOlder:!!page.olderCursor,olderCursor:page.olderCursor}, readState:reads.get(agentId) || emptyRead}
    if (watch) { watch.signature = signature; watch.snapshot = snapshot }
    return snapshot
  }
  async function poll() {
    if (checking || document.hidden) return
    checking = true
    const id = selected
    try {
      await channels.refresh()
      await refreshNotices()
      if (id && selected === id) {
        const page = await conversation(id)
        const main = JSON.stringify([id, page.threadId, page.revision, page.activeTurnId, page.messages.length,page.messages.map(m=>m.reaction)])
        if (selected === id && main !== lastMain) {
          lastMain = main
          events.event(host.hostId, {type:'conversation-page', page})
        }
      }
      const watch = watchedTask
      if (!watch?.taskId) return
      const snapshot = await conversation(watch.agentId, undefined, watch.taskId)
      const version = JSON.stringify([snapshot.revision, snapshot.activeTurnId, snapshot.messages.length,snapshot.messages.map(m=>m.reaction)])
      if (watchedTask === watch && version !== lastTask) {
        lastTask = version
        events.event(host.hostId, {type:'agent-task-conversation', taskId:watch.taskId, snapshot})
      }
    } catch (error) { if (error.status !== 401) console.warn('Could not refresh the Pod conversation', error.message) }
    finally { checking = false }
  }
  async function send(id, text, attachments = [], reply, key = crypto.randomUUID()) {
    const conversationId = threads.get(id)
    const run = await api(agentPath(id) + '/messages', { message:text, occurrenceId:key, main:true, attachments,replyToMessageId:reply, ...(conversationId ? {conversationId} : {}) })
    threads.set(id, run.conversationId)
    return run.id + '-prompt'
  }
  async function decide(requestId, answer) {
    const item = decisions.get(requestId)
    if (!item) throw new Error('This review has expired. Refresh the conversation.')
    await api('/api/decisions/'+encodeURIComponent(requestId),{fingerprint:item.fingerprint,answer})
    decisions.delete(requestId)
  }
  const filePath = (id,action='') => {
    const [kind,owner,file] = id.split(':')
    if (!['g','p'].includes(kind) || !owner || !file) throw new Error('Invalid attachment')
    return '/api/'+(kind==='g'?'groups/':'pods/')+encodeURIComponent(owner)+'/files/'+encodeURIComponent(id)+action+(kind==='p' && fileThreads.get(id)?'?thread='+encodeURIComponent(fileThreads.get(id)):'')
  }
  async function checkedFetch(path, options) {
    const response = await fetch(path,options)
    if (!response.ok) {
      if (response.status===401) window.dispatchEvent(new Event('pods-session-ended'))
      throw new Error((await response.json().catch(()=>({}))).error || response.statusText)
    }
    return response
  }
  function upload(file, scope) {
    const room = scope ? scope.groupId : channels.current(), pod = scope ? scope.agentId : watchedTask?.agentId ?? selected
    if (!room && !pod) throw new Error('Select a conversation before attaching a file')
    if (file.size>8*1024*1024) throw new Error('Files must be 8 MiB or smaller')
    const thread = room ? null : scope ? (scope.threadId === undefined ? threads.get(pod) : scope.threadId) : watchedTask ? watchedTask.taskId : threads.get(pod)
    const path = room ? '/api/groups/'+encodeURIComponent(room) : agentPath(pod)
    const params = new URLSearchParams({name:file.name})
    if (thread) params.set('thread',thread)
    const controller = new AbortController()
    uploading = controller
    return checkedFetch(path+'/files?'+params,{method:'POST',body:file,signal:controller.signal})
      .then(r=>r.json()).then(file=>{if(!room)fileThreads.set(file.id,thread);return file}).finally(()=>{if (uploading===controller) uploading=null})
  }
  async function download(id) {
    const res = await checkedFetch(filePath(id))
    const blob = await res.blob()
    const base64 = await new Promise((resolve,reject)=>{
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result).split(',')[1])
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(blob)
    })
    return {name:decodeURIComponent(res.headers.get('x-pods-filename')),mimeType:blob.type,base64}
  }
  let notices = '', stopped = false
  async function refreshNotices() {
    const items = await api('/api/workspace/unread'), next = JSON.stringify(items)
    if (!stopped && next!==notices) {
      notices = next
      window.dispatchEvent(new CustomEvent('pods-notifications',{detail:items}))
    }
  }
  const unsupported = async () => { throw new Error('This action is unavailable on the local Pods server.') }
  const stop = () => { stopped=true; uploading?.abort(); clearInterval(timer); selected = null; watchedTask = null }
  return {
    channels,
    watchPodThread(agentId, taskId) {
      const watch = {agentId, taskId}
      watchedTask = watch
      lastTask = null
      return () => { if (watchedTask === watch) watchedTask = null }
    },
    async podsThreadRequest(_method, path, decode, input) {
      const base = agentPath(input.agentId)
      const asTask = (thread, runs) => {
        const candidates = runs.filter(run => run.conversationId === thread.id && !run.groupId)
        const active = candidates.find(run => ['running','waiting'].includes(run.status))
        const queued = candidates.filter(run=>run.status==='queued').reverse()
        const latest = candidates[0]
        return {id:thread.id, agentId:input.agentId,threadId:thread.id,origin:'user',title:thread.title,
          state:thread.archivedAt?'closed':active?'running':queued.length?'queued':'idle',outcome:latest?.status==='completed'?'completed':latest?.status==='failed'?'failed':['blocked','cancelled'].includes(latest?.status)?'interrupted':null,hold:null,activeTurnId:active?.id ?? null,
          progress:active?.output?.slice(-500) || active?.status || (queued.length?'queued':latest?.output?.slice(-500)) || null,error:latest?.error?.slice(0,2000) ?? null,queuedMessages:queued.map(r=>({deliveryId:r.id,text:r.prompt?.slice(0,500) ?? '',createdAt:r.createdAt})),createdAt:thread.createdAt,updatedAt:thread.updatedAt,closedAt:thread.archivedAt ?? null}
      }
      switch (path) {
        case '/v1/agent-tasks/list': case '/v1/agent-threads/list-archived': {
          const archived=path.endsWith('list-archived'), query=new URLSearchParams()
          if(archived) query.set('archived','1'); else query.set('includeClosed','1')
          if(input.before) { query.set('before',input.before.updatedAt);query.set('id',input.before.threadId) }
          const tasks=[]
          for (;;) {
            const page=await api(base+'/threads?'+query)
            tasks.push(...page.tasks.map(({thread,runs})=>asTask(thread,runs)))
            if (archived) return decode({tasks,hasMore:page.hasMore})
            const last=page.tasks.at(-1)?.thread
            if (!page.hasMore || !last) return decode({agentId:input.agentId,tasks,limit:1})
            query.set('before',last.updatedAt); query.set('id',last.id)
          }
        }
        case '/v1/agent-tasks/close': case '/v1/agent-tasks/reopen': {
          await api(base+'/conversations/'+encodeURIComponent(input.taskId)+'/archive',{archived:path.endsWith('/close')})
          return decode(undefined)
        }
        case '/v1/agent-tasks/read': {
          return decode(await conversation(input.agentId, undefined, input.taskId))
        }
        case '/v1/agent-threads/start-with-files': case '/v1/agent-tasks/start': {
          const run = await api(base+'/messages',{message:input.text,occurrenceId:input.clientMessageId || crypto.randomUUID(),attachments:input.attachmentDraftIds,sideThread:true})
          const refreshed = await api(base)
          const thread = refreshed.conversations.find(t=>t.id===run.conversationId)
          return decode(asTask(thread, refreshed.runs))
        }
        case '/v1/agent-threads/send-with-files': case '/v1/agent-threads/send-reply': case '/v1/agent-tasks/send': {
          const run = await api(base+'/messages',{message:input.text,occurrenceId:input.clientMessageId || crypto.randomUUID(),conversationId:input.taskId,attachments:input.attachmentDraftIds,replyToMessageId:input.replyToMessageId})
          return decode({messageId:run.id+'-prompt',deliveries:[{id:run.id,recipientAgentId:input.agentId,status:({waiting:'running',blocked:'interrupted'})[run.status] ?? run.status,position:null}]})
        }
        case '/v1/agent-tasks/stop': {
          const page = await api(base+'/conversations/'+encodeURIComponent(input.taskId)+'/runs')
          if (page.activeTurnId) await api('/api/runs/'+encodeURIComponent(page.activeTurnId)+'/cancel',{})
          return decode(undefined)
        }
        default: return unsupported()
      }
    },
    listHosts: async () => [host], currentMemberId: async () => memberId,
    connect: async () => {
      const config = await api('/api/settings/provider-profiles')
      profile = config.profiles.find(item => item.id === config.activeProfileId)
      stopped=false; void refreshNotices().catch(()=>{}); clearInterval(timer); timer = setInterval(poll, 2200)
      return ['agent-create-model', 'channel-chats-v1','channel-task-cancel-v1','agent-tasks-v1','agent-thread-files-v1','agent-thread-replies-v1','agent-archived-threads-v1','sidebar-folders-v1','thread-message-search-v1','agent-duplication','sidebar-layout','agent-hidden-v1','conversation-file-search-v1']
    },
    disconnect: async () => stop(), dispose: async () => stop(),
    listAgents,
    status: async () => ({phase:'ready',cliVersion:null,auth:{kind:'unknown'},capabilities:{chat:'ready',browser:'unavailable',computerUse:'unavailable'},message:null,fullAccess:true}),
    models: async () => profile ? [{id:profile.model || profile.id, provider:'deepseek',name:profile.model || profile.name, description:profile.name, defaultReasoningEffort:'medium', supportedReasoningEfforts:['medium']}] : [],
    focusSync: id => {
      if (selected !== id) { selected = id; lastMain = null }
    }, conversation, send,
    queue: async agentId => {
      const {runs,metadata} = await api(agentPath(agentId)+'/queue')
      return {agentId, deliveries:runs.map((run,index)=>({
        id:run.id,messageId:run.id+'-prompt',recipientAgentId:agentId,sender:{kind:'user'},text:run.prompt,
        attachments:metadata[run.id+'-prompt']?.attachments ?? [],replyToMessageId:metadata[run.id+'-prompt']?.replyToMessageId ?? null,status:'queued',position:index+1,turnId:null,error:null,createdAt:run.createdAt}))}
    },
    cancelQueued: input => api('/api/runs/'+encodeURIComponent(input.deliveryId)+'/cancel',{}),
    approve: input => decide(input.requestId, input.decision==='accept'?'once':'deny'),
    answer: input => {
      const item = decisions.get(input.requestId)
      if (!item || item.kind !== 'question') return unsupported()
      const answers = Object.fromEntries(item.request.questions.map((q,i)=>[String(i), q.multiSelect ? JSON.stringify(input.answers[String(i)] || []) : (input.answers[String(i)] || []).join(', ')]))
      return decide(input.requestId, answers)
    },
    stop: (_id, runId) => api('/api/runs/' + encodeURIComponent(runId) + '/cancel', {}),
    markRead: async (id, throughMessageId) => {
      const state = {...emptyRead, throughMessageId}; reads.set(id,state); return state
    },
    conversationReads: async () => Object.fromEntries(reads),
    search: async (id, query, cursor) => query.trim().length < 2 ? {results:[],total:0,nextCursor:null} :
      api('/api/workspace/messages?'+new URLSearchParams({query:query.slice(0,128),...(id?{bot:id}:{}),...(cursor?{cursor}:{})})),
    setTyping() {}, setWorkflowSpot() {}, browser: {},
    createAgent: async input => {
      const bot = await api('/api/pods', {name:input.name, instructions:input.description || input.name,
        projectRoot:(await api('/api/workspace')).projectRoot, openbotAvatar:{seed:input.avatarSeed,hue:input.avatarHue,color:input.avatarColor}})
      if (input.initialMessage) await send(bot.id, input.initialMessage, [], null)
      await refreshRoster()
      return summary(bot)
    },
    deleteAgent: async id => {
      const {bot} = await api(agentPath(id)); await api(agentPath(id) + '/delete', {confirmation:bot.name}); await refreshRoster()
    },
    updateAgent: async input => {
      const { agentId } = input
      const previous = profileUpdates.get(agentId) ?? Promise.resolve()
      const update = previous.catch(() => {}).then(() => api(agentPath(agentId) + '/profile', input))
      profileUpdates.set(agentId, update)
      try {
        await update
        if (profileUpdates.get(agentId) === update) await refreshRoster()
      } finally {
        if (profileUpdates.get(agentId) === update) profileUpdates.delete(agentId)
      }
    },
    upload, download, downloadPreview:download, cancelUpload:async()=>uploading?.abort(),
    discard:id=>api(filePath(id,'/discard'),{}),
    async react({agentId,taskId,messageId,emoji}) {
      const room = agentId.startsWith('room:'), id = room ? agentId.slice(5) : agentId
      const thread = taskId ?? threads.get(id)
      await api((room?'/api/groups/'+encodeURIComponent(id):agentPath(id))+'/reactions'+(!room && thread?'?thread='+encodeURIComponent(thread):''),{messageId,emoji})
      if (room) await channels.refresh()
      else if (taskId) {
        const snapshot=await conversation(id,undefined,taskId)
        events.event(host.hostId,{type:'agent-task-conversation',taskId,snapshot})
      } else { lastMain=null;lastTask=null;await poll() }
    },
    getSidebarLayout:()=>api('/api/workspace/sidebar'),
    async mutateSidebarLayout(action) {
      const current = await api('/api/workspace/sidebar')
      return api('/api/workspace/sidebar',{...applyLayout(current,action),revision:current.revision})
    },
    async duplicateAgent(id) {
      const copy = await api(agentPath(id)+'/duplicate',{})
      return {agent:summary(copy),layout:await api('/api/workspace/sidebar')}
    },
    listHiddenAgents:()=>api('/api/workspace/hidden'),
    setAgentHidden:({agentId,hidden})=>api(agentPath(agentId)+'/hidden',{hidden}),
    async searchFiles(query,cursor) {
      const data = await api('/api/workspace/files?'+new URLSearchParams({query,...(cursor?{cursor}:{})}))
      for (const file of data.results) fileThreads.set(file.id,file.fileThread)
      return {...data,results:data.results.map(f=>({agentId:f.botId,taskId:f.threadId,messageId:f.messageId,createdAt:f.createdAt,attachment:{id:f.id,name:f.name,size:f.size,mimeType:f.mime}}))}
    },
    async setAvatar(id,image) {
      await checkedFetch(agentPath(id)+'/avatar',{method:'POST',body:image?new Blob([image.bytes],{type:image.mimeType}):null})
      await refreshRoster()
    },
    agentAvatar:async(_id,url)=>url,
    previewInvite:unsupported, acceptInvite:unsupported, leaveHost:unsupported,
  }
}
