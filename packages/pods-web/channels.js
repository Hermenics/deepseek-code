const groupPath = id => '/api/groups/' + encodeURIComponent(id)

function channel(group) {
  const last = group.lastMessage
  return { id:group.id, name:group.name, title:'', instructions:'', members:group.members.map(({botId}) => ({agentId:botId})),
    leadAgentId:null, archived:false, revision:Date.parse(group.updatedAt), createdAt:group.createdAt,
    browser:{kind:group.shareBrowser ? 'members' : 'none'}, unreadCount:0, activeTasks:0, lastMessage:last ? {authorName:last.sender === 'user' ? 'You' : group.members.find(m=>m.botId===last.botId)?.name || 'Pod',text:last.content,at:last.createdAt} : null }
}

export function podChannels(api, changed) {
  let focused, previous

  async function readChannel({channelId}) {
    const {group, messages, runs} = await api(groupPath(channelId))
    return { channel:channel(group), olderCursor:null, throughSequence:messages.at(-1)?.sequence ?? 0,
      messages:messages.map(item => ({
        id:item.id, channelId, sequence:item.sequence, taskId:item.runId, superseded:false,
        author:item.sender === 'user' ? {kind:'member',id:'local',name:'You'} :
          {kind:'agent',id:item.botId,name:group.members.find(member=>member.botId===item.botId)?.name || 'Pod'},
        message:{id:item.id,author:item.sender==='user'?'user':'assistant',text:item.content,createdAt:item.createdAt,status:'completed'},
      })),
      tasks:runs.map(run=>({ id:run.id,channelId,parentTaskId:null,rootTaskId:run.id,ownerAgentId:run.botId,
        requestMessageId:run.groupMessageId,instruction:messages.find(m=>m.id===run.groupMessageId)?.content || '',
        attachmentDraftIds:[],expectedResult:'',sourceMessageIds:[],dependencies:[],resources:[],
        state:run.status==='blocked'?'paused':run.status,revision:Date.parse(run.updatedAt),assignmentCount:run.attempt,error:run.error,
      })),
    }
  }
  return {
    focusSync(id) {
      if (id !== focused) { focused = id; previous = null }
    },
    async refresh() {
      const channelId = focused
      if (!channelId) return
      const page = await readChannel({channelId})
      if (focused !== channelId) return
      const revision = JSON.stringify([page.channel.revision, page.throughSequence, page.tasks.map(task => [task.id, task.state, task.revision])])
      if (revision !== previous) {
        previous = revision
        changed(channelId, page.channel.revision)
      }
    },
    listChannels: async()=> (await api('/api/groups?preview=1')).groups.map(channel),
    readChannel,
    async channelCommand(input) {
      const path = groupPath(input.channelId)
      switch (input.type) {
        case 'read': break
        case 'save': {
          const botIds = input.draft.members.map(member=>member.agentId)
          if (input.draft.title || input.draft.instructions) throw new Error('Room titles and instructions are unavailable on this host.')
          if (!input.update) return channel(await api('/api/groups', {id:input.channelId,name:input.draft.name,botIds}))
          const {group} = await api(path)
          if (input.draft.name !== group.name)
            throw new Error('Only room membership can be edited on this host.')
          return channel((await api(path+'/members',{botIds})).group)
        }
        case 'send':
          if (input.attachmentDraftIds.length || input.replyToMessageId) throw new Error('Send a plain text message to this room.')
          await api(path+'/messages',{message:input.text,messageId:input.operationId,...(input.recipientAgentId ? {recipients:[input.recipientAgentId]} : {})})
          break
        case 'stop': case 'cancel': await api('/api/runs/'+encodeURIComponent(input.taskId)+'/cancel',{}); break
        default: throw new Error('This room action is unavailable on the local Pods server.')
      }
      return channel((await api(path)).group)
    },
  }
}
