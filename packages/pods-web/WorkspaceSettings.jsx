import { createSignal, Show } from 'solid-js'
import { api } from './runtime'

export function Settings(props) {
  const [level, setLevel] = createSignal('local'),
    [fields, setFields] = createSignal([]),
    [selected, select] = createSignal('')
  const [profiles, setProfiles] = createSignal(null),
    [issue, setIssue] = createSignal(''),
    [saving, setSaving] = createSignal(false)
  const endpoint = '/api/settings/provider-profiles'
  const path = (scope) => props.path + '/settings?level=' + scope
  let request = 0
  async function load(scope) {
    const id = ++request
    setLevel(scope)
    setFields([])
    select('')
    try {
      const [settings, providers] = await Promise.all([api(path(scope)), api(endpoint)])
      if (id === request) {
        setFields(settings.fields)
        select(settings.fields[0]?.path ?? '')
        setProfiles(providers)
        setIssue('')
      }
    } catch (err) {
      if (id === request) setIssue(err.message)
    }
  }
  async function write(fn) {
    if (saving()) return
    setSaving(true)
    try {
      await fn()
      await load(level())
    } catch (err) {
      setIssue(err.message)
    } finally {
      setSaving(false)
    }
  }
  const field = () => fields().find((f) => f.path === selected())
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open && !fields().length) void load(level())
      }}
    >
      <summary>Configuration and provider profiles</summary>
      <fieldset disabled={saving()}>
        <label>
          Settings scope
          <select onChange={(e) => load(e.currentTarget.value)}>
            {['local', 'project', 'user'].map((l) => (
              <option value={l} selected={l === level()}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label>
          Setting
          <select onChange={(e) => select(e.currentTarget.value)}>
            {fields().map((f) => (
              <option value={f.path} selected={f.path === selected()}>
                {f.category} · {f.label}
              </option>
            ))}
          </select>
        </label>
        <Show when={field()} keyed>
          {(f) => (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                const raw = new FormData(e.currentTarget).get('value')
                const value = f.kind === 'boolean' ? raw === 'true' : f.kind === 'number' ? Number(raw) : raw
                return write(() => api(path(level()), { level: level(), path: f.path, value }))
              }}
            >
              <label>
                {f.label}
                {f.kind === 'select' || f.kind === 'boolean' ? (
                  <select name="value">
                    {(f.options ?? ['true', 'false']).map((v) => (
                      <option selected={String(f.effective) === v}>{v}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    name="value"
                    type={f.kind === 'number' ? 'number' : 'text'}
                    step={f.step ?? 'any'}
                    min={f.min}
                    max={f.max}
                    required
                    value={f.effective ?? ''}
                  />
                )}
              </label>
              <small>
                {f.description} Current source: {f.origin}.
              </small>
              <div>
                <button>Save setting</button>
                <button
                  type="button"
                  onClick={() => write(() => api(path(level()), { level: level(), path: f.path, reset: true }))}
                >
                  Reset to inherited value
                </button>
              </div>
            </form>
          )}
        </Show>
        <Show when={profiles()}>
          {(data) => (
            <>
              <h3>Provider profiles</h3>
              <p>The active profile applies to new tasks across this supervisor.</p>
              <ul>
                {data().profiles.map((p) => (
                  <li>
                    <strong>{p.name}</strong>
                    <small>
                      {p.id === data().activeProfileId ? 'Active' : p.ready ? 'Ready' : 'Configuration incomplete'}
                    </small>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault()
                        const model = new FormData(e.currentTarget).get('model')
                        return write(() => api(endpoint + '/' + encodeURIComponent(p.id) + '/model', { model }))
                      }}
                    >
                      <label>
                        Profile model
                        <input name="model" value={p.model ?? ''} />
                      </label>
                      <button>Save model</button>
                      <button
                        type="button"
                        disabled={!p.ready || p.id === data().activeProfileId}
                        onClick={() => write(() => api(endpoint + '/active', { profileId: p.id }))}
                      >
                        Use profile
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Show>
      </fieldset>
      <Show when={issue()}>
        <p role="alert">{issue()}</p>
      </Show>
    </details>
  )
}

export function Connections(props) {
  const [data, setData] = createSignal(null),
    [issue, setIssue] = createSignal(''),
    [token, setToken] = createSignal(''),
    [busy, setBusy] = createSignal(false)
  const delivery = props.path + '/deliveries',
    hooks = props.path + '/webhooks'
  let openRevision = 0
  async function refresh(fn) {
    if (busy()) return
    setBusy(true)
    try {
      if (fn) await fn()
      const [d, h] = await Promise.all([api(delivery), api(hooks)])
      setData({ ...d, hooks: h })
      setIssue('')
    } catch (err) {
      setIssue(err.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open && (!data() || issue())) void refresh()
        if (!e.currentTarget.open) { openRevision++; setToken('') }
      }}
    >
      <summary>Event credentials and deliveries</summary>
      <Show when={issue()}>
        <p role="alert">{issue()}</p>
        <button type="button" disabled={busy()} onClick={() => refresh()}>Refresh connections</button>
      </Show>
      <Show when={data()}>
        {(d) => (
          <fieldset disabled={busy()}>
            <h3>Incoming events</h3>
            <form
              onSubmit={(e) => {
                e.preventDefault()
                const topic = String(new FormData(e.currentTarget).get('topic') ?? '').trim()
                if (!topic) {
                  setIssue('Enter an event topic.')
                  return
                }
                if (d().hooks.some((h) => h.topic === topic) && !confirm('Replace the credential for this topic?'))
                  return
                const revision = openRevision, panel = e.currentTarget.closest('details')
                return refresh(async () => {
                  const response = await api(hooks + '/' + encodeURIComponent(topic), {})
                  if (revision === openRevision && panel?.open) setToken(response.secret)
                })
              }}
            >
              <label>
                Event topic
                <input name="topic" required maxlength="128" />
              </label>
              <button>Issue credential</button>
            </form>
            <Show when={token()}>
              <label>
                New credential (shown once)
                <input type="password" readonly value={token()} onFocus={(e) => e.currentTarget.select()} />
              </label>
              <button onClick={() => setToken('')}>Dismiss credential</button>
            </Show>
            <ul>
              {d().hooks.map((h) => (
                <li>
                  {h.topic}
                  <button
                    onClick={() =>
                      confirm('Revoke this credential?') &&
                      refresh(() => api(hooks + '/' + encodeURIComponent(h.topic) + '/revoke', {}))
                    }
                  >
                    Revoke
                  </button>
                </li>
              ))}
            </ul>
            <h3>Outgoing deliveries</h3>
            <form
              onSubmit={(e) => {
                e.preventDefault()
                const f = new FormData(e.currentTarget)
                return refresh(() => api(delivery, { url: f.get('url'), topics: f.getAll('topic') }))
              }}
            >
              <label>
                Destination URL
                <input required type="url" name="url" placeholder="https://" />
              </label>
              <fieldset>
                <legend>Deliver events</legend>
                {['run.completed', 'run.failed', 'run.blocked'].map((t) => (
                  <label>
                    <input type="checkbox" name="topic" value={t} />
                    {t}
                  </label>
                ))}
              </fieldset>
              <button>Add destination</button>
            </form>
            <ul>
              {d().targets.map((t) => (
                <li>
                  <strong>{t.url}</strong>
                  <small>{t.topics.join(', ')}</small>
                  <div>
                    <button
                      onClick={() =>
                        refresh(() => api(delivery + '/' + t.id + '/enabled', { enabled: !t.enabled }))
                      }
                    >
                      {t.enabled ? 'Pause' : 'Enable'}
                    </button>
                    <button
                      onClick={() =>
                        confirm('Remove this destination?') &&
                        refresh(() => api(delivery + '/' + t.id + '/delete', {}))
                      }
                    >
                      Remove destination
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            <ul>
              {d().history.map((h) => (
                <li>
                  {h.eventType} · {h.status}
                  <Show when={h.status === 'failed'}>
                    <button onClick={() => refresh(() => api(delivery + '/' + h.id + '/retry', {}))}>
                      Retry delivery
                    </button>
                  </Show>
                </li>
              ))}
            </ul>
          </fieldset>
        )}
      </Show>
    </details>
  )
}
