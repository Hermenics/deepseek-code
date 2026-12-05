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

export function podsRuntime(_accountId, events) {
  const decisions = new Map()
  const threads = new Map()
  const reads = new Map()
  const profileUpdates = new Map()
  const channels = podChannels(api, (channelId, revision) => events.event(host.hostId, {type:'channels-changed', channelId, revision}))
  let selected = null
  let watchedTask, lastMain, lastTask
  let timer, checking = false
  let profile = null
  const summary = bot => ({
    id: bot.id, name: bot.name, title: bot.title ?? bot.instructions.split('\n')[0], description: bot.instructions,
    provider: 'deepseek', model: profile?.model || 'deepseek', reasoningEffort: 'medium',
    notifications: true, threadId: bot.latestRun?.conversationId || null, workspacePath: bot.projectRoot,
    preview: bot.latestRun?.output || bot.latestRun?.prompt || '', updatedAt: bot.latestRun?.updatedAt || bot.updatedAt,
    avatarSeed: bot.openbotAvatar?.seed || bot.id, avatarHue: bot.openbotAvatar?.hue ?? null, avatarColor: bot.openbotAvatar?.color || bot.appearance?.bodyColor || null, avatarUrl: null,
  })
  const listAgents = async () => (await api('/api/pods')).bots.map(summary)
  async function refreshRoster() {
    events.event(host.hostId, {type:'agents-changed', agents:await listAgents()})
  }
  async function conversation(agentId, before, taskId) {
    const data = await api(agentPath(agentId))
    const threadId = taskId ?? threads.get(agentId) ?? data.conversations.find(t => !t.deleting)?.id ?? null
    if (!taskId) threads.set(agentId, threadId)
    const runs = data.runs.filter(run => run.conversationId === threadId && !run.groupId)
    for (const item of data.decisions) {
      const job = runs.find(run => run.id === item.runId)
      if (!job || item.status !== 'pending' || decisions.has(item.id)) continue
      const meta = {requestId:item.id, agentId, threadId, turnId:job.id}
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
    const messages = []
    for (const run of runs) {
      messages.push({id: run.id + '-prompt', turnId:run.id, author:'user', text:run.prompt, createdAt:run.createdAt, status:'completed'})
      for (const item of data.guidance.filter(item => item.runId === run.id))
        messages.push({id:item.id, turnId:run.id, author:'user', text:item.content, createdAt:item.createdAt, status:'completed'})
      if (run.output || run.error) messages.push({id:run.id + '-reply', turnId:run.id, author:'assistant',
        text: [run.output, run.error].filter(Boolean).join('\n'), createdAt:run.updatedAt,
        status:run.status === 'failed' ? 'failed' : busy(run) ? 'streaming' : 'completed'})
    }
    messages.sort((a,b) => a.createdAt.localeCompare(b.createdAt))
    return {agentId, threadId, revision: Date.parse(messages.at(-1)?.createdAt || data.bot.updatedAt), activeTurnId:runs.find(busy)?.id || null,
      messages, references:{}, pageInfo:{hasOlder:false,olderCursor:null}, readState:reads.get(agentId) || emptyRead}
  }
  async function poll() {
    if (checking || document.hidden) return
    checking = true
    const id = selected
    try {
      await channels.refresh()
      if (!id || selected !== id) return
      const page = await conversation(id)
      const main = JSON.stringify([id, page.threadId, page.revision, page.activeTurnId, page.messages.length])
      if (selected === id && main !== lastMain) {
        lastMain = main
        events.event(host.hostId, {type:'conversation-page', page})
      }
      const taskId = watchedTask
      if (!taskId || selected !== id) return
      const snapshot = await conversation(id, undefined, taskId)
      const version = JSON.stringify([taskId, snapshot.revision, snapshot.activeTurnId, snapshot.messages.length])
      if (selected === id && watchedTask === taskId && version !== lastTask) {
        lastTask = version
        events.event(host.hostId, {type:'agent-task-conversation', taskId, snapshot})
      }
    } catch (error) { if (error.status !== 401) console.warn('Could not refresh the Pod conversation', error.message) }
    finally { checking = false }
  }
  async function send(id, text, attachments, reply, key = crypto.randomUUID()) {
    if (attachments.length || reply) throw new Error('Send a plain text message to this Pod.')
    const conversationId = threads.get(id)
    const run = await api(agentPath(id) + '/messages', { message:text, occurrenceId:key, ...(conversationId ? {conversationId} : {}) })
    threads.set(id, run.conversationId)
    return run.id + '-prompt'
  }
  async function decide(requestId, answer) {
    const item = decisions.get(requestId)
    if (!item) throw new Error('This review has expired. Refresh the conversation.')
    await api('/api/decisions/'+encodeURIComponent(requestId),{fingerprint:item.fingerprint,answer})
    decisions.delete(requestId)
  }
  const unsupported = async () => { throw new Error('This action is unavailable on the local Pods server.') }
  const stop = () => { clearInterval(timer); selected = null }
  return {
    channels,
    async podsThreadRequest(_method, path, decode, input) {
      const base = agentPath(input.agentId)
      const data = await api(base)
      const asTask = thread => {
        const latest = data.runs.find(run => run.conversationId === thread.id)
        const active = latest && busy(latest)
        return {id:thread.id, agentId:input.agentId,threadId:thread.id,origin:'user',title:thread.title,
          state:active ? 'running' : 'idle',outcome:null,hold:null,activeTurnId:active ? latest.id : null,
          progress:null,error:null,queuedMessages:[],createdAt:thread.createdAt,updatedAt:thread.updatedAt,closedAt:null}
      }
      switch (path) {
        case '/v1/agent-tasks/list': return decode({agentId:input.agentId, tasks:data.conversations.filter(t=>t.id!==threads.get(input.agentId) && !t.deleting).map(asTask),limit:16})
        case '/v1/agent-tasks/read': {
          if (selected === input.agentId) watchedTask = input.taskId
          return decode(await conversation(input.agentId, undefined, input.taskId))
        }
        case '/v1/agent-tasks/start': {
          const run = await api(base+'/messages',{message:input.text,occurrenceId:input.clientMessageId || crypto.randomUUID()})
          const thread = (await api(base)).conversations.find(t=>t.id===run.conversationId)
          return decode(asTask(thread))
        }
        case '/v1/agent-tasks/send': {
          const run = await api(base+'/messages',{message:input.text,occurrenceId:input.clientMessageId || crypto.randomUUID(),conversationId:input.taskId})
          return decode({messageId:run.id+'-prompt',deliveries:[{id:run.id,recipientAgentId:input.agentId,status:run.status,position:null}]})
        }
        case '/v1/agent-tasks/stop': {
          const job = data.runs.find(r=>r.conversationId===input.taskId && busy(r))
          if (job) await api('/api/runs/'+encodeURIComponent(job.id)+'/cancel',{})
          return decode(undefined)
        }
        default: return unsupported()
      }
    },
    listHosts: async () => [host], currentMemberId: async () => 'local',
    connect: async () => {
      const config = await api('/api/settings/provider-profiles')
      profile = config.profiles.find(item => item.id === config.activeProfileId)
      clearInterval(timer); timer = setInterval(poll, 2200)
      return ['agent-create-model', 'channel-chats-v1', 'agent-tasks-v1']
    },
    disconnect: async () => stop(), dispose: async () => stop(),
    listAgents,
    status: async () => ({phase:'ready',cliVersion:null,auth:{kind:'unknown'},capabilities:{chat:'ready',browser:'unavailable',computerUse:'unavailable'},message:null,fullAccess:true}),
    models: async () => profile ? [{id:profile.model || profile.id, provider:'deepseek',name:profile.model || profile.name, description:profile.name, defaultReasoningEffort:'medium', supportedReasoningEfforts:['medium']}] : [],
    focusSync: id => {
      if (selected !== id) { selected = id; watchedTask = null; lastMain = lastTask = null }
    }, conversation, send,
    queue: async agentId => {
      const {runs} = await api(agentPath(agentId))
      return {agentId, deliveries:runs.filter(run=>run.status==='queued').map((run,index)=>({
        id:run.id,messageId:run.id+'-prompt',recipientAgentId:agentId,sender:{kind:'user'},text:run.prompt,
        attachments:[],replyToMessageId:null,status:'queued',position:index+1,turnId:null,error:null,createdAt:run.createdAt}))}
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
    search: async (id, query) => {
      if (query.trim().length < 2) return {results:[],total:0,nextCursor:null}
      const hits = await api((id ? agentPath(id)+'/history' : '/api/history')+'?query='+encodeURIComponent(query.slice(0,128)))
      const results = hits.map(hit=>({agentId:id || hit.botId, message:{id:hit.runId+'-prompt',turnId:hit.runId,text:hit.promptExcerpt,createdAt:hit.createdAt,author:'user',status:'completed'}}))
      return {results,total:results.length,nextCursor:null}
    },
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
    upload:unsupported, react:unsupported, download:unsupported, duplicateAgent:unsupported,
    previewInvite:unsupported, acceptInvite:unsupported, leaveHost:unsupported, setAvatar:unsupported,
  }
}
