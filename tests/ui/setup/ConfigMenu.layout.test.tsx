import { expect, it } from 'bun:test'
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { saveSession, listSessions } from '../../../src/agent/session.js'
import { PassThrough } from 'node:stream'
import { renderSync } from '../../../src/ink/root.js'
import ConfigMenu from '../../../src/ui/setup/ConfigMenu.js'
import { terminalText } from '../../helpers/terminalText.js'
import { waitFor } from '../../helpers/waitFor.js'

class Terminal extends PassThrough {
  isTTY = true
  isRaw = false
  columns = 192
  rows = 46
  setRawMode(value: boolean) { this.isRaw = value; return this }
  ref() { return this }
  unref() { return this }
}

it('uses available rows, moves details alongside the list and keeps selection across resizes', async () => {
  const input = new Terminal()
  const output = new Terminal()
  output.resume()
  const stdout = output as unknown as NodeJS.WriteStream
  const noop = () => {}
  const instance = renderSync(<ConfigMenu currentTheme="dark" currentLanguage={null} enchantEnabled={false}
    onThemeSelect={noop} onLanguageSet={noop} onEnchantToggle={noop} onClose={noop} />, {
    stdin: input as unknown as NodeJS.ReadStream, stdout, stderr: stdout, exitOnCtrlC: false, patchConsole: false,
  })
  const screen = () => terminalText(stdout)
  const see = (value: string) => waitFor(() => screen().includes(value), value)
  try {
    await see('Ready')
    input.write('j')
    await see('Refiner preview')
    expect(screen()).toContain('Advanced')
    expect(screen()).toContain('Messages shorter than this character count are never refined.')
    expect(screen()).not.toContain('below')
    expect(screen()).toContain('prompt refinement.')
    input.write('\x1b[C')
    await see('› Spending level')
    input.write('j')
    await see('› Default mode')
    expect(screen().split('\n').some(line => line.indexOf('Default mode') > 95)).toBe(true)
    output.columns = 80
    output.rows = 24
    output.emit('resize')
    await see('› Default mode')
    await waitFor(() => screen().split('\n').some(line => line.trim() === 'Default mode'), 'stacked details')
    expect(screen()).toContain('Refiner preview')
    output.columns = 56
    output.rows = 18
    output.emit('resize')
    await see('Settings /')
    expect(screen()).toContain('› Default mode')
    expect(screen()).toContain('Ready')
    expect(screen()).toContain('Refiner preview')
    expect(screen()).not.toContain('below')
    input.write('\x1b')
    await see('› Agent Behavior')
    output.columns = 190
    output.rows = 46
    output.emit('resize')
    await see('› Agent Behavior')
    for (const label of ['Provider & Model', 'Advanced', 'Hooks']) {
      input.write('k')
      await waitFor(() => !screen().includes('Enter matches') && screen().includes('› ' + label), 'matching action selected')
    }
    expect(screen()).toContain('ElicitationResult hooks')
    expect(screen()).not.toContain('below')
  } finally {
    output.isTTY = false
    instance.unmount()
    instance.cleanup()
  }
})

it('exports settings only and deletes just the active project sessions after real confirmation', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'deepseek-config-active-'))
  const other = await mkdtemp(join(tmpdir(), 'deepseek-config-other-'))
  const input = new Terminal()
  const output = new Terminal()
  output.resume()
  const stdout = output as unknown as NodeJS.WriteStream
  const noop = () => {}
  const instance = renderSync(<ConfigMenu cwd={cwd} currentTheme="dark" currentLanguage={null} enchantEnabled={false}
    onThemeSelect={noop} onLanguageSet={noop} onEnchantToggle={noop} onClose={noop} />, {
    stdin: input as unknown as NodeJS.ReadStream, stdout, stderr: stdout, exitOnCtrlC: false, patchConsole: false,
  })
  const screen = () => terminalText(stdout)
  const see = (value: string) => waitFor(() => screen().includes(value), value)
  const searchAction = async (label: string) => {
    input.write('/')
    await see('Enter matches')
    input.write(label)
    await see('/' + label)
    input.write('\r')
    await waitFor(() => !screen().includes('Enter matches') && screen().includes('› ' + label), 'matching action selected')
    input.write('\r')
  }
  try {
    const now = new Date().toISOString()
    for (const dir of [cwd, other]) await saveSession({
      id: crypto.randomUUID(), cwd: dir, title: 'Private chat', createdAt: now, updatedAt: now,
      model: 'test', provider: 'local', language: null, activeAgent: null, agentMessages: [], uiMessages: [], filesModified: [],
    })
    await see('Ready')
    await searchAction('Export effective settings')
    await see('Settings exported')
    const dir = join(cwd, '.deepseek')
    const name = (await readdir(dir)).find(file => file.startsWith('settings-export-'))
    expect(name).toBeDefined()
    const path = join(dir, name!)
    const bundle = await Bun.file(path).json()
    expect(Object.keys(bundle).sort()).toEqual(['exportedAt', 'settings', 'version'])
    expect(JSON.stringify(bundle)).not.toContain('Private chat')
    if (process.platform !== 'win32') expect((await stat(path)).mode & 0o077).toBe(0)
    input.write('\x1b')
    await waitFor(() => !screen().includes('/Export effective settings'), 'search cleared')
    await searchAction('Clear project sessions')
    await see('Press y')
    input.write('\x1b[200~y\x1b[201~')
    await Bun.sleep(40)
    expect(screen()).toContain('Press y')
    expect((await listSessions(cwd)).length).toBe(1)
    input.write('y')
    await see('1 session deleted')
    expect(await listSessions(cwd)).toHaveLength(0)
    expect(await listSessions(other)).toHaveLength(1)
  } finally {
    output.isTTY = false
    instance.unmount()
    instance.cleanup()
    await Promise.all([cwd, other].map(dir => rm(dir, { recursive: true, force: true })))
  }
})
