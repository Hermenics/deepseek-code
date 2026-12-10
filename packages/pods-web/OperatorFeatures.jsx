import { createEffect, createMemo, createSignal, For, Show } from 'solid-js'
import { api } from './runtime'

const memoryPath = '/api/workspace/shared-memory'

export function SharedMemory(props) {
  const [editing, setEditing] = createSignal(null)
  const [scope, setScope] = createSignal('global')
  const [search, setSearch] = createSignal('')
  const [semantic, setSemantic] = createSignal(false)
  const [page, setPage] = createSignal(null)
  const [error, setError] = createSignal('')
  const [loading, setLoading] = createSignal(false)
  const visible = () => page()?.entries ?? props.data.entries
  const cursor = () => (page() ?? props.data).nextCursor
  let requestId = 0
  async function load(query, byMeaning, next, append) {
    const request = ++requestId
    setLoading(true)
    try {
      const params = new URLSearchParams({ query, semantic: byMeaning ? '1' : '0', cursor: String(next) })
      const data = await api(memoryPath + '?' + params)
      if (request !== requestId) return
      setPage({ ...data, query, byMeaning, entries: append ? [...visible(), ...data.entries] : data.entries })
      setError('')
    } catch (err) {
      if (request === requestId) setError(err.message)
    } finally {
      if (request === requestId) setLoading(false)
    }
  }
  function save(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const entry = editing()
    const content = String(form.get('content'))
    const base = { scope: scope(), botIds: form.getAll('bots') }
    const input = entry ? { ...base, id: entry.id, revision: entry.revision, content }
      : { ...base, entries: content.split('\n').map(line => line.trim()).filter(Boolean) }
    void props.act(() => api(memoryPath, input), 'Memory saved.')
  }
  return (
    <>
      <Show when={props.data.proposals.length}>
        <h3>Preferences awaiting review</h3>
        <ul>
          <For each={props.data.proposals}>{proposal =>
            <li>
              <strong>{proposal.content}</strong><small>{proposal.botName}</small>
              <button type="button" onClick={() => props.act(() => api(memoryPath, { proposalId: proposal.id, accept: true }), 'Preference saved for this Pod.')}>Approve for this Pod</button>
              <button type="button" onClick={() => props.act(() => api(memoryPath, { proposalId: proposal.id, accept: false }), 'Suggestion dismissed.')}>Dismiss</button>
            </li>
          }</For>
        </ul>
      </Show>
      <form onSubmit={event => { event.preventDefault(); void load(search(), semantic(), 0, false) }}>
        <label>Search shared memory<input type="search" value={search()} onInput={e => setSearch(e.currentTarget.value)} /></label>
        <Show when={props.data.semanticAvailable}>
          <label><input type="checkbox" checked={semantic()} onChange={e => setSemantic(e.currentTarget.checked)} /> Search recent entries by meaning</label>
        </Show>
        <button type="submit">Search</button>
        <Show when={search() || page()?.query}><button type="button" onClick={() => { requestId++; setPage(null); setSearch(''); setError(''); setLoading(false) }}>Clear search</button></Show>
      </form>
      <Show when={error()}><p role="alert">{error()}</p></Show>
      <ul>
        <For each={visible()}>{entry =>
          <li>
            <strong>{entry.content}</strong>
            <small>{entry.scope === 'global' ? 'All Pods' : props.bots.filter(bot => entry.botIds.includes(bot.id)).map(bot => bot.name).join(', ') || 'No Pods'}</small>
            <button type="button" onClick={() => { setScope(entry.scope); setEditing(entry) }}>Edit memory</button>
            <button type="button" onClick={() => {
              if (window.confirm('Remove this shared memory?'))
                void props.act(() => api(memoryPath, { id: entry.id, revision: entry.revision, remove: true }), 'Memory removed.')
            }}>Remove</button>
          </li>
        }</For>
      </ul>
      <Show when={!visible().length}><p>{page()?.query ? 'No matching memory.' : 'No shared memory yet.'}</p></Show>
      <Show when={cursor() != null}>
        <button type="button" disabled={loading()} onClick={() => load(page()?.query ?? '', page()?.byMeaning ?? false, cursor(), true)}>Load more memory</button>
      </Show>
      <form onSubmit={save}>
        <label>
          {editing() ? 'Edit shared memory' : 'Add or import memories, one per line'}
          <textarea name="content" rows="4" value={editing()?.content ?? ''} required />
        </label>
        <label>Visible to
          <select value={scope()} onChange={event => setScope(event.currentTarget.value)}>
            <option value="global">All Pods</option><option value="selected">Selected Pods</option>
          </select>
        </label>
        <Show when={scope() === 'selected'}>
          <label>Select Pods
            <select multiple name="bots" required>
              <For each={props.bots}>{bot => <option value={bot.id} selected={editing()?.botIds.includes(bot.id)}>{bot.name}</option>}</For>
            </select>
          </label>
        </Show>
        <button type="submit">Save memory</button>
        <Show when={editing()}><button type="button" onClick={() => { setEditing(null); setScope('global') }}>Cancel edit</button></Show>
      </form>
    </>
  )
}

export function OperatorPolicies(props) {
  return (
    <form onSubmit={event => {
      event.preventDefault()
      const data = new FormData(event.currentTarget)
      void props.act(() => api(props.path + '/operator', {
        revision: props.data.revision,
        checkInHours: Number(data.get('hours')),
        monitorConnections: data.get('monitor') === 'on',
        reviewModel: data.get('model'),
        reviewGuidance: data.get('guidance'),
        blockedTools: String(data.get('blocked')).split(/[\s,]+/).filter(Boolean),
      }), 'Pod policies saved.')
    }}>
      <label>Check-in interval (hours, 0 turns it off)
        <input name="hours" type="number" min="0" max="168" value={props.data.checkInHours} required />
      </label>
      <p>Check-ins surface stalled work, recent failures and repeated requests in Notifications.</p>
      <label><input name="monitor" type="checkbox" checked={props.data.monitorConnections} /> Check saved connections at this interval</label>
      <label>Action review model
        <input name="model" type="text" value={props.data.reviewModel} maxlength="128" autocomplete="off" />
      </label>
      <p>Leave blank to disable model review. A model rating appears with the usual approval request and cannot grant permission.</p>
      <label>What should the reviewer flag?
        <textarea name="guidance" rows="3" maxlength="2000" value={props.data.reviewGuidance} />
      </label>
      <label>Blocked tool names, separated by spaces or commas
        <textarea name="blocked" rows="3" value={props.data.blockedTools.join('\n')} />
      </label>
      <button type="submit">Save policies</button>
    </form>
  )
}

export function Integrations(props) {
  const [provider, setProvider] = createSignal(props.data.available[0].id)
  const [result, setResult] = createSignal(null)
  const [error, setError] = createSignal('')
  const [reading, setReading] = createSignal(false)
  const current = () => props.data.connections.find(connection => connection.provider === provider())
  const trigger = () => props.data.triggers.find(connection => connection.provider === provider())
  const path = props.path + '/integrations'
  const connectionKey = createMemo(() => JSON.stringify([provider(), current()?.revision, current()?.status]))
  createEffect(connectionKey, () => { setResult(null); setError('') })
  async function read() {
    const key = connectionKey()
    setReading(true)
    setError('')
    setResult(null)
    try {
      const preview = await api(path + '/read', { provider: provider() })
      if (key === connectionKey()) setResult(preview)
    }
    catch (err) { if (key === connectionKey()) setError(err.message) }
    finally { setReading(false) }
  }
  return (
    <>
      <form onSubmit={event => {
        event.preventDefault()
        const form = event.currentTarget
        const secret = new FormData(form).get('secret')
        form.elements.namedItem('secret').value = ''
        void props.act(() => api(path, { provider: provider(), revision: current()?.revision ?? 0, secret }), 'Connection saved.')
      }}>
        <label>Service
          <select disabled={reading()} onChange={e => { setProvider(e.currentTarget.value); setResult(null); setError('') }}>
            <For each={props.data.available}>{service => <option value={service.id} selected={service.id === provider()}>{service.name}</option>}</For>
          </select>
        </label>
        <p>Status: {result()?.status ?? current()?.status ?? 'Not connected'}</p>
        <Show when={!props.data.vaultReady}><p>Configure the supervisor vault key to save access tokens.</p></Show>
        <label>Access token
          <input name="secret" type="password" required minlength="8" maxlength="4096" autocomplete="off" disabled={!props.data.vaultReady || reading()} />
        </label>
        <button type="submit" disabled={!props.data.vaultReady || reading()}>{current() ? 'Replace token' : 'Save token'}</button>
        <Show when={current()}>
          <button type="button" onClick={read} disabled={reading() || !props.data.vaultReady}>{reading() ? 'Checking…' : 'Check connection and preview'}</button>
          <button type="button" disabled={reading()} onClick={() => {
            if (window.confirm('Remove the saved token for this Pod?'))
              void props.act(() => api(path, { provider: provider(), revision: current().revision, remove: true }), 'Connection removed.')
          }}>Disconnect</button>
        </Show>
      </form>
      <Show when={props.data.triggerProviders.includes(provider())}>
        <form onSubmit={event => {
          event.preventDefault()
          const form = event.currentTarget
          const fields = new FormData(form)
          const secret = fields.get('signing-secret')
          form.elements.namedItem('signing-secret').value = ''
          void props.act(() => api(path + '/trigger', { provider: provider(), topic: fields.get('topic'), secret }), 'Trigger saved.')
        }}>
          <h3>Event routine trigger</h3>
          <label>Provider webhook URL
            <input readOnly value={location.origin + path.replace('/api/pods/', '/api/bot-events/').replace('/integrations', '') + '/' + provider()} />
          </label>
          <label>Routine event topic<input name="topic" value={trigger()?.topic ?? ''} required maxlength="128" /></label>
          <label>Webhook signing secret
            <input type="password" name="signing-secret" required minlength="16" maxlength="256" autocomplete="off" />
          </label>
          <button type="submit" disabled={!props.data.vaultReady}>Save trigger</button>
          <Show when={trigger()}><button type="button" onClick={() => {
            if (window.confirm('Disconnect this event trigger?'))
              void props.act(() => api(path + '/trigger', { provider: provider(), remove: true }), 'Trigger removed.')
          }}>Disconnect trigger</button></Show>
        </form>
      </Show>
      <Show when={error()}><p role="alert">{error()}</p></Show>
      <Show when={result()?.data !== undefined}>
        <details><summary>Service preview</summary><pre style={{ 'white-space': 'pre-wrap', 'overflow-wrap': 'anywhere' }}>{JSON.stringify(result().data, null, 2)}</pre></details>
      </Show>
    </>
  )
}
