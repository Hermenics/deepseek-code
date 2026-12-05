import { randomBytes } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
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
  return async (requestSignal?: AbortSignal) => {
    requestSignal?.throwIfAborted()
    signal.throwIfAborted()
    ready ??= new Promise<string>((resolve, reject) => {
      const startup = new AbortController()
      const timeout = setTimeout(() => startup.abort(new Error('The Pods supervisor is busy. Open its existing web panel or stop it and try /pods again.')), 10_000)
      const lifetime = AbortSignal.any([signal, startup.signal])
      void serveBots({
        signal: lifetime,
        web: { hostname: '127.0.0.1', port: 0, token },
        onWebListening(url) { clearTimeout(timeout); resolve(url) },
      }).then(() => reject(lifetime.reason ?? new Error('The Pods supervisor stopped.')), error => {
        if (!lifetime.aborted) console.error('Pods supervisor:', error instanceof Error ? error.message : error)
        reject(error)
      }).finally(() => { clearTimeout(timeout); ready = undefined })
    })
    const url = await ready
    requestSignal?.throwIfAborted()
    signal.throwIfAborted()
    await openPodBrowser(url, token)
    return url
  }
}
