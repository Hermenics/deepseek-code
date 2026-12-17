import { isIP } from 'node:net'
import type { ProviderConfig } from '../../types/provider.js'
import { logForDebugging } from '../../utils/debug.js'

/**
 * DeepSeek's own API answers at the host root. It is the exception, and the
 * reason a bare host cannot simply be assumed to need a version segment.
 */
const DEEPSEEK_API_HOSTS = new Set(['api.deepseek.com'])

/**
 * Give a base URL the path the OpenAI client expects to find.
 *
 * The client appends `/chat/completions` to whatever it is handed, so the
 * version segment has to already be part of the base. DeepSeek's native API
 * serves at the host root and needs none; every OpenAI-compatible server —
 * vLLM, llama.cpp, LM Studio, Ollama, LiteLLM, and the hand-rolled proxies
 * people put in front of other vendors — serves under `/v1`. A host typed
 * with no path is therefore nearly always one of the latter, and leaving it
 * bare produces a bodyless 404 that says nothing about what went wrong.
 *
 * A base URL that already carries a path is left exactly as written, because
 * at that point the person has said where to go.
 */
export function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed === '') return trimmed
  // People leave the scheme off far more often than they mean plain HTTP.
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`

  let url: URL
  try {
    url = new URL(withScheme)
  } catch {
    // Not something we can reason about; hand it over untouched rather than
    // mangling an input we do not understand.
    return withScheme
  }

  const path = url.pathname.replace(/\/+$/, '')
  if (path !== '') return `${url.origin}${path}${url.search}`
  if (DEEPSEEK_API_HOSTS.has(url.hostname)) return `${url.origin}${url.search}`

  const normalized = `${url.origin}/v1${url.search}`
  logForDebugging('Base URL has no path, using /v1 for the OpenAI-compatible server')
  return normalized
}

function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (normalized === 'localhost' || normalized.endsWith('.localhost')) return true
  if (isIP(normalized) === 4) return normalized.split('.')[0] === '127'
  return normalized === '::1'
}

/** Validate the destination before accepting a key. Never include the address in an error. */
export function checkedProviderUrl(raw: string): string {
  const value = raw.trim()
  const hasScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(value)
  // Match the application's existing base-URL interpretation, then refuse
  // credentialed probes if that interpretation would use remote plaintext.
  if (!value || /[\s\\#]/.test(value)) throw new Error('Invalid URL. Enter a base URL without spaces or a fragment.')
  let url: URL
  try {
    url = new URL(hasScheme ? value : `http://${value}`)
  } catch {
    throw new Error('Invalid URL. Enter a host and optional port, e.g. localhost:8080.')
  }
  if (url.username || url.password) throw new Error('Invalid URL. Enter credentials separately.')
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopbackHostname(url.hostname))) {
    throw new Error('Provider configuration is incomplete: remote endpoints must use HTTPS')
  }
  return normalizeBaseUrl(url.href)
}

export const OFFICIAL_API = 'https://api.deepseek.com'

/** Omit URL userinfo and query values from the terminal, including during edits. */
export function displayEndpoint(raw: string): string {
  return raw.replace(/^(.*?:\/\/)?[^\s/?#]*@/, '$1•••@').replace(/[?#].*$/, '?•••')
}

/** Saved profiles are self-contained. Only unprofiled clients use shell defaults. */
export function deepSeekEndpoint(config: Pick<ProviderConfig, 'baseURL' | 'profileId'>): string {
  return checkedProviderUrl(config.baseURL ?? (config.profileId ? undefined : process.env.DEEPSEEK_BASE_URL) ?? OFFICIAL_API)
}

export function deepSeekKey(config: ProviderConfig): string | undefined {
  const key = config.apiKey?.trim()
  if (key) return key
  if (config.profileId) throw new Error('An API key is required for this profile.')
  return process.env.DEEPSEEK_API_KEY
}
