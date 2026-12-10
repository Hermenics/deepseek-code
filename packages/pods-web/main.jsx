import { render } from '@solidjs/web'
import { createSignal, onCleanup, onSettled, Show } from 'solid-js'
import { Toaster, Button } from '@openbot/ui'
import { AppLoadingScreen } from '@openbot/ui/features/account/AppLoadingScreen'
import { startupLoadingScene } from '../src/renderer/src/startup-animation-preference'
import { WebWorkspace } from '../src/renderer/src/features/web-client/WebWorkspace'
import { resolveLocale, formatLocale } from '@openbot/i18n'
import { createWebLanguagePreference } from '../src/renderer/src/features/web-client/web-language-preference'
import { applySidebarLayoutAction } from '../src/renderer/src/preview/mock-sidebar-layout'
import { StaticI18nProvider } from '../src/renderer/src/i18n-context'
import { ChatChartProvider } from '../src/renderer/src/features/conversation/chat-chart'
import { createWebAppearancePreference } from '../src/renderer/src/features/web-client/web-appearance-preference'
import '../src/renderer/src/features/web-client/web-client.css'
import './pods.css'
import './workspace.css'
import podMark from './dsc-logo.png'
import { GuestRoom } from './GuestRoom'
import { api, podsRuntime } from './runtime'

function App() {
  const [ready, setReady] = createSignal(false)
  const [checking, setChecking] = createSignal(true)
  const [error, setError] = createSignal('')
  const theme = createWebAppearancePreference()
  const language = createWebLanguagePreference()
  async function check() {
    try { await api('/api/pods'); setReady(true) }
    catch (err) { setReady(false); if (err.status !== 401) setError(err.message) }
    finally { setChecking(false) }
  }
  async function signIn(event) {
    event.preventDefault()
    const form = event.currentTarget
    try {
      await api('/api/login', { token: new FormData(form).get('token') })
      form.reset(); setError(''); await check()
    } catch (err) { setError(err.message) }
  }
  async function authenticateLocation() {
    const url = new URL(location.href)
    const token = new URLSearchParams(url.hash.slice(1)).get('token')
    if (token || url.searchParams.has('token')) {
      url.searchParams.delete('token'); url.hash = ''
      history.replaceState(null, '', url.pathname + url.search)
      if (token) try { await api('/api/login', {token}) } catch (err) { setError(err.message) }
    }
    await check()
  }
  onSettled(authenticateLocation)
  window.addEventListener('hashchange', authenticateLocation)
  onCleanup(() => window.removeEventListener('hashchange', authenticateLocation))
  const endSession = () => setReady(false)
  window.addEventListener('pods-session-ended', endSession)
  onCleanup(() => window.removeEventListener('pods-session-ended', endSession))
  return <StaticI18nProvider locale={resolveLocale(language.language(),navigator.language)} formatLocale={formatLocale(language.language(),navigator.language)}><ChatChartProvider>
    <div class="web-app"><Toaster/>
      <Show when={!checking()} fallback={<AppLoadingScreen scene={startupLoadingScene()} title="Loading DeepSeek Pods" />}><Show when={ready()} fallback={
        <main class="pods-sign-in">
          <div class="pods-arrival-art" aria-hidden="true" />
          <form onSubmit={signIn}>
          <img class="pods-auth-mark" src={podMark} alt="" />
          <h1>DeepSeek Pods</h1><label>Panel access token<input type="password" name="token" required autocomplete="current-password" /></label>
          <Button type="submit">Sign in</Button><Show when={error()}><p role="alert">{error()}</p></Show>
        </form></main>}>
        <WebWorkspace accountId="deepseek-local" accountName="You" language={language.language()} onChangeLanguage={language.setLanguage}
          appearance={theme.appearance()} onChangeAppearance={theme.setAppearance}
          accountFetch={async () => Response.json({error:'This workspace uses your local DeepSeek account.'},{status:404})}
          createRuntime={(id,events)=>podsRuntime(id,events,applySidebarLayoutAction)} onSessionCheck={check}
          onLogout={async()=>{await api('/api/logout', {}); setReady(false)}} />
      </Show></Show>
    </div></ChatChartProvider></StaticI18nProvider>
}
render(() => location.pathname === '/room-guest' ? <GuestRoom/> : <App/>, document.getElementById('root'))
