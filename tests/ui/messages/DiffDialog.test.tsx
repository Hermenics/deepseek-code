import { expect, test } from 'bun:test'
import React from 'react'
import { PassThrough } from 'node:stream'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { parseCommand } from '../../../src/commands/index.js'
import { readGitChanges } from '../../../src/commands/diff/review.js'
import { invalidateInkFrame, renderSync } from '../../../src/ink/root.js'
import { DiffDialog } from '../../../src/ui/messages/DiffDialog.js'
import { terminalText } from '../../helpers/terminalText.js'

test('review and resume commands are explicit and do not swallow unexpected arguments', () => {
  expect(parseCommand('/diff')).toEqual({ type: 'diff' })
  expect(parseCommand('/resume')).toEqual({ type: 'resume' })
  expect(parseCommand('/resume unknown')?.type).toBe('unknown')
  expect(parseCommand('/diff main')?.type).toBe('unknown')
})

test('review works before the first commit, keeps both index states and excludes untracked contents', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'deepseek-review-'))
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' })
  try {
    await expect(readGitChanges(dir)).rejects.toThrow('Git')
    git('init', '-q')
    expect(await readGitChanges(dir)).toContain('No changes')
    const name = join(dir, 'tracked.ts')
    await writeFile(name, 'stage changes\n')
    git('add', 'tracked.ts')
    await writeFile(name, 'new changes\napi_key=undisclosed-key\n\x1b[2J\u202e\n')
    await writeFile(join(dir, 'other.txt'), 'do not display')
    const patch = await readGitChanges(dir)
    expect(patch).toContain('Staged')
    expect(patch).toContain('+stage changes')
    expect(patch).toContain('Unstaged')
    expect(patch).toContain('+new changes')
    expect(patch).toContain('other.txt')
    expect(patch).not.toMatch(/do not display|undisclosed-key|\x1b|\u202e/)
    expect(git('show', ':tracked.ts')).toBe('stage changes\n')
  } finally { await rm(dir, { recursive: true, force: true }) }
})

class Terminal extends PassThrough {
  isTTY = true
  columns = 52
  rows = 14
  setRawMode() { return this }
  ref() { return this }
  unref() { return this }
}

test('an edit opens at the first change even with thousands of preceding lines', async () => {
  const stdout = new Terminal()
  const output = stdout as unknown as NodeJS.WriteStream
  const lines = Array.from({ length: 5000 }, (_, index) => ({
    lineNo: index + 1, type: index === 4200 ? 'added' as const : 'context' as const, text: ' code-' + index,
  }))
  const instance = renderSync(<DiffDialog path="edit.ts" lines={lines} theme="dark" onClose={() => {}} />, {
    stdin: new Terminal() as unknown as NodeJS.ReadStream, stdout: output, stderr: output, patchConsole: false, exitOnCtrlC: false,
  })
  try {
    await Bun.sleep(100)
    expect(terminalText(output)).toContain('code-4200')
    expect(terminalText(output)).toContain('code-4199')
    expect(terminalText(output)).not.toContain('code-4190')
  } finally { stdout.isTTY = false; instance.unmount(); instance.cleanup() }
})

test('a diff fits the viewport, scrolls vertically and horizontally and closes with Esc', async () => {
  const stdin = new Terminal()
  const stdout = new Terminal()
  const lines = Array.from({ length: 70 }, (_, i) => ({ lineNo: i + 1, type: 'added' as const,
    text: '+' + 'line-' + (100 + i) + ' ' + '猫'.repeat(30) + ' TAIL' }))
  let closed = false
  let output = ''
  stdout.on('data', data => { output += data })
  const instance = renderSync(<DiffDialog path="example.ts" lines={lines} theme="dark" onClose={() => { closed = true }} />, {
    stdin: stdin as unknown as NodeJS.ReadStream, stdout: stdout as unknown as NodeJS.WriteStream,
    stderr: stdout as unknown as NodeJS.WriteStream, patchConsole: false, exitOnCtrlC: false,
  })
  const frame = async () => {
    output = ''
    invalidateInkFrame(stdout as unknown as NodeJS.WriteStream)
    await Bun.sleep(65)
    return output.replace(/\x1b\[[?0-9;]*[a-zA-Z]/g, '')
  }
  const press = async (key: string) => { stdin.write(key); await Bun.sleep(60) }
  try {
    await Bun.sleep(80)
    const top = await frame()
    expect(top).toContain('line-100')
    expect(top).not.toContain('line-169')
    expect(top).not.toContain('TAIL')
    await press('\x1b[F')
    expect(await frame()).toContain('line-169')
    for (let n = 0; n < 4; n++) await press('\x1b[C')
    expect(await frame()).toContain('TAIL')
    await press('\x1b')
    await Bun.sleep(100)
    expect(closed).toBe(true)
  } finally { stdout.isTTY = false; instance.unmount(); instance.cleanup() }
})
