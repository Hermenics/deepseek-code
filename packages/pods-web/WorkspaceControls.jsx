import { useText } from '@openbot/ui/text'
import { createEffect, createSignal, Show } from 'solid-js'
import { api } from './runtime'
import { PodComputer } from './PodComputer'
import { Settings, Connections } from './WorkspaceSettings'

const stamp = (time) => new Date(time).toLocaleString()
function formData(event) {
  event.preventDefault()
  return new FormData(event.currentTarget)
}
export function Activity(props) {
  const { t } = useText()
  const notices = props.tab === 'Notifications',
    path = props.path + (notices ? '/notifications' : '/activity')
  const [rows, setRows] = createSignal(props.data.events),
    [more, setMore] = createSignal(props.data.hasMore)
  const [issue, setIssue] = createSignal(''),
    [loading, setLoading] = createSignal(false)
  let loadedOlder = false, refreshRevision = 0
  createEffect(() => props.data, (page) => {
    refreshRevision++
    setLoading(false)
    const current = rows()
    const bySequence = new Map(current.map(event => [event.seq, event]))
    if (!loadedOlder || !page.events.some(event => bySequence.has(event.seq))) {
      loadedOlder = false
      setRows(page.events)
      setMore(page.hasMore)
      return
    }
    const oldest = current.at(-1).seq
    for (const event of page.events) bySequence.set(event.seq, event)
    setRows([...bySequence.values()].sort((left,right) => right.seq - left.seq))
    if ((page.events.at(-1)?.seq ?? 0) < oldest) setMore(page.hasMore)
  })
  async function older() {
    const last = rows().at(-1)
    if (loading() || !last) return
    const revision = refreshRevision
    setLoading(true)
    try {
      const p = await api(path + '?before=' + last.seq)
      if (revision !== refreshRevision) return
      setRows([...rows(), ...p.events])
      setMore(p.hasMore)
      loadedOlder = true
      setIssue('')
    } catch (err) {
      if (revision === refreshRevision) setIssue(err.message)
    } finally {
      if (revision === refreshRevision) setLoading(false)
    }
  }
  return (
    <>
      <Show when={notices}>
        <div>
          <button onClick={() => props.act(() => api(path, { muted: !props.data.muted }))}>
            {props.data.muted ? 'Unmute notifications' : 'Mute notifications'}
          </button>
          <button
            disabled={!rows().some((r) => r.seq > props.data.through)}
            onClick={() => props.act(() => api(path, { through: rows()[0].seq }))}
          >
            {t('sidebar.markAllRead')}
          </button>
        </div>
      </Show>
      <ul>
        {rows().map((e) => (
          <li>
            <strong>{e.type.replace(/^Bot/, '').replace(/([a-z])([A-Z])/g, '$1 $2')}</strong>
            <small>
              {stamp(e.time)}
              {e.status ? ' · ' + e.status : ''}
              {notices && e.seq > props.data.through ? ' · Unread' : ''}
            </small>
          </li>
        ))}
      </ul>
      <Show when={!rows().length}>
        <p>No {notices ? 'notifications' : 'activity'} yet.</p>
      </Show>
      <Show when={more()}>
        <button disabled={loading()} onClick={older}>
          Load older entries
        </button>
      </Show>
      <Show when={issue()}>
        <p role="alert">{issue()}</p>
      </Show>
    </>
  )
}

export function Usage(props) {
  const d = props.data,
    total = d.statuses.reduce((n, s) => n + s.count, 0),
    { format } = useText()
  const coverage = (count, incomplete) =>
    format.number(count) +
    ' of ' +
    format.number(d.turns) +
    ' turns reported' +
    (incomplete ? ' · incomplete coverage' : '')
  return (
    <>
      <dl class="pods-usage-ledger">
        <div>
          <dt>Recorded runs</dt>
          <dd>{format.number(total)}</dd>
        </div>
        <div>
          <dt>Reported tokens</dt>
          <dd>{d.tokens == null ? 'Not reported' : format.number(d.tokens)}</dd>
          <small>{coverage(d.tokenReports, d.incompleteTokens)}</small>
        </div>
        <div>
          <dt>Estimated cost (USD)</dt>
          <dd>
            {d.cost == null
              ? 'Not reported'
              : format.currencyUsd(d.cost, { maximumFractionDigits: 8 })}
          </dd>
          <small>{coverage(d.costReports, d.incompleteCost)}</small>
        </div>
      </dl>
      <p>
        {d.reportingRuns} of {total} runs have turn records. Older runs may have no usage measurements.
      </p>
      <ul>
        {d.statuses.map((s) => (
          <li>
            {s.status}
            <strong>{format.number(s.count)}</strong>
          </li>
        ))}
      </ul>
    </>
  )
}

export function RoomSettings(props) {
  const { t } = useText()
  const g = props.data.group
  function save(e) {
    const f = formData(e),
      botIds = f.getAll('member')
    return props.act(
      () =>
        api(props.path + '/settings', {
          name: f.get('name'),
          title: f.get('title'),
          instructions: f.get('instructions'),
          leadAgentId: f.get('lead') || null,
          icon: g.icon,
          shareBrowser: f.has('share'),
          botIds,
        }),
      'Room settings saved.',
    )
  }
  return (
    <>
      <form onSubmit={save}>
        <label>
          Room name
          <input required name="name" value={g.name} />
        </label>
        <label>
          {t('channel.form.title')}
          <input name="title" maxlength="160" value={g.title} />
        </label>
        <label>
          Room instructions
          <textarea name="instructions" value={g.instructions} />
        </label>
        <fieldset>
          <legend>{t('channel.members.title')}</legend>
          {props.bots.map((b) => (
            <label>
              <input
                type="checkbox"
                name="member"
                value={b.id}
                checked={g.members.some((m) => m.botId === b.id)}
              />
              {b.name}
            </label>
          ))}
        </fieldset>
        <label>
          Lead agent
          <select name="lead">
            <option value="">All members</option>
            {props.bots.map((b) => (
              <option value={b.id} selected={g.leadAgentId === b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <input type="checkbox" name="share" checked={g.shareBrowser} />
          Share a browser profile across room members
        </label>
        <small>Members share this room’s browser cookies and signed-in sessions when enabled.</small>
        <button>Save room settings</button>
      </form>
      <button onClick={() => props.act(() => api(props.path + '/archive', { archived: !g.archivedAt }))}>
        {g.archivedAt ? 'Restore room' : 'Archive room'}
      </button>
    </>
  )
}

export function RoomSearch(props) {
  const { t } = useText()
  const [found, setFound] = createSignal(null),
    [issue, setIssue] = createSignal('')
  let serial = 0
  async function search(e) {
    const f = formData(e),
      request = ++serial
    try {
      const data = await api(props.path + '/search?query=' + encodeURIComponent(f.get('query')))
      if (request === serial) {
        setFound(data)
        setIssue('')
      }
    } catch (err) {
      if (request === serial) setIssue(err.message)
    }
  }
  return (
    <>
      <form onSubmit={search}>
        <label>
          Find in this room
          <input type="search" name="query" required maxlength="128" />
        </label>
        <button>Search room</button>
      </form>
      <Show when={issue()}>
        <p role="alert">{issue()}</p>
      </Show>
      <Show when={found()}>
        {(results) => (
          <>
            <h3>{t('conversation.globalSearch.tab.messages')}</h3>
            <ul>
              {results().messages.map((m) => (
                <li>
                  <p>{m.content}</p>
                  <small>{stamp(m.time)}</small>
                </li>
              ))}
            </ul>
            <Show when={!results().messages.length}>
              <p>No matching messages.</p>
            </Show>
            <h3>{t('conversation.globalSearch.tab.files')}</h3>
            <ul>
              {results().files.map((f) => (
                <li>
                  <a download={f.name} href={props.path + '/files/' + encodeURIComponent(f.id)}>
                    {f.name}
                  </a>
                  <small>{f.size} bytes</small>
                </li>
              ))}
            </ul>
            <Show when={!results().files.length}>
              <p>No matching files.</p>
            </Show>
          </>
        )}
      </Show>
    </>
  )
}

export function Supervisor(props) {
  const d = props.data,
    b = d.bot,
    path = props.path
  return (
    <>
      <div>
        <button onClick={() => props.act(() => api(path + '/enabled', { enabled: !b.enabled }))}>
          {b.enabled ? 'Pause Pod' : 'Enable Pod'}
        </button>
        <PodComputer agent={b} />
        <a href={path + '/export'} download>
          Export Pod data
        </a>
      </div>
      <form
        onSubmit={(e) => {
          const f = formData(e)
          return props.act(
            () => api(path + '/reviewer-model', { model: f.get('model') || null }),
            'Reviewer saved.',
          )
        }}
      >
        <label>
          Completion reviewer model
          <input name="model" value={b.reviewerModel ?? ''} placeholder="Use the Pod model" />
        </label>
        <button>Save reviewer</button>
      </form>
      <form
        onSubmit={(e) => {
          const days = formData(e).get('days')
          return props.act(
            () => api(path + '/retention', { days: days ? Number(days) : null }),
            'Retention saved.',
          )
        }}
      >
        <label>
          Run retention in days
          <input
            type="number"
            name="days"
            min="1"
            value={b.retentionDays ?? ''}
            placeholder="Keep indefinitely"
          />
        </label>
        <button>Save retention</button>
      </form>
      <RunControls {...props} />
      <Settings path={path} />
      <Connections path={path} />
    </>
  )
}

export function RunControls(props) {
  const [runId, setRun] = createSignal('')
  const run = () => props.data.runs.find((r) => r.id === runId()),
    runPath = () => '/api/runs/' + encodeURIComponent(runId())
  return (
    <>
      <label>
        Manage a run
        <select value={runId()} onChange={(e) => setRun(e.currentTarget.value)}>
          <option value="">Choose a run</option>
          {props.data.runs.map((r) => (
            <option value={r.id}>
              {r.status} · {r.prompt || r.id}
            </option>
          ))}
        </select>
      </label>
      <Show when={run()} keyed>
        {(r) => (
          <>
            <p>
              {stamp(r.createdAt)} · {r.status}
            </p>
            <Show when={['running', 'queued', 'waiting'].includes(r.status)}>
              <button onClick={() => props.act(() => api(runPath() + '/cancel', {}))}>Cancel run</button>
            </Show>
            <Show when={r.acceptsGuidance}>
              <form
                onSubmit={(e) => {
                  const f = formData(e)
                  return props.act(
                    () =>
                      api(runPath() + '/messages', {
                        message: f.get('message'),
                        messageId: crypto.randomUUID(),
                      }),
                    'Guidance submitted.',
                  )
                }}
              >
                <label>
                  Guidance
                  <textarea name="message" required />
                </label>
                <button>Send guidance</button>
              </form>
            </Show>
            <Show when={r.needsReconciliation && !r.hasOwner}>
              <form
                onSubmit={(e) => {
                  const f = formData(e)
                  return props.act(
                    () => api(runPath() + '/reconcile', { evidence: f.get('evidence') }),
                    'Reconciliation recorded.',
                  )
                }}
              >
                <label>
                  What did you verify?
                  <textarea name="evidence" required />
                </label>
                <button>Reconcile effects</button>
              </form>
            </Show>
            <Show when={['blocked', 'failed'].includes(r.status) && !r.needsReconciliation && !r.hasOwner}>
              <button onClick={() => {
                const blocked = r.status === 'blocked'
                if (blocked && !confirm('Have you verified the effects of the blocked run and confirmed it can be retried?')) return
                return props.act(() => api(runPath() + '/retry', { reconciled: blocked }), 'Retry queued.')
              }}>
                Retry run
              </button>
            </Show>
            <a
              href={
                (props.tab === 'Room tasks'
                  ? props.path + '/run-controls/' + encodeURIComponent(r.id)
                  : runPath()) + '/transcript'
              }
              download="transcript.json"
            >
              Download transcript
            </a>
          </>
        )}
      </Show>
    </>
  )
}
