import { randomBytes } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { BotStore } from './store.js'
import { startBotWebServer } from './web.js'
import { serveBots } from './service.js'

const exec = promisify(execFile)
export async function openPodBrowser(url: string, token: string): Promise<void> {
  const link = url + '/#token=' + encodeURIComponent(token)
  const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'rundll32' : 'xdg-open'
  try { await exec(opener, process.platform === 'win32' ? ['url.dll,FileProtocolHandler', link] : [link], { timeout: 10000 }) }
  catch { throw new Error('Could not launch the browser. Use deepseek pods serve --web --no-open with DEEPSEEK_BOTS_TOKEN on a headless host.') }
}

// Multiple /pods commands in one terminal share the supervisor and its worker leases.
export function createPodWorkspace(signal: AbortSignal) {
  let ready: Promise<string> | undefined
  const token = process.env.DEEPSEEK_BOTS_TOKEN || randomBytes(32).toString('hex')
  return async () => {
    ready ??= (async () => {
      const store = await BotStore.open({}, signal)
      let panel
      try { signal.throwIfAborted(); panel = startBotWebServer(store, { hostname: '127.0.0.1', port: 0, token }) }
      catch (error) { store.close(); throw error }
      signal.addEventListener('abort', () => { panel.server.stop(true); store.close() }, { once: true })
      // The service lease elects a single worker supervisor, including when one is already running.
      void serveBots({ signal }).catch(error => {
        if (!signal.aborted) console.error('Pods supervisor:', error instanceof Error ? error.message : error)
      })
      return panel.url
    })().catch(error => { ready = undefined; throw error })
    const url = await ready
    await openPodBrowser(url, token)
    return url
  }
}
