import { createSignal, For, onSettled, Show } from 'solid-js'
import { api } from './runtime'

export function GuestRoom() {
  const [room, setRoom] = createSignal(null)
  const [problem, setProblem] = createSignal('')
  const [busy, setBusy] = createSignal(false)
  let roomId = new URL(location.href).searchParams.get('room')
  let invite = new URLSearchParams(location.hash.slice(1)).get('invite')
  async function load(older = false) {
    if (busy()) return
    setBusy(true)
    try {
      if (invite) {
        roomId = (await api('/api/guest/redeem', { code: invite })).roomId
        invite = null
        history.replaceState(null, '', location.pathname + '?room=' + encodeURIComponent(roomId))
      }
      if (!roomId) throw new Error('Open a room invitation to continue')
      const previous = room()
      const next = await api('/api/guest/rooms/' + encodeURIComponent(roomId) + (older ? '?before=' + previous.before : ''))
      setRoom(older ? { ...next, messages: [...next.messages, ...previous.messages] } : next)
      setProblem('')
    } catch (err) {
      if (err.status === 401) setRoom(null)
      setProblem(err.message)
    } finally { setBusy(false) }
  }
  onSettled(() => {
    if (location.hash) history.replaceState(null, '', location.pathname + location.search)
    void load()
  })
  return (
    <main class="pods-room-guest">
      <h1>{room()?.name ?? 'DeepSeek Pods'}</h1>
      <p>Read-only room access</p>
      <Show when={problem()}><p role="alert">{problem()}</p>
        <Show when={!room() && (roomId || invite)}><button type="button" disabled={busy()} onClick={() => load()}>Retry</button></Show>
      </Show>
      <Show when={room()}>
        <div>
          <button type="button" disabled={busy()} onClick={() => load()}>Refresh</button>
          <Show when={room().before}><button type="button" disabled={busy()} onClick={() => load(true)}>Load older messages</button></Show>
        </div>
        <ol>
          <For each={room().messages}>{message =>
            <li><strong>{message.author}</strong> <time dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleString()}</time><p>{message.content}</p></li>
          }</For>
        </ol>
      </Show>
      <Show when={busy()}><p role="status">Loading room…</p></Show>
    </main>
  )
}

export function RoomGuests(props) {
  const [invites, setInvites] = createSignal(props.data.invites)
  const [link, setLink] = createSignal('')
  const [error, setError] = createSignal('')
  const [busy, setBusy] = createSignal(false)
  const path = props.path + '/guests'
  async function change(input) {
    if (busy()) return
    setBusy(true)
    setLink('')
    try {
      const result = await api(path, input)
      if (result.code) setLink(location.origin + '/room-guest#invite=' + result.code)
      setInvites((await api(path)).invites)
      setError('')
    } catch (err) { setError(err.message) }
    finally { setBusy(false) }
  }
  return (
    <>
      <p>Guests can read room messages for 24 hours. Each invite can be redeemed once.</p>
      <button type="button" disabled={busy()} onClick={() => change({})}>Create guest link</button>
      <Show when={link()}><label>Guest link<input readOnly value={link()} onFocus={e => e.currentTarget.select()} /></label></Show>
      <Show when={error()}><p role="alert">{error()}</p></Show>
      <ul>
        <For each={invites()}>{invite =>
          <li>
            <strong>{invite.redeemed ? 'Guest session' : 'Pending invite'}</strong>
            <small>Expires {new Date(invite.expiresAt).toLocaleString()}</small>
            <button type="button" disabled={busy()} onClick={() => {
              if (window.confirm('Revoke this room invitation or guest session?')) void change({ id: invite.id, revoke: true })
            }}>Revoke</button>
          </li>
        }</For>
      </ul>
    </>
  )
}
