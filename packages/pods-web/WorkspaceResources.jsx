import { useText } from '@openbot/ui/text'
import { createSignal, Show } from 'solid-js'
import { api } from './runtime'

const stamp = (value) => (value ? new Date(value).toLocaleString() : 'No expiry')
function localDate(value) {
  if (!value) return ''
  const date = new Date(value)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
const readDate = (input, saved) => !input ? null : input === localDate(saved) ? saved : new Date(input).getTime()
const entry = (event) => {
  event.preventDefault()
  return Object.fromEntries(new FormData(event.currentTarget))
}
const sub = (base, value) => base + '/' + encodeURIComponent(value)
const newKey = () => crypto.randomUUID()

export function Notes(props) {
  const { t } = useText()
  const [editing, edit] = createSignal(null)
  const base = props.path + '/notes'
  function save(e, n) {
    const f = entry(e)
    return props.act(
      () =>
        api(n.id ? sub(base, n.id) : base, {
          content: f.content,
          source: f.source,
          expiresAt: readDate(f.expires, n.expiresAt),
          version: n.version,
        }),
      'Note saved.',
    )
  }
  return (
    <>
      <button type="button" onClick={() => edit({})}>
        New note
      </button>
      <Show when={editing()} keyed>
        {(n) => (
          <form onSubmit={(e) => save(e, n)}>
            <label>
              {t('workflow.note.title')}
              <textarea required name="content" value={n.content ?? ''} />
            </label>
            <label>
              {t('marketplace.skills.sourceLabel')}
              <input required name="source" value={n.source ?? 'Workspace'} />
            </label>
            <label>
              Expires at
              <input type="datetime-local" name="expires" value={localDate(n.expiresAt)} />
            </label>
            <div>
              <button>Save note</button>
              <button type="button" onClick={() => edit(null)}>
                {t('common.cancel')}
              </button>
            </div>
          </form>
        )}
      </Show>
      <ul>
        {props.data.notes.map((n) => (
          <li>
            <p>{n.content}</p>
            <small>
              {n.source} · v{n.version} · {stamp(n.expiresAt)}
            </small>
            <div>
              <button onClick={() => edit(n)}>{t('common.edit')}</button>
              <button
                onClick={() =>
                  confirm('Remove this note?') &&
                  props.act(() => api(sub(base, n.id) + '/remove', { version: n.version }), 'Note removed.')
                }
              >
                {t('common.remove')}
              </button>
            </div>
          </li>
        ))}
      </ul>
      <Show when={!props.data.notes.length && !editing()}>
        <p>No saved notes.</p>
      </Show>
    </>
  )
}

function RoutineForm(props) {
  const { t, format } = useText()
  const r = props.routine,
    s = r.schedule ?? { kind: 'interval', everyMs: 3600000 }
  const [kind, changeKind] = createSignal(s.kind),
    [skill, setSkill] = createSignal(r.procedureId ?? '')
  const requiredInputs = () => [
    ...new Set(
      (props.skills.find((p) => p.id === skill())?.steps ?? []).flatMap((step) =>
        step.input ? [step.input] : [],
      ),
    ),
  ]
  const occurrence = newKey()
  function submit(event) {
    const form = event.currentTarget,
      f = entry(event),
      schedule = { kind: kind() }
    if (kind() === 'once') schedule.at = readDate(f.at, s.at)
    if (kind() === 'interval') schedule.everyMs = Math.round(Number(f.minutes) * 60000)
    if (kind() === 'event') schedule.topic = f.topic
    if (kind() === 'daily') {
      const [hour, minute] = f.clock.split(':').map(Number)
      Object.assign(schedule, { hour, minute, timeZone: f.zone })
      const days = [...new FormData(form).getAll('day')].map(Number)
      if (days.length !== 7) schedule.weekdays = days
    }
    if (kind() !== 'once' && f.ends) schedule.endsAt = readDate(f.ends, s.endsAt)
    const payload = {
      name: f.name,
      prompt: f.prompt,
      schedule,
      ...(skill()
        ? { procedureInputs: Object.fromEntries(requiredInputs().map((key) => [key, f['input-' + key]])) }
        : {}),
      ...(r.id
        ? { version: r.version, procedureId: skill() || null }
        : { occurrenceId: occurrence, ...(skill() ? { procedureId: skill() } : {}) }),
    }
    return props.act(() => api(r.id ? sub(props.base, r.id) : props.base, payload), 'Routine saved.')
  }
  return (
    <form onSubmit={submit}>
      <label>
        Routine name
        <input required name="name" value={r.name ?? ''} />
      </label>
      <label>
        {t('agentSettings.instructions')}
        <textarea required name="prompt" value={r.prompt ?? ''} />
      </label>
      <label>
        {t('routine.picker.schedule')}
        <select value={kind()} onChange={(e) => changeKind(e.currentTarget.value)}>
          {['once', 'interval', 'daily', 'event'].map((k) => (
            <option value={k} selected={k === kind()}>
              {k}
            </option>
          ))}
        </select>
      </label>
      <Show when={kind() === 'once'}>
        <label>
          Run at
          <input required type="datetime-local" name="at" value={localDate(s.at)} />
        </label>
      </Show>
      <Show when={kind() === 'interval'}>
        <label>
          Interval in minutes
          <input
            required
            type="number"
            min="1"
            max="525600"
            step="any"
            name="minutes"
            value={(s.everyMs ?? 3600000) / 60000}
          />
        </label>
      </Show>
      <Show when={kind() === 'daily'}>
        <label>
          {t('routine.picker.time')}
          <input
            required
            type="time"
            name="clock"
            value={String(s.hour ?? 9).padStart(2, '0') + ':' + String(s.minute ?? 0).padStart(2, '0')}
          />
        </label>
        <label>
          Time zone
          <input required name="zone" value={s.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone} />
        </label>
        <fieldset>
          <legend>{t('routine.weekday.days')}</legend>
          {[0, 1, 2, 3, 4, 5, 6].map((i) => (
            <label>
              <input type="checkbox" name="day" value={i} checked={!s.weekdays || s.weekdays.includes(i)} />
              {format.date(Date.UTC(2023, 0, 1 + i), { weekday: 'short', timeZone: 'UTC' })}
            </label>
          ))}
        </fieldset>
      </Show>
      <Show when={kind() === 'event'}>
        <label>
          Event topic
          <input required name="topic" value={s.topic ?? ''} />
        </label>
      </Show>
      <Show when={kind() !== 'once'}>
        <label>
          Ends at
          <input type="datetime-local" name="ends" value={localDate(s.endsAt)} />
        </label>
      </Show>
      <label>
        {t('usage.breakdown.skill')}
        <select value={skill()} onChange={(e) => setSkill(e.currentTarget.value)}>
          <option value="">No skill</option>
          {props.skills
            .filter((p) => p.status === 'ready' || p.id === skill())
            .map((p) => (
              <option value={p.id} selected={p.id === skill()}>
                {p.name}
              </option>
            ))}
        </select>
      </label>
      {requiredInputs().map((key) => (
        <label>
          {key}
          <input name={'input-' + key} required value={r.procedureInputs?.[key] ?? ''} />
        </label>
      ))}
      <div>
        <button>Save routine</button>
        <button type="button" onClick={props.cancel}>
          {t('common.cancel')}
        </button>
      </div>
    </form>
  )
}
function RoutineHistory(props) {
  const [history, setHistory] = createSignal(null),
    [error, setError] = createSignal('')
  return (
    <>
      <button
        onClick={async () => {
          try {
            setHistory(await api(props.path + '/runs'))
            setError('')
          } catch (err) {
            setError(err.message)
          }
        }}
      >
        Run history
      </button>
      <Show when={error()}>
        <p role="alert">{error()}</p>
      </Show>
      <Show when={history()}>
        {(rows) => (
          <p>
            {rows().length
              ? rows()
                  .map((r) => stamp(r.createdAt) + ' · ' + r.status)
                  .join('\n')
              : 'No runs yet.'}
          </p>
        )}
      </Show>
    </>
  )
}
export function Routines(props) {
  const { t } = useText()
  const base = props.path + '/routines'
  const [editing, edit] = createSignal(props.data.routines.find((r) => r.id === props.initial) ?? null)
  return (
    <>
      <button onClick={() => edit({})}>{t('routine.calendar.new')}</button>
      <Show when={editing()} keyed>
        {(r) => (
          <RoutineForm
            base={base}
            routine={r}
            skills={props.data.procedures}
            act={props.act}
            cancel={() => edit(null)}
          />
        )}
      </Show>
      <ul>
        {props.data.routines.map((r) => (
          <li>
            <strong>{r.name}</strong>
            <small>
              {r.enabled ? 'Enabled' : 'Paused'} · {r.schedule.kind} · v{r.version}
              {r.nextAt ? ' · Next ' + stamp(r.nextAt) : ''}
            </small>
            <div>
              <button onClick={() => edit(r)}>{t('common.edit')}</button>
              <button
                onClick={() => props.act(() => api(sub(base, r.id), { version: r.version, enabled: !r.enabled }))}
              >
                {r.enabled ? 'Pause' : 'Enable'}
              </button>
              <button
                onClick={() =>
                  props.act(() => api(sub(base, r.id) + '/test', { occurrenceId: newKey() }), 'Test queued.')
                }
              >
                {t('mcp.panel.testTitle')}
              </button>
              <button
                onClick={() =>
                  props.act(() => api(sub(base, r.id) + '/run', { occurrenceId: newKey() }), 'Run queued.')
                }
              >
                {t('workflow.trigger.runNow')}
              </button>
              <button
                onClick={() =>
                  confirm('Delete this routine?') &&
                  props.act(() => api(sub(base, r.id) + '/delete', { version: r.version }))
                }
              >
                {t('common.delete')}
              </button>
            </div>
            <RoutineHistory path={sub(base, r.id)} />
          </li>
        ))}
      </ul>
      <Show when={!props.data.routines.length && !editing()}>
        <p>No routines scheduled.</p>
      </Show>
    </>
  )
}
export function Skills(props) {
  const [manifest, setManifest] = createSignal(null),
    [issue, setIssue] = createSignal('')
  let readRevision = 0
  const base = props.path + '/procedures'
  const runs = props.data.runs.filter((r) => r.status === 'completed')
  return (
    <>
      <form
        onSubmit={(e) => {
          const f = entry(e)
          return props.act(() => api(base, { name: f.name, runId: f.run }), 'Skill saved.')
        }}
      >
        <label>
          Skill name
          <input name="name" required placeholder="weekly-review" />
        </label>
        <label>
          Completed demonstration
          <select name="run" required>
            <option value="">Choose a run</option>
            {runs.map((r) => (
              <option value={r.id}>
                {stamp(r.createdAt)} · {r.prompt}
              </option>
            ))}
          </select>
        </label>
        <button disabled={!runs.length}>Learn from demonstration</button>
      </form>
      <ul>
        {props.data.procedures.map((p) => (
          <li>
            <strong>{p.name}</strong>
            <small>
              {p.steps.length} steps · {p.status.replace('_', ' ')}
            </small>
            <div>
              <button
                onClick={async () => {
                  const revision = ++readRevision
                  setManifest(null)
                  setIssue('')
                  try {
                    const r = await fetch(sub(base, p.id))
                    if (!r.ok) throw Error('Skill unavailable')
                    const content = await r.text()
                    if (revision === readRevision) setManifest({ name: p.name, content })
                  } catch (err) {
                    if (revision === readRevision) setIssue(err.message)
                  }
                }}
              >
                Read skill
              </button>
              <a download="SKILL.md" href={sub(base, p.id)}>
                Download SKILL.md
              </a>
            </div>
          </li>
        ))}
      </ul>
      <Show when={issue()}>
        <p role="alert">{issue()}</p>
      </Show>
      <Show when={manifest()}>
        {(skill) => <><h3>{skill().name}</h3><pre>{skill().content}</pre></>}
      </Show>
      <Show when={!props.data.procedures.length}>
        <p>No saved skills. A completed run with a recorded browser demonstration can become a reusable skill.</p>
      </Show>
    </>
  )
}
export function Artifacts(props) {
  const { t } = useText()
  const base = props.path + '/artifacts',
    [editing, edit] = createSignal(null),
    [issue, setIssue] = createSignal('')
  let openRevision = 0
  function select(artifact) {
    openRevision++
    edit(artifact)
    setIssue('')
  }
  async function open(name) {
    const revision = ++openRevision
    setIssue('')
    try {
      const artifact = await api(sub(base, name))
      if (revision === openRevision) edit(artifact)
    } catch (err) {
      if (revision === openRevision) setIssue(err.message)
    }
  }
  return (
    <>
      <button onClick={() => select({ name: '', content: '', version: 0 })}>New artifact</button>
      <Show when={issue()}>
        <p role="alert">{issue()}</p>
      </Show>
      <Show when={editing()} keyed>
        {(a) => (
          <form
            onSubmit={(e) => {
              const f = entry(e)
              return props.act(
                () => api(sub(base, f.name), { version: a.version, content: f.content }),
                'Artifact saved.',
              )
            }}
          >
            <label>
              Artifact name
              <input name="name" required readonly={!!a.version} value={a.name} />
            </label>
            <label>
              Content
              <textarea name="content" required rows="8" value={a.content} />
            </label>
            <div>
              <button>Save artifact</button>
              <button type="button" onClick={() => select(null)}>
                {t('common.cancel')}
              </button>
              <Show when={a.version}>
                <button
                  type="button"
                  onClick={() => {
                    const url = URL.createObjectURL(new Blob([a.content], { type: 'text/plain' }))
                    const link = document.createElement('a')
                    link.download = a.name
                    link.href = url
                    link.click()
                    setTimeout(() => URL.revokeObjectURL(url), 1000)
                  }}
                >
                  Download saved version
                </button>
              </Show>
            </div>
          </form>
        )}
      </Show>
      <ul>
        {props.data.artifacts.map((a) => (
          <li>
            <strong>{a.name}</strong>
            <small>
              v{a.version} · {stamp(a.updatedAt)}
            </small>
            <div>
              <button onClick={() => open(a.name)}>Open artifact</button>
              <button
                onClick={() =>
                  confirm('Remove this room artifact?') &&
                  props.act(() => api(sub(base, a.name) + '/remove', { version: a.version }))
                }
              >
                {t('common.remove')}
              </button>
            </div>
          </li>
        ))}
      </ul>
      <Show when={!props.data.artifacts.length && !editing()}>
        <p>No shared artifacts.</p>
      </Show>
    </>
  )
}
