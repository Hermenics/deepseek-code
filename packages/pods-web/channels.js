const groupPath = id => '/api/groups/' + encodeURIComponent(id)

function channel(group) {
  const last = group.lastMessage
  return { id:group.id, name:group.name, title:group.title || '', instructions:group.instructions || '',icon:group.icon, members:group.members.map(({botId}) => ({agentId:botId})),
    leadAgentId:group.leadAgentId ?? null, archived:!!group.archivedAt, revision:Math.max(Date.parse(group.updatedAt),last ? Date.parse(last.createdAt) : 0), createdAt:group.createdAt,
    browser:{kind:group.shareBrowser ? 'members' : 'none'}, unreadCount:0, activeTasks:group.activeTasks ?? 0, lastMessage:last ? {authorName:last.sender === 'user' ? 'You' : group.members.find(m=>m.botId===last.botId)?.name || 'Pod',text:last.content,at:last.createdAt} : null }
}

export function podChannels(api, changed, memberId) {
  let focused, previous

  async function readChannel({channelId,beforeSequence}) {
    const {group,messages,runs,metadata={},olderCursor=null,references={}} = await api(groupPath(channelId)+(beforeSequence?'?before='+beforeSequence:''))
    return { channel:channel(group), references, olderCursor, throughSequence:messages.at(-1)?.sequence ?? 0,
      messages:messages.map(item => ({
        id:item.id, channelId, sequence:item.sequence, taskId:item.runId, superseded:false,
        author:item.sender === 'user' ? {kind:'member',id:memberId,name:'You'} :
          {kind:'agent',id:item.botId,name:group.members.find(member=>member.botId===item.botId)?.name || 'Pod'},
        message:{id:item.id,author:item.sender==='user'?'user':'assistant',text:item.content,createdAt:item.createdAt,status:'completed',...metadata[item.id]},
      })),
      tasks:runs.map(run=>({ id:run.id,channelId,parentTaskId:null,rootTaskId:run.id,ownerAgentId:run.botId,
        requestMessageId:run.groupMessageId,instruction:messages.find(m=>m.id===run.groupMessageId)?.content || '',
        attachmentDraftIds:[],expectedResult:'',sourceMessageIds:[],dependencies:[],resources:[],
        state:run.status==='blocked'?'paused':run.status,revision:Date.parse(run.updatedAt),assignmentCount:run.attempt,error:run.error,
      })),
    }
  }
  return {
    current: () => focused,
    focusSync(id) {
      if (id !== focused) { focused = id; previous = null }
    },
    async refresh() {
      const channelId = focused
      if (!channelId) return
      const page = await readChannel({channelId})
      if (focused !== channelId) return
      const revision = JSON.stringify([page.channel.revision, page.throughSequence,page.messages.map(m=>m.message.reaction),page.tasks.map(task => [task.id, task.state, task.revision])])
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
          const draft = input.draft
          if (draft.browser?.kind === 'member') throw new Error('Choose a private browser or a browser shared by all room members.')
          const settings = {name:draft.name,title:draft.title,instructions:draft.instructions,leadAgentId:draft.leadAgentId ?? null,
            icon:draft.icon,botIds,...(input.update && draft.browser ? {shareBrowser:draft.browser.kind === 'members'} : {})}
          return channel(await api(input.update ? path+'/settings' : '/api/groups',input.update ? settings : {id:input.channelId,...settings}))
        }
        case 'send':
          await api(path+'/messages',{message:input.text,messageId:input.operationId,attachments:input.attachmentDraftIds,replyToMessageId:input.replyToMessageId,...(input.recipientAgentId ? {recipients:[input.recipientAgentId]} : {})})
          break
        case 'archive': case 'restore': return channel(await api(path+'/archive',{archived:input.type==='archive'}))
        case 'stop': case 'cancel': {
          const {runs} = await api(path)
          if (!runs.some(r=>r.id===input.taskId)) throw new Error('Task does not belong to this room')
          await api('/api/runs/'+encodeURIComponent(input.taskId)+'/cancel',{})
          break
        }
        default: throw new Error('This room action is unavailable on the local Pods server.')
      }
      return (await readChannel({channelId:input.channelId})).channel
    },
  }
}
