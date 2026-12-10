import { createEffect, createSignal, onCleanup, Show } from 'solid-js'

export function PodDesktop(props) {
  const [state, setState] = createSignal({}), [frame, setFrame] = createSignal(''), [error, setError] = createSignal('')
  const [watch, setWatch] = createSignal(false), [input, setInput] = createSignal(''), [viewer, setViewer] = createSignal('')
  let revision = 0
  const path = () => '/api/pods/' + encodeURIComponent(props.botId) + '/desktop/'
  async function call(action, data) {
    const response = await fetch(path()+action, data===undefined ? {} : {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)})
    if (!response.ok) throw Error((await response.json()).error || 'Desktop request failed')
    return response
  }
  async function action(op, data={}) {
    const generation = revision
    try {
      await call(op,data)
      if (!['start','stop','share','revoke'].includes(op)) {if(generation===revision)setError('');return}
      const next = await (await call('status')).json()
      if (generation===revision) {setState(next);setError('')}
    } catch(e) {if (generation===revision) setError(e.message)}
  }
  createEffect(path, root=>{
    const generation = ++revision
    setState({}); setWatch(false); setInput(''); setViewer(''); setError('')
    fetch(root+'status').then(async r=>{const data=await r.json();if (!r.ok) throw Error(data.error);if(generation===revision)setState(data)})
      .catch(e=>{if(generation===revision)setError(e.message)})
  })
  createEffect(()=>[path(),watch() ? state().sharedFrom : null,state().running], ([root,from,running])=>{
    setFrame('')
    if (!from && !running) return
    const controller = new AbortController()
    let url, timer
    async function refresh(){
      try {
        const r = await fetch(root+'frame'+(from?'?from='+encodeURIComponent(from):''),{signal:controller.signal})
        if(!r.ok) throw Error((await r.json()).error || 'Display unavailable')
        const blob = await r.blob()
        if(controller.signal.aborted) return
        const old = url; url=URL.createObjectURL(blob);setFrame(url);if(old)URL.revokeObjectURL(old)
        timer=setTimeout(refresh,180)
      } catch(e) {if(!controller.signal.aborted){setError(e.message);setFrame('');timer=setTimeout(refresh,1500)}}
    }
    void refresh()
    return ()=>{controller.abort();clearTimeout(timer);if(url)URL.revokeObjectURL(url)}
  })
  onCleanup(()=>{revision++})
  let dragStart, lastScroll = 0
  function point(e) {
    const rect=e.currentTarget.getBoundingClientRect()
    return {x:Math.min(1279,Math.max(0,Math.floor((e.clientX-rect.left)*1280/rect.width))),
      y:Math.min(799,Math.max(0,Math.floor((e.clientY-rect.top)*800/rect.height)))}
  }
  function key(e) {
    if(watch() || ['Shift','Alt','Control','Meta'].includes(e.key) || e.key==='Tab' && !e.ctrlKey) return
    const key = ({Enter:'Return',Escape:'Escape',Backspace:'BackSpace',' ':'space',ArrowUp:'Up',ArrowDown:'Down',ArrowLeft:'Left',ArrowRight:'Right'})[e.key] ?? e.key
    if (!/^[A-Za-z0-9_]{1,22}$/.test(key)) return
    e.preventDefault()
    void action('key',{key:[e.ctrlKey?'ctrl':'',e.altKey?'alt':'',e.shiftKey?'shift':'',e.metaKey?'super':'',key].filter(Boolean).join('+')})
  }
  return <section aria-label="Private desktop">
    <h3>Private desktop</h3>
    <Show when={error()}><p role="alert">{error()}</p></Show>
    <button type="button" onClick={()=>action(state().running?'stop':'start')}>{state().running?'Stop desktop':'Start desktop'}</button>
    <Show when={state().sharedFrom}><button type="button" onClick={()=>setWatch(!watch())}>{watch()?'My desktop':'View shared desktop'}</button></Show>
    <Show when={state().running && !watch()}>
      <button type="button" onClick={()=>action('app',{app:'terminal'})}>Open terminal</button>
      <button type="button" onClick={()=>action('app',{app:'files'})}>Open files</button>
    </Show>
    <Show when={frame()}><img src={frame()} alt={watch()?'Shared desktop (view only)':'Private desktop, click to control'} tabindex="0"
      style={{display:'block',width:'100%', 'max-width':'1280px'}} onKeyDown={key} draggable="false" onContextMenu={e=>e.preventDefault()}
      onPointerDown={e=>{
        if(watch() || !e.isPrimary || e.button>2)return
        e.preventDefault();e.currentTarget.focus();e.currentTarget.setPointerCapture(e.pointerId)
        dragStart={...point(e),button:e.button+1}
      }}
      onPointerCancel={()=>{dragStart=undefined}}
      onPointerUp={e=>{
        const start=dragStart;dragStart=undefined
        if(!start || watch())return
        const end=point(e)
        if(start.button===1 && Math.abs(start.x-end.x)+Math.abs(start.y-end.y)>3)
          void action('pointer',{...start,endX:end.x,endY:end.y})
        else void action('pointer',start)
      }}
      onWheel={e=>{
        if(watch() || !e.deltaY || Date.now()-lastScroll<100)return
        lastScroll=Date.now();void action('pointer',{...point(e),button:e.deltaY<0?4:5})
      }}/></Show>
    <Show when={state().running && !watch()}><form onSubmit={e=>{e.preventDefault();void action('text',{text:input()});setInput('')}}>
      <label>Type into focused window<input value={input()} maxlength="2000" onInput={e=>setInput(e.currentTarget.value)}/></label><button>Type text</button>
    </form><form onSubmit={e=>{e.preventDefault();void action('share',{target:viewer()})}}>
      <label>Viewer Pod ID<input required value={viewer()} onInput={e=>setViewer(e.currentTarget.value)}/></label><button>Share view for 15 minutes</button>
    </form>{(state().viewers||[]).map(id=><button type="button" onClick={()=>action('revoke',{target:id})}>Revoke {id}</button>)}</Show>
  </section>
}
