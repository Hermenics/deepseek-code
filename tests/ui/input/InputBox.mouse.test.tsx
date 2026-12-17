import { setFullscreenActive, isFullscreenActive } from '../../../src/utils/fullscreen.js'
import chalk from 'chalk'
import { expect, test } from 'bun:test'
import { PassThrough } from 'node:stream'
import React, { useState } from 'react'
import Box from '../../../src/ink/components/Box.js'
import type { Frame } from '../../../src/ink/frame.js'
import useInput from '../../../src/ink/hooks/use-input.js'
import instances from '../../../src/ink/instances.js'
import { renderSync } from '../../../src/ink/root.js'
import { cellAt } from '../../../src/ink/screen.js'
import { InputBox, type ComposerMemory } from '../../../src/ui/input/InputBox.js'
import { CommandDropdown } from '../../../src/ui/input/render/CommandDropdown.js'
import { StatusBar } from '../../../src/ui/layout/StatusBar.js'

class FakeTerminal extends PassThrough {
  isTTY = true
  isRaw = false
  columns = 56
  rows = 21
  setRawMode(enabled: boolean): this { this.isRaw = enabled; return this }
  ref(): this { return this }
  unref(): this { return this }
}

function paintedLines(output: NodeJS.WriteStream) {
  const ink = instances.get(output)
  const { screen } = (ink as unknown as { frontFrame: Frame }).frontFrame
  return Array.from({ length: screen.height }, (_, row) =>
    Array.from({ length: screen.width }, (_, col) => cellAt(screen, col, row)?.char || ' ').join(''))
}

test('mouse actions use the compact status and fill the composer without submitting', async () => {
  const stdin = new FakeTerminal()
  const stdout = new FakeTerminal()
  const output = stdout as unknown as NodeJS.WriteStream
  const memory: ComposerMemory = {}
  const submitted: string[] = []
  const opened: string[] = []

  function Composer() {
    const [openRequest, open] = useState(0)
    const [closeRequest, close] = useState(0)
    const [suggestionsOpen, setSuggestionsOpen] = useState(false)
    return (
      <Box flexDirection="column">
        <InputBox
          onSubmit={text => submitted.push(text)}
          isLoading={false}
          toolCallCount={0}
          workingDirectory={process.cwd()}
          memory={memory}
          suggestedReply="Continue with the draft"
          commandMenuOpenRequest={openRequest}
          commandMenuCloseRequest={closeRequest}
          onSuggestionsOpenChange={setSuggestionsOpen}
        />
        <StatusBar
          model="deepseek-v4-pro"
          tokenCount={1}
          activeAgent={null}
          onModeChange={() => opened.push('mode')}
          onModelOpen={() => opened.push('model')}
          onCommandsOpen={() => open(n => n + 1)}
          onSuggestionsClose={() => close(n => n + 1)}
          suggestionsOpen={suggestionsOpen}
        />
      </Box>
    )
  }

  const instance = renderSync(<Composer />, {
    stdin: stdin as unknown as NodeJS.ReadStream,
    stdout: output,
    stderr: output,
    exitOnCtrlC: false,
    patchConsole: false,
  })

  try {
    const ink = instances.get(output)!
    ink.setAltScreenActive(true, true)
    ink.repaint()
    const click = async (label: string) => {
      await Bun.sleep(80)
      const lines = paintedLines(output)
      const row = lines.findIndex(line => line.includes(label))
      expect(row, lines.join('\n')).toBeGreaterThanOrEqual(0)
      const col = lines[row]!.indexOf(label)
      expect(ink.dispatchClick(col, row)).toBe(true)
    }

    await click('Build')
    await click('V4 Pro')
    expect(opened).toEqual(['mode', 'model'])
    await click('/ commands')
    await click('esc  close')
    await click('/ commands')
    await click('/model')
    await Bun.sleep(80)
    expect(memory.current?.cursor.text).toBe('/model ')
    expect(submitted).toEqual([])
    stdin.write('\r')
    await Bun.sleep(80)
    expect(submitted.map(text => text.trim())).toEqual(['/model'])
    await click('Continue with the draft')
    await Bun.sleep(80)
    expect(memory.current?.cursor.text).toBe('Continue with the draft')
    expect(submitted).toHaveLength(1)
  } finally {
    stdout.isTTY = false
    instance.unmount()
    instance.cleanup()
  }
})

test('the completion list shows eight adjacent rows with a shared description column', async () => {
  const stdout = new FakeTerminal()
  const output = stdout as unknown as NodeJS.WriteStream
  const matches = ['/help', '/very-long-command', ...Array.from({ length: 7 }, (_, index) => `/cmd-${index}`)]
  const descriptions = Object.fromEntries(matches.map(command => [command, 'Description']))
  const instance = renderSync(
    <CommandDropdown matches={matches} selectedIdx={4} columns={50} rows={21} descriptions={descriptions} onSelect={() => {}} />,
    { stdout: output, patchConsole: false },
  )

  try {
    await Bun.sleep(80)
    const lines = paintedLines(output)
    const descriptionColumns = lines.map(line => line.indexOf('Description'))
    expect(descriptionColumns.filter(col => col !== -1)).toEqual(Array(8).fill(descriptionColumns[0]))
    expect(descriptionColumns.slice(0, 8).every(col => col >= 0)).toBe(true)
    expect(lines.join('\n')).toContain('/cmd-5')
    expect(lines.join('\n')).not.toContain('/cmd-6')
  } finally {
    stdout.isTTY = false
    instance.unmount()
    instance.cleanup()
  }
})

test('suspending the composer keeps its draft and caret without handling input', async () => {
  const stdin = new FakeTerminal()
  const stdout = new FakeTerminal()
  const memory: ComposerMemory = {}
  const submitted: string[] = []

  function Composer({ focused }: { focused: boolean }) {
    useInput(() => {}, { isActive: focused })
    return (
      <InputBox
        onSubmit={text => submitted.push(text)}
        isLoading={false}
        toolCallCount={0}
        workingDirectory={process.cwd()}
        isActive={!focused}
        memory={memory}
      />
    )
  }

  const instance = renderSync(<Composer focused={false} />, {
    stdin: stdin as unknown as NodeJS.ReadStream,
    stdout: stdout as unknown as NodeJS.WriteStream,
    exitOnCtrlC: false,
    patchConsole: false,
  })

  try {
    await Bun.sleep(50)
    stdin.write('draft')
    await Bun.sleep(50)
    stdin.write('\x1b[D')
    await Bun.sleep(50)
    instance.rerender(<Composer focused />)
    await Bun.sleep(50)
    stdin.write('!')
    stdin.write('\r')
    await Bun.sleep(50)
    expect(submitted).toEqual([])
    expect(memory.current?.cursor.text).toBe('draft')
    expect(memory.current?.cursor.offset).toBe(4)
    instance.rerender(<Composer focused={false} />)
    await Bun.sleep(50)
    stdin.write('!')
    await Bun.sleep(50)
    stdin.write('\r')
    await Bun.sleep(50)
    expect(submitted).toEqual(['draf!t'])
  } finally {
    stdout.isTTY = false
    instance.unmount()
    instance.cleanup()
  }
})

test('mouse motion highlights only the hovered command and restores the keyboard selection on leave', async () => {
  const stdin = new FakeTerminal()
  const stdout = new FakeTerminal()
  const output = stdout as unknown as NodeJS.WriteStream
  const actions: string[] = []
  function Menu() {
    useInput(() => {})
    return <Box height={21}><CommandDropdown matches={['/model', '/memory', '/help', '/config']} selectedIdx={0} columns={50} rows={21} onSelect={name => actions.push(name)} /></Box>
  }
  const level = chalk.level
  const fullscreen = isFullscreenActive()
  setFullscreenActive(true)
  chalk.level = 3
  const instance = renderSync(
    <Menu />,
    { stdin: stdin as unknown as NodeJS.ReadStream, stdout: output, patchConsole: false },
  )
  try {
    const ink = instances.get(output)!
    ink.setAltScreenActive(true, true)
    instance.rerender(<Menu />)
    await Bun.sleep(60)
    const style = (row: number) => cellAt((ink as unknown as { frontFrame: Frame }).frontFrame.screen, 3, row)!.styleId
    const before = paintedLines(output)
    const selected = style(0)
    const normal = style(1)
    const move = async (row: number) => {
      stdin.write(`\x1b[<35;4;${row + 1}M`)
      await Bun.sleep(80)
    }
    await move(1)
    expect(style(1)).not.toBe(normal)
    expect(style(0)).toBe(selected)
    // Moving down paints the old row first, before a dirty sibling can invalidate it.
    await move(2)
    expect(style(1)).toBe(normal)
    expect(style(2)).not.toBe(normal)
    await move(3)
    expect(style(2)).toBe(normal)
    await move(5)
    expect(style(3)).toBe(normal)
    await move(0)
    expect(style(0)).not.toBe(selected)
    expect(style(1)).toBe(normal)
    await move(5)
    expect(style(0)).toBe(selected)
    expect(paintedLines(output)).toEqual(before)
    expect(actions).toEqual([])
  } finally {
    chalk.level = level
    setFullscreenActive(fullscreen)
    stdout.isTTY = false
    instance.unmount()
    instance.cleanup()
  }
})
