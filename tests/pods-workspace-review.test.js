import { afterEach, expect, test } from 'bun:test'
import { podsRuntime } from '../packages/pods-web/runtime.js'
import { podChannels } from '../packages/pods-web/channels.js'
import { BotStore } from '../src/pods/store.ts'

test('conversation pages keep older runs accessible and prefer the running turn to queued work', () => {
  const store = new BotStore({memory:true})
  try {
    const pod = store.createBot({name:'reader',projectRoot:process.cwd(),instructions:'Review the history.'})
    const thread = store.createConversation(pod.id)
    const enqueue = (id, key) => store.enqueue(pod.id, 'Review page ' + key, 'user', key, false, id)
    const first = enqueue(thread.id, 'first')
    expect(store.claim(pod.id, 'worker').id).toBe(first.id)
    for (let i=0;i<50;i++) enqueue(thread.id,'same-'+i)
    const other = store.createConversation(pod.id)
    for (let i=0;i<100;i++) enqueue(other.id,'other-'+i)
    const latest = store.conversationRunPage(pod.id, thread.id, null)
    expect(latest.activeTurnId).toBe(first.id)
    expect(latest.runs.length).toBe(50)
    const older = store.conversationRunPage(pod.id,thread.id,latest.olderCursor)
    expect(older.runs.map(run=>run.id)).toEqual([first.id])
    expect(older.olderCursor).toBeNull()
    expect(older.revision).toBe(latest.revision)
    expect(()=>store.conversationRunPage(pod.id,other.id,latest.olderCursor)).toThrow('cursor')
  } finally { store.close() }
})

test('native room settings preserve the lead, instructions and explicit browser choice', async () => {
  const calls = []
  const channels = podChannels(async (path,body)=>{
    calls.push({path,body})
    return {id:'room-1',...body,members:body.botIds.map(botId=>({botId}))}
  },()=>{})
  const draft = {members:[{agentId:'a'},{agentId:'b'}],name:'Lab',title:'Research',instructions:'Review notes.',leadAgentId:'a',browser:{kind:'members'}}
  const result = await channels.channelCommand({type:'save',channelId:'room-1',draft})
  expect(result).toMatchObject({title:'Research',instructions:'Review notes.',leadAgentId:'a'})
  expect(calls[0].path).toBe('/api/groups')
  expect(calls[0].body.shareBrowser).toBe(true)
  await channels.channelCommand({type:'save',channelId:'room-1',draft,update:true})
  expect(calls[1].body.shareBrowser).toBe(true)
  await channels.channelCommand({type:'save',channelId:'room-1',draft:{...draft,browser:{kind:'none'}},update:true})
  expect(calls[2].body.shareBrowser).toBe(false)
  await channels.channelCommand({type:'save',channelId:'room-1',draft:{...draft,browser:undefined}})
  expect(calls[3].body).not.toHaveProperty('shareBrowser')
})

const originalFetch = globalThis.fetch
afterEach(()=>{globalThis.fetch=originalFetch})
test('group approvals reach the owning Pod and a queued thread reports its actual state', async () => {
  const posted = [], events = []
  const thread = {id:'direct',updatedAt:'2026-01-01'}
  const data = {bot:{projectRoot:'/tmp'},conversations:[thread],runs:[],decisions:[
    {id:'approval',botId:'bot',runId:'group-run',groupId:'room',status:'pending',kind:'permission',request:{},fingerprint:'fingerprint'},
  ]}
  globalThis.fetch = async (url,opts) => {
    if (opts?.method === 'POST') posted.push([url,JSON.parse(opts.body)])
    if(url.endsWith('/messages')) {
      data.conversations.push({id:'thread',updatedAt:'2026-01-02'})
      data.runs.unshift({id:'queued',status:'queued',conversationId:'thread'})
      return Response.json({id:'queued',conversationId:'thread'})
    }
    if(url.includes('/conversations/')) return Response.json({runs:[],guidance:[],olderCursor:null,activeTurnId:null,revision:1})
    return Response.json(data)
  }
  const runtime = podsRuntime('local',{event:(_host,event)=>events.push(event)})
  const page = await runtime.conversation('bot')
  expect(page.messages).toEqual([])
  expect(events[0].approval).toMatchObject({requestId:'approval',agentId:'bot',threadId:'direct',turnId:'group-run'})
  await runtime.approve({requestId:'approval',decision:'accept'})
  expect(posted[0]).toEqual(['/api/decisions/approval',{answer:'once',fingerprint:'fingerprint'}])
  const started = await runtime.podsThreadRequest('POST','/v1/agent-tasks/start',x=>x,{agentId:'bot',text:'Start'})
  expect(started).toMatchObject({id:'thread',state:'queued',activeTurnId:null,progress:'queued'})
})
