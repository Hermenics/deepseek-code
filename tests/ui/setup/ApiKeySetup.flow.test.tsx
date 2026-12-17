import { waitFor } from '../../helpers/waitFor.js'
import { afterEach, expect, test } from 'bun:test'
import React from 'react'
import { PassThrough } from 'node:stream'
import { terminalText } from '../../helpers/terminalText.js'
import { renderSync } from '../../../src/ink/root.js'
import { ApiKeySetup, loadSavedConfig, type ProviderConfig } from '../../../src/ui/setup/ApiKeySetup.js'

class FakeTerminal extends PassThrough {
  isTTY = true
  isRaw = false
  columns = 100
  rows = 30
  setRawMode(enabled: boolean): this { this.isRaw = enabled; return this }
  ref(): this { return this }
  unref(): this { return this }
}

const originalFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = originalFetch })

/** Renders the setup, answers the official check with `officialApi`, and submits a key; nothing here reaches the save step. */
async function submitKey(officialApi: () => Promise<Response>) {
  globalThis.fetch = officialApi as unknown as typeof fetch
  const stdin = new FakeTerminal()
  const stdout = new FakeTerminal()
  const instance = renderSync(<ApiKeySetup onDone={() => { throw new Error('setup must not finish here') }} />, {
    stdin: stdin as unknown as NodeJS.ReadStream,
    stdout: stdout as unknown as NodeJS.WriteStream,
    stderr: stdout as unknown as NodeJS.WriteStream,
    exitOnCtrlC: false,
    patchConsole: false,
  })
  const press = async (input: string) => { stdin.write(input); await Bun.sleep(input === '\x1b' ? 140 : 40) }
  await Bun.sleep(80)
  await press('\r') // theme
  await press('\r') // DeepSeek API
  await press('sk-gateway-key')
  await press('\r')
  await Bun.sleep(80)
  return {
    screen: () => terminalText(stdout as unknown as NodeJS.WriteStream).replace(/\s+/g, ''),
    press,
    close: () => { stdout.isTTY = false; instance.unmount(); instance.cleanup() },
  }
}

async function submitProvider(
  providerIndex: number,
  fields: string[],
  probeProvider: (config: ProviderConfig) => Promise<string[]>,
  done?: (profile: ProviderConfig) => void,
) {
  const stdin = new FakeTerminal()
  const stdout = new FakeTerminal()
  const instance = renderSync(<ApiKeySetup
    onDone={(_, profile) => { if (done) done(profile); else throw new Error('setup must not finish without an available model') }}
    probeProvider={probeProvider}
  />, {
    stdin: stdin as unknown as NodeJS.ReadStream,
    stdout: stdout as unknown as NodeJS.WriteStream,
    stderr: stdout as unknown as NodeJS.WriteStream,
    exitOnCtrlC: false,
    patchConsole: false,
  })
  const press = async (input: string) => { stdin.write(input); await Bun.sleep(input === '\x1b' ? 140 : 40) }
  await Bun.sleep(80)
  await press('\r') // theme
  for (let i = 0; i < providerIndex; i++) await press('\x1b[B')
  await press('\r') // provider
  for (const field of fields) {
    await press(field)
    await press('\r')
  }
  await Bun.sleep(80)
  return {
    screen: () => terminalText(stdout as unknown as NodeJS.WriteStream).replace(/\s+/g, ''),
    press,
    close: () => { stdout.isTTY = false; instance.unmount(); instance.cleanup() },
  }
}

test('a rejected official key can be corrected without reusing it on a different host', async () => {
  const setup = await submitKey(async () => new Response('{}', { status: 401 }))
  try {
    expect(setup.screen()).toContain('rejected')
    expect(setup.screen()).toContain('Esc')
    expect(setup.screen()).not.toContain('sk-gateway-key')
    await setup.press('\x1b')
    await setup.press('\x1b[B')
    await setup.press('\r')
    expect(setup.screen()).toContain('BaseURL')
  } finally { setup.close() }
})

test('a failed official connection explains how to retry', async () => {
  const setup = await submitKey(async () => { throw new TypeError('fetch failed') })
  try {
    expect(setup.screen()).toContain('retry')
    expect(setup.screen()).not.toContain('sk-gateway-key')
  } finally { setup.close() }
})

test('gateway setup asks for the address before the key and never probes the official service', async () => {
  const calls: [string, string | null][] = []
  globalThis.fetch = (async (url: string | URL, init: RequestInit) => {
    calls.push([String(url), new Headers(init.headers).get('Authorization')])
    return Response.json({ data: [{ id: 'gateway-model' }] })
  }) as unknown as typeof fetch
  const setup = await submitProvider(1, ['localhost:8080', 'gateway-key'], async () => [])
  try {
    expect(calls).toEqual([['http://localhost:8080/v1/models', 'Bearer gateway-key']])
    expect(setup.screen()).not.toContain('gateway-key')
    expect(setup.screen()).toContain('gateway-model')
  } finally { setup.close() }
})

test('invalid gateway addresses stop before the credential field', async () => {
  const setup = await submitProvider(1, ['http://remote.example.org'], async () => [])
  try {
    expect(setup.screen()).toContain('HTTPS')
    expect(setup.screen()).not.toContain('GatewayAPIkey')
  } finally { setup.close() }
})

test('a shell-only key stays out of saved profiles and is not reused after it is unset', async () => {
  const originalKey = process.env.DEEPSEEK_API_KEY
  const originalBase = process.env.DEEPSEEK_BASE_URL
  try {
    process.env.DEEPSEEK_API_KEY = 'temporary-key'
    process.env.DEEPSEEK_BASE_URL = 'https://gateway.invalid/v1'
    const { providerConfig } = await loadSavedConfig()
    expect(providerConfig).toMatchObject({ apiKey: 'temporary-key', baseURL: 'https://gateway.invalid/v1' })
    delete process.env.DEEPSEEK_API_KEY
    delete process.env.DEEPSEEK_BASE_URL
    expect((await loadSavedConfig()).providerConfig).toBeNull()
  } finally {
    if (originalKey === undefined) delete process.env.DEEPSEEK_API_KEY
    else process.env.DEEPSEEK_API_KEY = originalKey
    if (originalBase === undefined) delete process.env.DEEPSEEK_BASE_URL
    else process.env.DEEPSEEK_BASE_URL = originalBase
  }
})

for (const testCase of [
  { provider: 'bedrock', index: 2, fields: ['us-east-1', 'fixture-profile'], expected: { provider: 'bedrock', awsRegion: 'us-east-1', awsProfile: 'fixture-profile' } },
  { provider: 'vertex', index: 3, fields: ['fixture-project', 'us-central1', '/fixture/service-account.json'], expected: { provider: 'vertex', gcpProject: 'fixture-project', gcpLocation: 'us-central1', gcpCredentials: '/fixture/service-account.json' } },
  { provider: 'local', index: 4, fields: ['http://127.0.0.1:11434/v1', 'fixture-model'], expected: { provider: 'local', localBaseUrl: 'http://127.0.0.1:11434/v1', localModel: 'fixture-model' } },
]) {
  test(`${testCase.provider} setup does not finish when its model catalog is empty`, async () => {
    const checked: ProviderConfig[] = []
    const setup = await submitProvider(testCase.index, testCase.fields, async config => {
      checked.push(config)
      return []
    })
    try {
      expect(checked).toHaveLength(1)
      expect(checked[0]).toMatchObject(testCase.expected)
      expect(setup.screen().toLowerCase()).toContain('nomodelswerereturnedby')
    } finally { setup.close() }
  })
}

test('local setup does not finish when its configured model is missing from the model catalog', async () => {
  const setup = await submitProvider(4, ['http://127.0.0.1:11434/v1', 'fixture-model'], async () => ['another-model'])
  try {
    expect(setup.screen().toLowerCase()).toContain('configuredlocalmodel')
  } finally { setup.close() }
})

test('provider setup labels its check as model-catalog connectivity', async () => {
  const setup = await submitProvider(2, ['us-east-1', 'fixture-profile'], () => new Promise(() => {}))
  try {
    expect(setup.screen().toLowerCase()).toContain('catalogconnectivity')
    expect(setup.screen().toLowerCase()).not.toContain('inferencepermission')
  } finally { setup.close() }
})

test('finishing a new gateway does not overwrite a stale account or copy the key into legacy credentials', async () => {
  const { loadFullConfig } = await import('../../../src/utils/credentials.js')
  const { saveProviderProfiles, loadProviderProfiles } = await import('../../../src/utils/providerProfiles.js')
  const { saveUserSettings, loadUserSettings } = await import('../../../src/settings/index.js')
  await saveProviderProfiles([{ id: 'legacy-default', name: 'Old', provider: 'deepseek', apiKey: 'previous-key' }])
  await saveUserSettings({ provider: { activeProfileId: 'missing' } })
  const stale = await loadSavedConfig()
  expect(stale.providerConfig).toBeNull()
  expect(stale.configurationError).toMatch(/profile/i)
  globalThis.fetch = (async () => Response.json({ data: [{ id: 'model-a' }] })) as unknown as typeof fetch
  let selected: ProviderConfig | undefined
  const setup = await submitProvider(1, ['localhost:8080?tenant=secret-tenant', 'gateway-key'], async () => [], profile => { selected = profile })
  try {
    await setup.press('\r')
    await waitFor(() => Boolean(selected), 'gateway setup completed')
    expect(selected?.model).toBe('model-a')
    const profiles = await loadProviderProfiles()
    expect(profiles).toHaveLength(2)
    expect(profiles[0]?.apiKey).toBe('previous-key')
    expect(profiles[1]?.apiKey).toBe('gateway-key')
    expect((await loadFullConfig()).DEEPSEEK_API_KEY).toBeUndefined()
    expect(JSON.stringify(await loadUserSettings())).not.toContain('secret-tenant')
    expect((await loadSavedConfig()).providerConfig?.profileId).toBe(profiles[1]?.id)
    const { runDoctor } = await import('../../../src/doctor.js')
    const report = await runDoctor()
    expect(report.checks.find(item => item.name === 'Credentials')?.ok).toBe(true)
    expect(JSON.stringify(report)).not.toContain('gateway-key')
  } finally { setup.close() }
})
