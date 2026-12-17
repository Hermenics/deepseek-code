import { describe, expect, it } from 'bun:test'
import { afterKeyCheck } from '../src/ui/setup/deepseekHealth.js'
import { checkedProviderUrl, listDeepSeekModels } from '../src/agent/providers/catalog.js'

describe('API key setup', () => {
  it('finishes on a working official key and never reuses a failed key at another address', () => {
    expect(afterKeyCheck('ok')).toEqual({ next: 'complete' })
    for (const status of ['auth-error', 'unreachable', 'service-error'] as const) {
      expect(afterKeyCheck(status).next).toBe('error')
    }
  })

  it('validates the destination before asking for credentials', () => {
    expect(checkedProviderUrl('localhost:8000')).toBe('http://localhost:8000/v1')
    expect(checkedProviderUrl('http://[::1]:8000/test/')).toBe('http://[::1]:8000/test')
    expect(checkedProviderUrl('https://api.deepseek.com')).toBe('https://api.deepseek.com')
    for (const url of ['http://remote.example.org', 'https://user:secret@example.org', 'ftp://localhost', 'https://example.org/#key', 'http://']) {
      expect(() => checkedProviderUrl(url)).toThrow()
    }
  })

  it('keeps the key on its intended endpoint and lists only usable models', async () => {
    const ids = await listDeepSeekModels({ provider: 'deepseek', baseURL: 'localhost:3000', apiKey: 'test' }, async (url, init) => {
      expect(String(url)).toBe('http://localhost:3000/v1/models')
      expect(init?.redirect).toBe('error')
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer test')
      return Response.json({ data: [{ id: 'one' }, {}, { id: 'one' }, { id: 'two' }, { id: 'three\nlines' }, { id: 'four\u202e' }] })
    })
    expect(ids).toEqual(['one', 'two'])
  })
})

it('does not follow a catalog redirect to a second HTTP server', async () => {
  const requests: string[] = []
  const other = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch() {
    requests.push('other')
    return Response.json({ data: [{ id: 'unexpected' }] })
  } })
  const gateway = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch(request) {
    requests.push(request.headers.get('authorization') === 'Bearer temporary' ? 'gateway' : 'missing')
    return Response.redirect(new URL('/models', other.url).href, 307)
  } })
  try {
    await expect(listDeepSeekModels({ provider: 'deepseek', baseURL: gateway.url.href, apiKey: 'temporary' })).rejects.toThrow()
    expect(requests).toEqual(['gateway'])
  } finally {
    await Promise.all([gateway.stop(true), other.stop(true)])
  }
})

it('never sends the OpenAI SDK placeholder as authorization to a keyless local model', async () => {
  const { createLLMClient } = await import('../src/agent/llmClient.js')
  const requests: Array<string | null> = []
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch(request) {
    requests.push(request.headers.get('authorization'))
    return Response.json({ data: [{ id: 'test-model' }] })
  } })
  try {
    await createLLMClient({ provider: 'local', localBaseUrl: server.url.href }).models.list()
    expect(requests).toEqual([null])
  } finally { await server.stop(true) }
})

it('keeps a saved profile independent of shell credentials and host overrides', async () => {
  const saved = { ...process.env }
  try {
    process.env.DEEPSEEK_API_KEY = 'shell-key'
    process.env.DEEPSEEK_BASE_URL = 'https://env.invalid/v1'
    const requests: Array<[string, string | null]> = []
    const probe = async (url: RequestInfo | URL, init?: RequestInit) => {
      requests.push([String(url), new Headers(init?.headers).get('Authorization')])
      return Response.json({ data: [{ id: 'test' }] })
    }
    await listDeepSeekModels({ provider: 'deepseek', profileId: 'official', apiKey: 'saved-key' }, probe)
    expect(requests).toEqual([['https://api.deepseek.com/models', 'Bearer saved-key']])
    await expect(listDeepSeekModels({ provider: 'deepseek', profileId: 'empty', baseURL: 'https://other.invalid' }, probe)).rejects.toThrow(/key/i)
    expect(requests).toHaveLength(1)
  } finally {
    for (const key of ['DEEPSEEK_API_KEY', 'DEEPSEEK_BASE_URL']) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
  }
})
