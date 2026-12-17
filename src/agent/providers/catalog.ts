import type { ProviderConfig } from '../../types/provider.js'
import { deepSeekEndpoint, deepSeekKey } from './endpoint.js'
export { checkedProviderUrl } from './endpoint.js'

/** The exact ID is shown in the picker and may be sent to the selected provider. */
export function catalogModelId(value: unknown): string | undefined {
  if (typeof value !== 'string' || /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(value)) return
  return value.trim() || undefined
}

export function catalogModelIds(ids: readonly unknown[]): string[] {
  return [...new Set(ids.map(catalogModelId).filter(id => id !== undefined))]
}

/** Catalog access does not guarantee that a model accepts inference requests. */
export async function listDeepSeekModels(
  config: ProviderConfig,
  fetchImpl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> = globalThis.fetch,
  timeoutMs = 8_000,
  signal?: AbortSignal,
): Promise<string[]> {
  const url = new URL(deepSeekEndpoint(config))
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/models`
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; controller.abort() }, timeoutMs)
  try {
    const apiKey = deepSeekKey(config)
    const response = await fetchImpl(url, {
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
      redirect: 'error',
      signal: signal ? AbortSignal.any([controller.signal, signal]) : controller.signal,
    })
    if (response.status === 401 || response.status === 403) throw Object.assign(new Error('provider authentication rejected'), { status: response.status })
    if (response.status === 408 || response.status === 504) throw Object.assign(new Error('provider request timed out'), { status: response.status })
    if (!response.ok) throw Object.assign(new Error('provider catalog request failed'), { status: response.status })
    const body = await response.json() as { data?: Array<{ id?: unknown }> }
    const models = Array.isArray(body.data) ? catalogModelIds(body.data.map(item => item?.id)) : []
    if (!models.length) throw new Error('provider returned no model catalog entries')
    return models
  } catch (error) {
    if (timedOut) throw Object.assign(new Error('provider catalog request timed out'), { code: 'ETIMEDOUT' })
    throw error
  } finally {
    clearTimeout(timer)
  }
}
