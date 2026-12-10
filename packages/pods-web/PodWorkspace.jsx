import { createSignal, onCleanup, onSettled, Show } from 'solid-js'
import { APP_LANGUAGE_OPTIONS } from '@openbot/i18n/languages'
import { useI18n } from '../src/renderer/src/i18n-context'
import { api } from './runtime'
import { Notes, Routines, Skills, Artifacts } from './WorkspaceResources'
import { Activity, Usage, RoomSettings, RoomSearch, Supervisor, RunControls } from './WorkspaceControls'

import { SharedMemory, OperatorPolicies, Integrations } from './OperatorFeatures'
import { RoomGuests } from './GuestRoom'
import { PodDesktop } from './PodDesktop'

const podTabs = {
  Notes, 'Shared memory': SharedMemory, Routines, Skills, Notifications: Activity, Activity, Usage,
  Policies: OperatorPolicies, Integrations, Desktop: PodDesktop, Supervisor,
}
const roomTabs = { Artifacts, 'Room settings': RoomSettings, 'Room tasks': RunControls, Search: RoomSearch, Guests: RoomGuests }

const sectionKeys = {
  Notes: 'vault.field.notes',
  Routines: 'routine.settings.routines',
  Skills: 'skill.title',
  Notifications: 'notification.toast.region',
  Activity: 'crm.customer.activity',
  Usage: 'usage.panel.title',
  'Room settings': 'channel.settings.title',
  Search: 'common.search',
}

function sectionName(t, section) {
  return sectionKeys[section] ? t(sectionKeys[section]) : section
}

function WorkspacePage(props) {
  const { t } = useI18n()
  const { path, tab } = props
  if (tab === 'Desktop') return (
    <section class="pods-workspace-page" aria-label="Desktop">
      <header><h2>Desktop</h2></header>
      <PodDesktop botId={decodeURIComponent(path.split('/').at(-1))} />
    </section>
  )
  const [data, setData] = createSignal(null)
  const [error, setError] = createSignal('')
  const [busy, setBusy] = createSignal(false)
  const [notice, setNotice] = createSignal('')
  let alive = true
  onCleanup(() => {
    alive = false
  })
  const suffix =
    {
      Guests: '/guests',
      Policies: '/operator',
      Integrations: '/integrations',
      Notifications: '/notifications',
      Activity: '/activity',
      Usage: '/usage',
      'Room tasks': '/run-controls',
      Supervisor: '/workspace',
      Notes: '/workspace',
      Skills: '/workspace',
      Routines: '/workspace',
    }[tab] ?? ''
  async function reload() {
    const next = await api(tab === 'Shared memory' ? '/api/workspace/shared-memory' : path + suffix)
    if (alive) setData(next)
  }
  async function act(fn, confirmation = '') {
    if (busy()) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await fn()
      if (alive) {
        await reload()
        setNotice(confirmation)
      }
    } catch (err) {
      if (alive) setError(err.message)
    } finally {
      if (alive) setBusy(false)
    }
  }
  onSettled(() => {
    void act(() => Promise.resolve())
  })
  const View = (props.room ? roomTabs : podTabs)[tab]
  const keepView = ['Integrations', 'Notifications', 'Activity'].includes(tab)
  const fallback = () => <p>{busy() ? t('common.loading') : ''}</p>
  const render = (value) => (
    <fieldset disabled={busy()}>
      <View data={value()} path={path} tab={tab} act={act} bots={props.bots} initial={props.initial} />
    </fieldset>
  )
  return (
    <section class="pods-workspace-page" aria-label={sectionName(t, tab)}>
      <header>
        <h2>{sectionName(t, tab)}</h2>
        <button type="button" onClick={() => act(() => Promise.resolve())} disabled={busy()}>
          {t('account.usage.refresh')}
        </button>
      </header>
      <Show when={error()}>
        <p role="alert">{error()}</p>
      </Show>
      <Show when={notice()}>
        <p role="status">{notice()}</p>
      </Show>
      {keepView
        ? <Show when={data()} fallback={fallback()}>{render}</Show>
        : <Show when={data()} keyed fallback={fallback()}>{(value) => render(() => value)}</Show>}
    </section>
  )
}

export function PodWorkspace(props) {
  const { t } = useI18n()
  let dialog,
    alive = true
  const [bots, setBots] = createSignal([]),
    [rooms, setRooms] = createSignal([])
  const [scope, setScope] = createSignal(''),
    [tab, setTab] = createSignal('')
  const [error, setError] = createSignal('')
  const room = () => scope().startsWith('g:')
  const tabs = () => Object.keys(room() ? roomTabs : podTabs)
  function select(value, preferred) {
    setScope(value)
    const options = Object.keys(value.startsWith('g:') ? roomTabs : podTabs)
    setTab(options.includes(preferred) ? preferred : options[0])
  }
  async function loadScopes() {
    try {
      const [p, g] = await Promise.all([api('/api/pods'), api('/api/groups')])
      if (!alive) return
      setBots(p.bots)
      setRooms(g.groups)
      setError('')
      const pod = props.initial.bot ?? props.botId ?? p.bots[0]?.id
      const group = props.roomId ?? g.groups[0]?.id
      if ((!props.initial.tab && props.roomId) || (!pod && group)) select('g:' + group, props.initial.tab)
      else if (pod) select('p:' + pod, props.initial.tab)
    } catch (err) {
      if (alive) setError(err.message)
    }
  }
  onSettled(() => {
    dialog.showModal()
    void loadScopes()
  })
  onCleanup(() => {
    alive = false
    if (dialog.open) dialog.close()
  })
  return (
    <dialog
      ref={(el) => {
        dialog = el
      }}
      aria-labelledby="pod-workspace-title"
      class="pod-workspace"
      onClose={props.onClose}
    >
      <header>
        <h1 id="pod-workspace-title">{t('webClient.pane.workspace')}</h1>
        <button type="button" onClick={() => dialog.close()} aria-label={t('common.close')}>
          {t('common.close')}
        </button>
      </header>
      <Show when={error()}>
        <p role="alert">
          {error()} <button onClick={loadScopes}>{t('common.retry')}</button>
        </p>
      </Show>
      <Show
        when={scope()}
        fallback={<p>{error() ? '' : 'Create or select a Pod to manage its workspace.'}</p>}
      >
        <div class="pods-workspace-layout">
          <aside>
            <label>
              Workspace context
              <select value={scope()} onChange={(e) => select(e.currentTarget.value, tab())}>
                <optgroup label="Pods">
                  {bots().map((b) => (
                    <option value={'p:' + b.id} selected={scope() === 'p:' + b.id}>
                      {b.name}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Rooms">
                  {rooms().map((g) => (
                    <option value={'g:' + g.id} selected={scope() === 'g:' + g.id}>
                      {g.name}
                    </option>
                  ))}
                </optgroup>
              </select>
            </label>
            <label>
              {t('settings.language.title')}
              <select
                name="language"
                value={props.language}
                onChange={(e) => props.onChangeLanguage(e.currentTarget.value)}
              >
                {APP_LANGUAGE_OPTIONS.map((option) => (
                  <option value={option.id} selected={option.id === props.language} lang={option.lang}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <nav aria-label="Workspace sections">
              {tabs().map((name) => (
                <button
                  type="button"
                  aria-current={tab() === name ? 'page' : undefined}
                  onClick={() => setTab(name)}
                >
                  {sectionName(t, name)}
                </button>
              ))}
            </nav>
          </aside>
          <Show when={scope() + '|' + tab()} keyed>
            {(key) => {
              const [owner, section] = key.split('|'),
                isRoom = owner.startsWith('g:')
              return (
                <WorkspacePage
                  room={isRoom}
                  tab={section}
                  path={'/api/' + (isRoom ? 'groups/' : 'pods/') + encodeURIComponent(owner.slice(2))}
                  bots={bots()}
                  initial={owner === 'p:' + props.initial.bot ? props.initial.routine : null}
                />
              )
            }}
          </Show>
        </div>
      </Show>
    </dialog>
  )
}
