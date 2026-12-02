import { describe, expect, it, beforeEach, afterEach } from 'bun:test'
import React from 'react'
import { PassThrough } from 'stream'
import { renderSync, invalidateInkFrame } from '../../../src/ink/root.js'
import { FullModeBar, MessageList, formatToolLine, shouldShowWorkDivider, getNormalMessageItems, dividerLine, formatWorkedDuration, workedLine, turnToolCount, WORK_TRUNCATED_LABEL, ellipsisFrame } from '../../../src/ui/messages/MessageList.js'
import type { Message } from '../../../src/ui/App.js'

describe('shouldShowWorkDivider', () => {
  it('divides a final assistant reply after tool work, but not a conversational turn', () => {
    const worked: Message[] = [
      { role: 'user', content: 'fix it' },
      { role: 'tool', content: '✓ patch_file → changed' },
      { role: 'thinking', content: 'checking' },
      { role: 'assistant', content: 'done' },
    ]
    const conversation: Message[] = [
      { role: 'user', content: 'hello' },
      { role: 'assistant', content: 'hi' },
    ]

    expect(shouldShowWorkDivider(worked, 3)).toBe(true)
    expect(shouldShowWorkDivider(conversation, 1)).toBe(false)
  })
})

describe('normal transcript truncation', () => {
  it('keeps the request and final reply while replacing work with one marker', () => {
    const messages: Message[] = [
      { role: 'user', content: 'fix it' },
      { role: 'tool', content: '✓ shell → output' },
      { role: 'thinking', content: 'private reasoning' },
      { role: 'assistant', content: 'done', workedMs: 2100 },
    ]
    const items = getNormalMessageItems(messages)
    expect(items.map(item => item.kind)).toEqual(['message', 'truncated', 'message'])
    expect(items[2]).toMatchObject({ kind: 'message', index: 3 })
  })

  it('fits the divider one column inside the terminal width', () => {
    const line = dividerLine(WORK_TRUNCATED_LABEL, 120)
    expect(line).toHaveLength(119)
    expect(line).toContain(WORK_TRUNCATED_LABEL)
  })

  it('truncates an oversized divider label to the available width', () => {
    const line = dividerLine('x'.repeat(40), 12)
    expect(line).toHaveLength(11)
    expect(line).toBe('x'.repeat(11))
  })

  it('does not truncate an intermediate reply before the turn finishes', () => {
    const items = getNormalMessageItems([
      { role: 'user', content: 'continue working' },
      { role: 'tool', content: '✓ shell → output' },
      { role: 'assistant', content: 'I need another tool call' },
    ])
    expect(items.map(item => item.kind)).toEqual(['message', 'message', 'message'])
  })

  it('does not mark reasoning-only work as truncated', () => {
    const items = getNormalMessageItems([
      { role: 'user', content: 'hello' },
      { role: 'thinking', content: 'reasoning' },
      { role: 'assistant', content: 'answer', workedMs: 1200 },
    ])
    expect(items.map(item => item.kind)).toEqual(['message', 'message', 'message'])
  })

  it('formats the finished duration as a sonar wave with the tool count', () => {
    expect(formatWorkedDuration(16 * 60_000 + 32_000)).toBe('16m 32s')
    // Leading blank line + exactly `width` visible columns (the newline is not a column).
    expect(workedLine(16 * 60_000 + 32_000, 120)).toHaveLength(121)
    expect(workedLine(16 * 60_000 + 32_000, 120).slice(1)).toHaveLength(120)
    expect(workedLine(16 * 60_000 + 32_000, 120)).toContain('∿∿ 16m 32s ∿')
    expect(workedLine(2000, 120, 1)).toContain('∿∿ 2s · 1 tool ∿')
    expect(workedLine(2000, 120, 3)).toContain('∿∿ 2s · 3 tools ∿')
    // Narrower than the label: clipped, never wider than the row
    expect(workedLine(2000, 10, 3).slice(1)).toHaveLength(10)
  })

  it('counts only the tools of the turn that ends at the reply', () => {
    const messages: Message[] = [
      { role: 'user', content: 'a' },
      { role: 'tool', content: '✓ shell → x' },
      { role: 'assistant', content: 'one' },
      { role: 'user', content: 'b' },
      { role: 'tool', content: '✓ read_file → y' },
      { role: 'thinking', content: 'hm' },
      { role: 'tool', content: '✓ grep → z' },
      { role: 'assistant', content: 'two' },
    ]
    expect(turnToolCount(messages, 2)).toBe(1)
    expect(turnToolCount(messages, 7)).toBe(2)
  })
})

describe('formatToolLine', () => {
  it('keeps graphemes intact when clipping tool arguments', () => {
    expect(formatToolLine('unknown', 'a'.repeat(59) + '👩‍💻tail').arg).toBe('a'.repeat(59) + '...')
  })
  it('truncates a long arg to 60 chars by default, but returns it whole in full mode', () => {
    const longArg = 'a'.repeat(70)
    const detail = JSON.stringify({ arg: longArg, output: 'ok' })

    const collapsed = formatToolLine('my_tool', detail)
    expect(collapsed.arg).toBe('a'.repeat(60) + '...')
    expect(collapsed.arg).toHaveLength(63)
    expect(collapsed.output).toBe('ok')

    const full = formatToolLine('my_tool', detail, true)
    expect(full.arg).toBe(longArg)
    expect(full.output).toBe('ok')
  })

  it('truncates a long raw detail by default, but returns it whole in full mode', () => {
    const rawDetail = 'z'.repeat(70)

    const collapsed = formatToolLine('my_tool', rawDetail)
    expect(collapsed.arg).toBe('z'.repeat(60) + '...')

    const full = formatToolLine('my_tool', rawDetail, true)
    expect(full.arg).toBe(rawDetail)
  })

  it('summarizes AskUserQuestions arguments instead of rendering JSON', () => {
    const result = formatToolLine('ask_user_questions', JSON.stringify({
      questions: [{ question: 'What do you want to tackle in DeepSeek Code today?' }],
    }))
    expect(result.display).toBe('AskUser')
    expect(result.arg).toBe('What do you want to tackle in DeepSeek Code today?')
    expect(result.arg).not.toContain('{')
  })

  it('summarizes structured tool results instead of rendering JSON', () => {
    const result = formatToolLine('get_goal', JSON.stringify({ status: 'active', objective: 'Fix the TUI' }))
    expect(result.arg).toBe('2 fields')
    expect(result.arg).not.toContain('{')
  })

  it('keeps the whole Code Mode script for full-mode inspection', () => {
    const script = "const note = await tool('read_file', { path: 'note.txt' })\nreturn { note: String(note).length }"
    const detail = JSON.stringify({ arg: script, output: '{"status":"ok","value":{"note":24}}' })

    const collapsed = formatToolLine('code_mode', detail)
    expect(collapsed.display).toBe('Code')
    expect(collapsed.arg).toBe("const note = await tool('read_file', { path: 'note.txt' })")
    expect(collapsed.body).toBe('')

    const full = formatToolLine('code_mode', detail, true)
    expect(full.body).toBe(script)
    expect(full.output).toContain('"status":"ok"')
  })
})

class FakeTerminal extends PassThrough {
  isTTY = true
  isRaw = false

  constructor(
    public columns = 120,
    public rows = 10,
  ) {
    super()
  }

  setRawMode(enabled: boolean): this {
    this.isRaw = enabled
    return this
  }
}

const waitForRenderer = () => new Promise(resolve => setTimeout(resolve, 0))

/**
 * Ink writes each word as a separate cursor-positioned run, so a single Text
 * becomes e.g. `Thought\x1b[1Cfor\x1b[1C7...` (CSI C = cursor forward N = N spaces).
 * Reconstruct the visible text so assertions match what a human sees.
 */
function normalizeTerminal(raw: string): string {
  return raw
    .replace(/\x1b\[\?[0-9;]*[a-zA-Z]/g, '')            // private CSI (?2026h, ?25l)
    .replace(/\x1b\[[0-9;]*m/g, '')                     // SGR colors
    .replace(/\x1b\[([0-9]+)C/g, (_, n: string) => ' '.repeat(Number(n))) // cursor forward → spaces
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')              // any remaining CSI
}

async function renderMessageList(props: {
  messages: Message[]
  streamText?: string
  thinkingText?: string
  fullMode?: boolean
  thinkingStartedAt?: number | null
  element?: React.ReactElement
}) {
  const stdout = new FakeTerminal(120, 10)
  const chunks: string[] = []
  stdout.on('data', chunk => chunks.push(String(chunk)))

  const instance = renderSync(
    props.element ?? React.createElement(MessageList, {
      messages: props.messages,
      streamText: props.streamText ?? '',
      thinkingText: props.thinkingText,
      fullMode: props.fullMode,
      thinkingStartedAt: props.thinkingStartedAt,
      theme: 'dark',
    }),
    {
      stdout: stdout as unknown as NodeJS.WriteStream,
      stdin: stdout as unknown as NodeJS.ReadStream,
      stderr: stdout as unknown as NodeJS.WriteStream,
      exitOnCtrlC: false,
      patchConsole: false,
    },
  )

  await waitForRenderer()

  return {
    text: normalizeTerminal(chunks.join('')),
    // Re-read later output so live components (useClock) can emit new frames.
    read: () => normalizeTerminal(chunks.join('')),
    stdout,
    cleanup: () => {
      stdout.isTTY = false
      instance.unmount()
      instance.cleanup()
    },
  }
}

describe('MessageList render', () => {
  const origColumns = process.stdout.columns

  beforeEach(() => {
    // MessageList reads process.stdout.columns directly (MessageList.tsx:46,211);
    // the FakeTerminal only controls Ink layout, not process.stdout.columns.
    (process.stdout as { columns?: number }).columns = 120
  })
  afterEach(() => {
    (process.stdout as { columns?: number }).columns = origColumns
  })

  it('collapses a persisted thinking message into a single line with its total duration', async () => {
    const { text, cleanup } = await renderMessageList({
      messages: [{ role: 'thinking', content: 'secret reasoning about the bug', thinkingMs: 7000 }],
    })
    try {
      expect(text).toContain('Thought for 7 seconds (ctrl+o to expand)')
      expect(text).not.toContain('secret reasoning about the bug')
    } finally {
      cleanup()
    }
  })

  it('expands a persisted thinking message in full mode', async () => {
    const { text, cleanup } = await renderMessageList({
      messages: [{ role: 'thinking', content: 'secret reasoning about the bug', thinkingMs: 7000 }],
      fullMode: true,
    })
    try {
      expect(text).toContain('secret reasoning about the bug')
      expect(text).not.toContain('ctrl+o to expand')
    } finally {
      cleanup()
    }
  })

  it('shows a generic thought line when no duration is known', async () => {
    const { text, cleanup } = await renderMessageList({
      messages: [{ role: 'thinking', content: 'reasoning without a timer' }],
    })
    try {
      expect(text).toContain('Thought (ctrl+o to expand)')
      expect(text).not.toContain('reasoning without a timer')
    } finally {
      cleanup()
    }
  })

  it('hides tool output normally and shows every line in full mode', async () => {
    const output = Array.from({ length: 8 }, (_, i) => 'output-line-' + (i + 1)).join('\n')
    const toolMsg: Message = { role: 'tool', content: '✓ my_tool → ' + JSON.stringify({ arg: 'short', output }) }

    const normal = await renderMessageList({ messages: [toolMsg] })
    try {
      expect(normal.text).toContain('short')
      expect(normal.text).not.toContain('output-line-1')
    } finally {
      normal.cleanup()
    }

    const full = await renderMessageList({ messages: [toolMsg], fullMode: true })
    try {
      expect(full.text).toContain('output-line-1')
      expect(full.text).toContain('output-line-8')
    } finally {
      full.cleanup()
    }
  })

  it('shows the Code Mode script and final value only in full mode', async () => {
    const script = 'const answer = 42\nreturn { answer }'
    const output = JSON.stringify({ schemaVersion: 1, status: 'ok', value: { answer: 42 }, calls: [], usage: {} })
    const toolMsg: Message = { role: 'tool', content: '✓ code_mode → ' + JSON.stringify({ arg: script, output }) }

    const normal = await renderMessageList({ messages: [toolMsg] })
    try {
      expect(normal.text).toContain('const answer = 42')
      expect(normal.text).not.toContain('return { answer }')
      expect(normal.text).not.toContain('"answer":42')
    } finally {
      normal.cleanup()
    }

    const full = await renderMessageList({ messages: [toolMsg], fullMode: true })
    try {
      expect(full.text).toContain('return { answer }')
      expect(full.text).toContain('"answer":42')
    } finally {
      full.cleanup()
    }
  })

  it('renders a failed Code Mode envelope as an error that keeps its cause', async () => {
    const envelope = JSON.stringify({
      schemaVersion: 1,
      status: 'error',
      error: { kind: 'tool', code: 'FATAL_TOOL_ERROR', message: 'fixture policy blocked read_file', retryable: false },
    })
    const toolMsg: Message = { role: 'tool', content: '✗ code_mode → ' + JSON.stringify({ arg: "await tool('read_file', {})", output: envelope }) }

    const { text, cleanup } = await renderMessageList({ messages: [toolMsg] })
    try {
      expect(text).toContain('✗')
      expect(text).toContain('FATAL_TOOL_ERROR')
      expect(text).toContain('fixture policy blocked read_file')
    } finally {
      cleanup()
    }
  })

  it('shows a live counting timer while thinking streams', async () => {    const { text, cleanup } = await renderMessageList({
      messages: [],
      thinkingText: 'streaming thoughts here',
      thinkingStartedAt: Date.now() - 5000,
    })
    try {
      expect(text).toMatch(/Thinking for \d+ seconds/)
    } finally {
      cleanup()
    }
  })

  it('shows a generic live indicator when no startedAt is known', async () => {
    const { text, cleanup } = await renderMessageList({
      messages: [],
      thinkingText: 'streaming thoughts without a timestamp',
    })
    try {
      expect(text).toContain('Thinking...')
      expect(text).not.toContain('seconds')
    } finally {
      cleanup()
    }
  })

  it('renders the verbose footer bar', async () => {
    const { text, cleanup } = await renderMessageList({
      messages: [],
      element: React.createElement(FullModeBar, { theme: 'dark' }),
    })
    try {
      expect(text).toContain('Full mode · ctrl+o to toggle')
      expect(text).toContain('verbose')
    } finally {
      cleanup()
    }
  })

  it('keeps the verbose footer out of the transcript (App renders it under the input)', async () => {
    const { text, cleanup } = await renderMessageList({ messages: [], fullMode: true })
    try {
      expect(text).not.toContain('Full mode · ctrl+o to toggle')
    } finally {
      cleanup()
    }
  })

  it('advances the live timer as useClock ticks', async () => {
    const { stdout, read, cleanup } = await renderMessageList({
      messages: [],
      thinkingText: 'streaming thoughts here',
      thinkingStartedAt: Date.now() - 5000,
    })
    try {
      const firstSeconds = Number(read().match(/Thinking for (\d+) seconds/)![1]!)
      // The 80ms useClock tick re-renders LiveThinking and rewrites the counter
      // in place (ink partial diff). Force a full redraw after time passes so the
      // last frame carries the updated "Thought for N seconds" text.
      // A fixed sleep flakes on a loaded runner, so poll until the counter moves, with a deadline.
      const latestSeconds = () => {
        const matches = [...read().matchAll(/Thinking for (\d+) seconds/g)]
        return Number(matches[matches.length - 1]![1]!)
      }
      const deadline = Date.now() + 8_000
      let lastSeconds = firstSeconds
      while (lastSeconds <= firstSeconds && Date.now() < deadline) {
        await Bun.sleep(250)
        invalidateInkFrame(stdout as unknown as NodeJS.WriteStream)
        await Bun.sleep(50)
        lastSeconds = latestSeconds()
      }
      expect(lastSeconds).toBeGreaterThan(firstSeconds)
    } finally {
      cleanup()
    }
  }, 15_000)

  it('renders the work marker and duration after the final reply', async () => {
    const { text, cleanup } = await renderMessageList({
      messages: [
        { role: 'user', content: 'fix it' },
        { role: 'tool', content: '✓ shell → output' },
        { role: 'assistant', content: 'done', workedMs: 2100 },
      ],
    })
    try {
      expect(text).toContain(WORK_TRUNCATED_LABEL)
      expect(text).toContain('done')
      expect(text).toContain('∿∿ 2s · 1 tool ')
      expect(text).not.toContain('shell')
    } finally {
      cleanup()
    }
  })
})

describe('MessageList step headings', () => {
  const origColumns = process.stdout.columns
  beforeEach(() => { (process.stdout as { columns?: number }).columns = 120 })
  afterEach(() => { (process.stdout as { columns?: number }).columns = origColumns })

  it('shows a running step in the present tense with its tools indented beneath', async () => {
    const { text, cleanup } = await renderMessageList({
      messages: [
        { role: 'user', content: 'fix it' },
      { role: 'step', content: 'Running the UI tests', doneLabel: 'Ran the UI tests' },
        { role: 'tool', content: '✓ read_file → src/ui/App.tsx' },
      ],
    })
    try {
      expect(text).toContain('○ Running the UI tests.')
      expect(text).toMatch(/\n {4}▶ Read 1 file \(ctrl\+o to expand\)/)
    } finally {
      cleanup()
    }
  })

  it('draws the running tool inside the open step, right under its heading', async () => {
    const messages: Message[] = [
      { role: 'user', content: 'fix it' },
      { role: 'step', content: 'Reading the files', doneLabel: 'Read the files' },
    ]
    const { text, cleanup } = await renderMessageList({
      messages,
      element: React.createElement(MessageList, { messages, streamText: '', theme: 'dark', reducedMotion: true, liveTool: { name: 'read_file', args: 'package.json', done: false } }),
    })
    try {
      expect(text).toMatch(/○ Reading the files\.\.\.\r?\n {4}▶ Read\(package\.json\)/)
      // Spinner pinned to the right edge, not glued to the arg.
      expect(text).toMatch(/▶ Read\(package\.json\) {40,}[◌○◎◉]/)
    } finally {
      cleanup()
    }
  })

  it('animates the running step dots and keeps them static under reduced motion', async () => {
    const running: Message[] = [{ role: 'step', content: 'Running the tests', doneLabel: 'Ran the tests' }]
    expect([0, 5, 10, 15].map(ellipsisFrame)).toEqual(['.  ', '.. ', '...', '.  '])
    const still = await renderMessageList({ messages: running, element: React.createElement(MessageList, { messages: running, streamText: '', theme: 'dark', reducedMotion: true }) })
    try {
      expect(still.text).toContain('○ Running the tests...')
    } finally {
      still.cleanup()
    }
  })

  it('shows an interrupted step in the present tense with a cross, never as done', async () => {
    const { text, cleanup } = await renderMessageList({
      messages: [{ role: 'user', content: 'fix it' }, { role: 'step', content: 'Inspecting the files', interrupted: true }],
    })
    try {
      expect(text).toContain('✗ Inspecting the files · interrupted')
      expect(text).not.toContain('✓')
    } finally {
      cleanup()
    }
  })

  it('truncates step headings with the rest of the work once the turn is collapsed', async () => {
    const { text, cleanup } = await renderMessageList({
      messages: [
        { role: 'user', content: 'fix it' },
        { role: 'step', content: 'Leu o App' },
        { role: 'tool', content: '✓ read_file → src/ui/App.tsx' },
        { role: 'assistant', content: 'done', workedMs: 2000 },
      ],
    })
    try {
      expect(text).not.toContain('Leu o App')
      expect(text).not.toContain('src/ui/App.tsx')
      expect(text).toContain(WORK_TRUNCATED_LABEL)
    } finally {
      cleanup()
    }
  })
})
