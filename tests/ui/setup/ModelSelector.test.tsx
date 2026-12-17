import { expect, test } from 'bun:test'
import React from 'react'
import { PassThrough } from 'node:stream'
import { invalidateInkFrame, renderSync } from '../../../src/ink/root.js'
import { ModelSelector } from '../../../src/ui/setup/ModelSelector.js'
import { terminalText } from '../../helpers/terminalText.js'

class Terminal extends PassThrough {
  isTTY = true
  isRaw = false
  columns = 48
  rows = 16
  setRawMode(enabled: boolean) { this.isRaw = enabled; return this }
  ref() { return this }
  unref() { return this }
}

test('wraps to the last model in a short terminal and commits the visible ID', async () => {
  const stdin = new Terminal()
  const stdout = new Terminal()
  const models = Array.from({ length: 40 }, (_, i) => 'local-fixture-' + i)
  let selected = ''
  let frame = ''
  stdout.on('data', chunk => { frame += String(chunk) })
  const output = stdout as unknown as NodeJS.WriteStream
  const instance = renderSync(
    <ModelSelector models={models} currentModel={models[0]!} onSelect={id => { selected = id }} onCancel={() => {}} />,
    { stdin: stdin as unknown as NodeJS.ReadStream, stdout: output, stderr: output, patchConsole: false, exitOnCtrlC: false },
  )
  try {
    await Bun.sleep(100)
    stdin.write('k')
    await Bun.sleep(100)
    frame = ''
    invalidateInkFrame(output)
    await Bun.sleep(100)
    expect(terminalText(output)).toContain('This session only')
    expect(frame).toContain('40/40')
    expect(frame).toContain('local-fixture-39')
    expect(frame).not.toContain('local-fixture-0')
    stdout.columns = 36
    stdout.rows = 10
    stdout.emit('resize')
    const refreshed = [models[39]!, ...models.slice(0, 39)]
    instance.rerender(
      <ModelSelector models={refreshed} currentModel={models[0]!} onSelect={id => { selected = id }} onCancel={() => {}} />,
    )
    await Bun.sleep(100)
    expect(terminalText(output)).toContain('Session only')
    stdin.write('\r')
    await Bun.sleep(100)
    expect(selected).toBe(models[39]!)
  } finally {
    stdout.isTTY = false
    instance.unmount()
    instance.cleanup()
  }
})
