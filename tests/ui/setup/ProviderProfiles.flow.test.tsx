import { expect, it } from 'bun:test'
import { PassThrough } from 'node:stream'
import { renderSync } from '../../../src/ink/root.js'
import ProviderProfiles from '../../../src/ui/setup/ProviderProfiles.js'
import { loadProviderProfiles, saveProviderProfiles } from '../../../src/utils/providerProfiles.js'
import { terminalText } from '../../helpers/terminalText.js'
import { waitFor } from '../../helpers/waitFor.js'

class Terminal extends PassThrough {
  isTTY = true
  isRaw = false
  columns = 80
  rows = 24
  setRawMode(value: boolean) { this.isRaw = value; return this }
  ref() { return this }
  unref() { return this }
}

it('switching a gateway invalidates its key, masks query strings and requires a replacement before save', async () => {
  const input = new Terminal()
  const output = new Terminal()
  output.resume()
  const stdout = output as unknown as NodeJS.WriteStream
  await saveProviderProfiles([{ id: 'one', name: 'Work', provider: 'deepseek', apiKey: 'old-private', baseURL: 'https://old.invalid/v1?tenant=private-value' }])
  const instance = renderSync(<ProviderProfiles theme="dark" activeProfileId="one" onBack={() => {}} onActivate={async () => 'active'} onTest={async () => []} />, {
    stdin: input as unknown as NodeJS.ReadStream, stdout, stderr: stdout, exitOnCtrlC: false, patchConsole: false,
  })
  const screen = () => terminalText(stdout)
  const see = (text: string) => waitFor(() => screen().includes(text), text)
  const press = async (key: string, expected: string) => { input.write(key); await see(expected) }
  try {
    await see('› Work')
    expect(screen()).not.toContain('private-value')
    await press('e', '› Profile name')
    for (const field of ['Provider', 'Preferred model', 'Image input', 'Base URL']) await press('\x1b[B', '› ' + field)
    await press('\r', 'Esc cancel field')
    expect(screen()).not.toContain('private-value')
    await press('http://other.invalid', 'other.invalid')
    await press('\r', 'HTTPS')
    await press('\x1b', 'Esc cancels')
    await press('\r', 'Esc cancel field')
    await press('https://new.invalid', 'new.invalid')
    await press('\r', 'Key cleared')
    await press('s', 'API key')
    expect((await loadProviderProfiles())[0]?.baseURL).toContain('old.invalid')
    await press('\x1b[B', '› API key')
    await press('\r', 'Esc cancel field')
    await press('replacement', '•••••••••••')
    expect(screen()).not.toContain('replacement')
    await press('\r', 'Esc cancels')
    await press('s', 'Saved Work')
    expect((await loadProviderProfiles())[0]).toMatchObject({ baseURL: 'https://new.invalid/v1', apiKey: 'replacement' })
    expect(screen()).not.toContain('old-private')
  } finally {
    output.isTTY = false
    instance.unmount()
    instance.cleanup()
  }
})
