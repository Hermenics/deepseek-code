import { expect, test } from 'bun:test'
import React from 'react'
import { PassThrough } from 'node:stream'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { renderSync } from '../../../src/ink/root.js'
import { InputBox } from '../../../src/ui/input/InputBox.js'

class FakeTerminal extends PassThrough {
  isTTY = true
  isRaw = false
  columns = 100
  rows = 24
  setRawMode(enabled: boolean): this { this.isRaw = enabled; return this }
  ref(): this { return this }
  unref(): this { return this }
}

test('Down opens the activity footer from an empty input', async () => {
  const stdin = new FakeTerminal()
  const stdout = new FakeTerminal()
  let opened = 0
  const instance = renderSync(
    <InputBox
      onSubmit={() => {}}
      isLoading={false}
      toolCallCount={0}
      workingDirectory={process.cwd()}
      activityAvailable
      onActivityOpen={() => { opened++ }}
    />,
    {
      stdin: stdin as unknown as NodeJS.ReadStream,
      stdout: stdout as unknown as NodeJS.WriteStream,
      stderr: stdout as unknown as NodeJS.WriteStream,
      exitOnCtrlC: false,
      patchConsole: false,
    },
  )

  try {
    await Bun.sleep(100)
    stdin.write('\x1b[B')
    await Bun.sleep(100)
    expect(opened).toBe(1)
  } finally {
    stdout.isTTY = false
    instance.unmount()
    instance.cleanup()
  }
})

test('Left also opens the activity footer from an empty input for Claude-compatible navigation', async () => {
  const stdin = new FakeTerminal()
  const stdout = new FakeTerminal()
  let opened = 0
  const instance = renderSync(
    <InputBox
      onSubmit={() => {}}
      isLoading={false}
      toolCallCount={0}
      workingDirectory={process.cwd()}
      activityAvailable
      onActivityOpen={() => { opened++ }}
    />,
    {
      stdin: stdin as unknown as NodeJS.ReadStream,
      stdout: stdout as unknown as NodeJS.WriteStream,
      stderr: stdout as unknown as NodeJS.WriteStream,
      exitOnCtrlC: false,
      patchConsole: false,
    },
  )

  try {
    await Bun.sleep(100)
    stdin.write('\x1b[D')
    await Bun.sleep(100)
    expect(opened).toBe(1)
  } finally {
    stdout.isTTY = false
    instance.unmount()
    instance.cleanup()
  }
})

test('does not render the fullscreen configuration hint', async () => {
  const stdin = new FakeTerminal()
  const stdout = new FakeTerminal()
  const chunks: string[] = []
  stdout.on('data', chunk => chunks.push(String(chunk)))
  const instance = renderSync(
    <InputBox
      onSubmit={() => {}}
      isLoading={false}
      toolCallCount={0}
      workingDirectory={process.cwd()}
    />,
    {
      stdin: stdin as unknown as NodeJS.ReadStream,
      stdout: stdout as unknown as NodeJS.WriteStream,
      stderr: stdout as unknown as NodeJS.WriteStream,
      exitOnCtrlC: false,
      patchConsole: false,
    },
  )

  try {
    await Bun.sleep(100)
    const normalize = (raw: string) => raw
      .replace(/\x1b\[\d*C/g, ' ')
      .replace(/\x1b\[[?0-9;]*[a-zA-Z]/g, '')
    expect(normalize(chunks.join(''))).not.toContain("Don't like this screen? Change it in /config")
  } finally {
    stdout.isTTY = false
    instance.unmount()
    instance.cleanup()
  }
})

test('renders a suggested reply while the input is empty', async () => {
  const stdin = new FakeTerminal()
  const stdout = new FakeTerminal()
  const chunks: string[] = []
  stdout.on('data', chunk => chunks.push(String(chunk)))
  const instance = renderSync(
    <InputBox
      onSubmit={() => {}}
      isLoading={false}
      toolCallCount={0}
      workingDirectory={process.cwd()}
      suggestedReply="yes, you can review it."
    />,
    {
      stdin: stdin as unknown as NodeJS.ReadStream,
      stdout: stdout as unknown as NodeJS.WriteStream,
      stderr: stdout as unknown as NodeJS.WriteStream,
      exitOnCtrlC: false,
      patchConsole: false,
    },
  )

  try {
    await Bun.sleep(100)
    const normalized = chunks.join('').replace(/\x1b\[\d*C/g, ' ')
    expect(normalized).toContain('yes, you can review it.')
  } finally {
    stdout.isTTY = false
    instance.unmount()
    instance.cleanup()
  }
})

test('renders file matches after @ with an empty query', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsk-inputbox-files-'))
  await writeFile(join(directory, 'sample.ts'), '')
  const stdin = new FakeTerminal()
  const stdout = new FakeTerminal()
  const chunks: string[] = []
  stdout.on('data', chunk => chunks.push(String(chunk)))
  const instance = renderSync(
    <InputBox onSubmit={() => {}} isLoading={false} toolCallCount={0} workingDirectory={directory} />,
    {
      stdin: stdin as unknown as NodeJS.ReadStream,
      stdout: stdout as unknown as NodeJS.WriteStream,
      stderr: stdout as unknown as NodeJS.WriteStream,
      exitOnCtrlC: false,
      patchConsole: false,
    },
  )

  try {
    await Bun.sleep(100)
    stdin.write('@')
    await Bun.sleep(300)
    expect(chunks.join('').replace(/\x1b\[[?0-9;]*[a-zA-Z]/g, '')).toContain('sample.ts')
  } finally {
    stdout.isTTY = false
    instance.unmount()
    instance.cleanup()
    await rm(directory, { recursive: true, force: true })
  }
})

test('Tab moves the suggested reply into the input without submitting it', async () => {
  const stdin = new FakeTerminal()
  const stdout = new FakeTerminal()
  const submitted: string[] = []
  const instance = renderSync(
    <InputBox
      onSubmit={(text) => { submitted.push(text) }}
      isLoading={false}
      toolCallCount={0}
      workingDirectory={process.cwd()}
      suggestedReply="yes, you can review it."
    />,
    {
      stdin: stdin as unknown as NodeJS.ReadStream,
      stdout: stdout as unknown as NodeJS.WriteStream,
      stderr: stdout as unknown as NodeJS.WriteStream,
      exitOnCtrlC: false,
      patchConsole: false,
    },
  )

  try {
    await Bun.sleep(100)
    stdin.write('\t')
    await Bun.sleep(100)
    expect(submitted).toEqual([])

    stdin.write('\r')
    await Bun.sleep(100)
    expect(submitted).toEqual(['yes, you can review it.'])
  } finally {
    stdout.isTTY = false
    instance.unmount()
    instance.cleanup()
  }
})

test('routes a completed command to the queue while the agent is loading', async () => {
  const stdin = new FakeTerminal()
  const stdout = new FakeTerminal()
  const submitted: string[] = []
  const queued: string[] = []
  const instance = renderSync(
    <InputBox
      onSubmit={(text) => { submitted.push(text) }}
      isLoading
      toolCallCount={1}
      workingDirectory={process.cwd()}
      onQueue={(text) => { queued.push(text) }}
    />,
    {
      stdin: stdin as unknown as NodeJS.ReadStream,
      stdout: stdout as unknown as NodeJS.WriteStream,
      stderr: stdout as unknown as NodeJS.WriteStream,
      exitOnCtrlC: false,
      patchConsole: false,
    },
  )

  try {
    await Bun.sleep(100)
    for (const key of ['/','h']) { stdin.write(key); await Bun.sleep(40) }
    stdin.write('\r')
    await Bun.sleep(100)
    expect(submitted).toEqual([])
    expect(queued).toEqual([])

    stdin.write('\r')
    await Bun.sleep(100)
    expect(queued).toEqual(['/help'])
  } finally {
    stdout.isTTY = false
    instance.unmount()
    instance.cleanup()
  }
})

test('queue rejection, editing and swapping preserve a multiline draft and caret', async () => {
  const stdin = new FakeTerminal()
  const stdout = new FakeTerminal()
  const memory: import('../../../src/ui/input/InputBox.js').ComposerMemory = {}
  const queue = Array.from({ length: 10 }, (_, i) => ({ text: 'queued ' + i }))
  const attempts: string[] = []
  const taken: string[] = []
  const instance = renderSync(
    <InputBox
      isLoading
      toolCallCount={0}
      workingDirectory={process.cwd()}
      memory={memory}
      queue={queue}
      onSubmit={() => { throw new Error('Unexpected submission') }}
      onQueue={text => { attempts.push(text); return false }}
      onTakeQueued={item => { taken.push(item.text); return true }}
    />,
    {
      stdin: stdin as unknown as NodeJS.ReadStream,
      stdout: stdout as unknown as NodeJS.WriteStream,
      stderr: stdout as unknown as NodeJS.WriteStream,
      exitOnCtrlC: false,
      patchConsole: false,
    },
  )
  const press = async (...keys: string[]) => {
    for (const key of keys) { stdin.write(key); await Bun.sleep(80) }
  }
  try {
    await Bun.sleep(100)
    const draft = 'first\n/goal clear\n😃b'
    await press('\x1b[200~' + draft + '\x1b[201~', '\x1b[D')
    expect(attempts).toEqual([])
    await press('\r')
    expect(attempts).toEqual([draft])
    expect(memory.current?.cursor.text).toBe(draft)
    expect(memory.current?.cursor.offset).toBe(draft.length - 1)
    await press('\x07', '\x1b[B', '\r')
    expect(taken).toEqual(['queued 1'])
    expect(memory.current?.cursor.text).toBe('queued 1')
    await press('\x14')
    expect(memory.current?.cursor.text).toBe(draft)
    expect(memory.current?.cursor.offset).toBe(draft.length - 1)
    expect(memory.saved?.cursor.text).toBe('queued 1')
    expect(attempts).toHaveLength(1)
  } finally {
    stdout.isTTY = false
    instance.unmount()
    instance.cleanup()
  }
})
