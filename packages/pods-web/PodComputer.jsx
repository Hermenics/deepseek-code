import { createSignal, onCleanup, onSettled, Show, For } from 'solid-js'
import { api } from './runtime'

function ComputerDialog(props) {
  let dialog, pending = false, closed = false
  const endpoint = '/api/pods/' + encodeURIComponent(props.agentId) + '/browser'
  const [state, setState] = createSignal(null)
  const [expanded, setExpanded] = createSignal(false)
  const [frame, setFrame] = createSignal(null)
  const [error, setError] = createSignal('')
  const [working, setWorking] = createSignal(false)
  const command = (runId, command, args) => api(endpoint, { runId, command, args })
  async function refresh(action, args) {
    if (pending || closed) return
    pending = true
    setWorking(true)
    try {
      if (action) await command(state().runId, action, args)
      const next = await api(endpoint)
      if (closed) return
      setState(next)
      setError('')
      setFrame(next.runId && next.running ? await command(next.runId, 'image') : null)
    } catch (err) {
      if (!closed) { setError(err.message); setFrame(null) }
    } finally { pending = false; if (!closed) setWorking(false) }
  }
  function submit(event, action, key) {
    event.preventDefault()
    const field = event.currentTarget.elements.value
    const value = field.value
    field.value = ''
    void refresh(action, { [key]: value })
  }
  onSettled(() => {
    dialog.showModal()
    void refresh()
    const timer = setInterval(() => { if (!document.hidden && !state()?.held) void refresh() }, 4000)
    onCleanup(() => { closed = true; clearInterval(timer); dialog.close() })
  })
  return <dialog ref={el => { dialog = el }} class="pod-computer" data-expanded={expanded()} aria-label="Pod computer" onClose={props.close}>
    <header><h2>{props.name}’s computer</h2><button aria-pressed={expanded()} onClick={() => setExpanded(!expanded())}>{expanded() ? 'Reduce' : 'Expand'}</button><button onClick={() => dialog.close()}>Close</button></header>
    <p role="status">{error() || (!state() ? 'Connecting…' : !state().runId ? 'This Pod has no active task.' : state().held ? 'You have control.' : 'The Pod has control.')}</p>
    <fieldset disabled={working()}><button onClick={() => refresh()}>Refresh</button>
      <Show when={state()?.runId}><button onClick={() => refresh(state().held ? 'release' : 'take')}>{state().held ? 'Return to agent' : 'Take over'}</button></Show>
    </fieldset>
    <Show when={frame()}>{view => <img alt="Live browser screenshot" src={'data:image/jpeg;base64,' + view().image}
      onClick={event => {
        if (!state()?.held) return
        const rect = event.currentTarget.getBoundingClientRect()
        void refresh('click', {viewId:view().id, x:(event.clientX-rect.left)*view().width/rect.width, y:(event.clientY-rect.top)*view().height/rect.height})
      }}/>}</Show>
    <Show when={state()?.held}><fieldset disabled={working()}>
      <For each={state().contexts?.find(context => context.key === state().contextKey)?.tabs}>{(tab,index) =>
        <button onClick={() => refresh('tab',{index:index()})}>{tab.title || 'Tab ' + (index()+1)}</button>}</For>
      <form onSubmit={e => submit(e, 'navigate', 'url')}><input name="value" type="url" aria-label="Browser address" required/><button>Go</button></form>
      <form onSubmit={e => submit(e, 'type', 'text')}><input name="value" aria-label="Text to type" autocomplete="off" required/><button>Type</button></form>
      <For each={['Enter','Tab','Escape','Backspace']} >{key => <button onClick={() => refresh('press',{key})}>{key}</button>}</For>
      <button onClick={() => refresh('scroll',{delta:-500})}>Scroll up</button><button onClick={() => refresh('scroll',{delta:500})}>Scroll down</button>
      <Show when={state().dialog}><span>{state().dialog.message}</span><button onClick={() => refresh('dialog',{accept:true})}>Accept dialog</button><button onClick={() => refresh('dialog',{accept:false})}>Dismiss dialog</button></Show>
    </fieldset></Show>
  </dialog>
}

export function PodComputer(props) {
  const [openId, setOpenId] = createSignal(null)
  return <><button class="pod-computer-trigger" onClick={() => setOpenId(props.agent.id)}>Open computer</button>
    <Show when={openId() === props.agent.id && openId()} keyed>{id => <ComputerDialog agentId={id} name={props.agent.name} close={() => setOpenId(null)}/>}</Show></>
}
