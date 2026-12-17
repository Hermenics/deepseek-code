import instances from '../../../src/ink/instances.js'
import { terminalText } from '../../helpers/terminalText.js'
import { waitFor } from '../../helpers/waitFor.js'
import { expect, test } from 'bun:test'
import React from 'react'
import { PassThrough } from 'node:stream'
import { renderSync } from '../../../src/ink/root.js'
import { ActivityFooter } from '../../../src/ui/activity/ActivityFooter.js'
import type { WorkflowRun } from '../../../src/workflows/types.js'
import type { SubagentState } from '../../../src/ui/subagent/types.js'

class FakeTerminal extends PassThrough {
  isTTY = true
  isRaw = false
  columns = 100
  rows = 24
  setRawMode(enabled: boolean): this { this.isRaw = enabled; return this }
  ref(): this { return this }
  unref(): this { return this }
}

function captureTerminalOutput(stdout: FakeTerminal): () => string {
  let output = ''
  stdout.on('data', chunk => { output += String(chunk) })
  return () => {
    const captured = output
    output = ''
    return captured
  }
}

function fakeAgent(overrides: Partial<SubagentState> = {}): SubagentState {
  return {
    id: 'agent-1', task: 'audit security', agentName: 'Coder', role: 'coder', mode: 'build',
    status: 'running', startedAt: Date.now(), toolCount: 3, tokens: 1200,
    ...overrides,
  } as SubagentState
}

test('controls and opens the selected workflow', async () => {
  const stdin = new FakeTerminal()
  const stdout = new FakeTerminal()
  const actions: string[] = []
  const opened: string[] = []
  const run: WorkflowRun = {
    runId: 'workflow-1', sessionId: 'session', projectRoot: '/project', meta: { name: 'audit' },
    status: 'running', scriptHash: 'script', argsHash: 'args', optionsHash: 'options', options: {},
    createdAt: new Date().toISOString(), startedAt: new Date().toISOString(),
    usage: { agents: 0, tokens: 0, costUsd: 0 }, failures: [], worktrees: [],
  }
  const instance = renderSync(
    <ActivityFooter
      agents={[]}
      workflows={[run]}
      open
      onClose={() => {}}
      onOpenWorkflow={id => opened.push(id)}
      onTaskAction={async () => ''}
      onWorkflowAction={async (_id, action) => { actions.push(action); return '' }}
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
    // Move the ball from main (-1) to the workflow item
    stdin.write('\x1b[B')
    await Bun.sleep(100)
    stdin.write('p')
    await Bun.sleep(100)
    stdin.write('\r')
    await Bun.sleep(100)
    expect(actions).toEqual(['pause'])
    expect(opened).toEqual(['workflow-1'])
  } finally {
    stdout.isTTY = false
    instance.unmount()
    instance.cleanup()
  }
})

test('paused workflow remains selectable and can be resumed', async () => {
  const stdin = new FakeTerminal()
  const stdout = new FakeTerminal()
  const actions: string[] = []
  const run: WorkflowRun = {
    runId: 'paused-workflow', sessionId: 'session', projectRoot: '/project', meta: { name: 'paused audit' },
    status: 'paused', scriptHash: 'script', argsHash: 'args', optionsHash: 'options', options: {},
    createdAt: new Date().toISOString(), startedAt: new Date().toISOString(),
    usage: { agents: 0, tokens: 0, costUsd: 0 }, failures: [], worktrees: [],
  }
  const instance = renderSync(
    <ActivityFooter
      agents={[]}
      workflows={[run]}
      open
      onClose={() => {}}
      onOpenWorkflow={() => {}}
      onTaskAction={async () => ''}
      onWorkflowAction={async (_id, action) => { actions.push(action); return '' }}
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
    stdin.write('r')
    await Bun.sleep(100)
    stdin.write('x')
    await Bun.sleep(100)
    expect(actions).toEqual(['resume', 'stop'])
  } finally {
    stdout.isTTY = false
    instance.unmount()
    instance.cleanup()
  }
})

test('keeps the selected agent by id when a newly active row is inserted', async () => {
  const stdin = new FakeTerminal()
  const stdout = new FakeTerminal()
  const opened: string[] = []
  const first = fakeAgent({ id: 'first', task: 'first', startedAt: 2_000 })
  const second = fakeAgent({ id: 'second', task: 'second', startedAt: 3_000 })
  const inserted = fakeAgent({ id: 'inserted', task: 'inserted', startedAt: 1_000 })

  const makeFooter = (agents: SubagentState[]) => (
    <ActivityFooter
      agents={agents}
      workflows={[]}
      open
      onClose={() => {}}
      onOpenWorkflow={() => {}}
      onOpenSubagent={id => opened.push(id)}
      onTaskAction={async () => ''}
      onWorkflowAction={async () => ''}
    />
  )
  const instance = renderSync(makeFooter([first, second]), {
    stdin: stdin as unknown as NodeJS.ReadStream,
    stdout: stdout as unknown as NodeJS.WriteStream,
    stderr: stdout as unknown as NodeJS.WriteStream,
    exitOnCtrlC: false,
    patchConsole: false,
  })

  try {
    await Bun.sleep(100)
    // Main -> first -> second.
    stdin.write('\x1b[B')
    await Bun.sleep(50)
    stdin.write('\x1b[B')
    await Bun.sleep(80)

    // The new row sorts before the selected agent. Selection must follow the id.
    instance.rerender(makeFooter([inserted, first, second]))
    await Bun.sleep(100)
    stdin.write('\r')
    await Bun.sleep(100)

    expect(opened).toEqual(['second'])
  } finally {
    stdout.isTTY = false
    instance.unmount()
    instance.cleanup()
  }
})

test('Enter on an agent row calls onOpenSubagent', async () => {
  const stdin = new FakeTerminal()
  const stdout = new FakeTerminal()
  const opened: string[] = []

  const instance = renderSync(
    <ActivityFooter
      agents={[fakeAgent({ status: 'running' })]}
      workflows={[]}
      open
      onClose={() => {}}
      onOpenWorkflow={() => {}}
      onOpenSubagent={id => opened.push(id)}
      onTaskAction={async () => ''}
      onWorkflowAction={async () => ''}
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
    // Move the ball from main (-1) to the agent row, then press Enter
    stdin.write('\x1b[B')
    await Bun.sleep(100)
    stdin.write('\r')
    await Bun.sleep(100)
    expect(opened).toEqual(['agent-1'])
  } finally {
    stdout.isTTY = false
    instance.unmount()
    instance.cleanup()
  }
})

test('Enter on the main row calls onSelectMain (exit subagent focus)', async () => {
  const stdin = new FakeTerminal()
  const stdout = new FakeTerminal()
  let selectedMain = 0

  const instance = renderSync(
    <ActivityFooter
      agents={[fakeAgent({ status: 'running' })]}
      workflows={[]}
      open
      onClose={() => {}}
      onOpenWorkflow={() => {}}
      onOpenSubagent={() => {}}
      onSelectMain={() => { selectedMain++ }}
      onTaskAction={async () => ''}
      onWorkflowAction={async () => ''}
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
    // Main (index -1) is selected by default; Enter should call onSelectMain.
    stdin.write('\r')
    await Bun.sleep(100)
    expect(selectedMain).toBe(1)
  } finally {
    stdout.isTTY = false
    instance.unmount()
    instance.cleanup()
  }
})

test('closed state renders the main header and flat agent rows', async () => {
  const stdin = new FakeTerminal()
  const stdout = new FakeTerminal()
  const agent = fakeAgent({ status: 'running' })

  const instance = renderSync(
    <ActivityFooter
      agents={[agent]}
      workflows={[]}
      open={false}
      onClose={() => {}}
      onOpenWorkflow={() => {}}
      onTaskAction={async () => ''}
      onWorkflowAction={async () => ''}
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
    // Ink emits cursor-forward codes (\x1b[1C) instead of spaces; normalize to visible text
    const output = (stdout.read()?.toString() ?? '')
      .replace(/\x1b\[\d*C/g, ' ')
      .replace(/\x1b\[[?0-9;]*[a-zA-Z]/g, '')
    expect(output).toContain('● main')
    expect(output).toContain('◯ Coder')
  } finally {
    stdout.isTTY = false
    instance.unmount()
    instance.cleanup()
  }
})

test('task decoration replaces the closed agent row body without losing its label', async () => {
  const stdin = new FakeTerminal()
  const stdout = new FakeTerminal()
  const agent = fakeAgent({ status: 'running', task: 'audit security' })
  const instance = renderSync(
    <ActivityFooter
      agents={[agent]}
      workflows={[]}
      open={false}
      taskDecorations={new Map([[agent.id, 'custom status']])}
      onClose={() => {}}
      onOpenWorkflow={() => {}}
      onTaskAction={async () => ''}
      onWorkflowAction={async () => ''}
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
    const output = (stdout.read()?.toString() ?? '')
      .replace(/\x1b\[\d*C/g, ' ')
      .replace(/\x1b\[[?0-9;]*[a-zA-Z]/g, '')
    expect(output).toContain('◯ Coder')
    expect(output).toContain('custom status')
    expect(output).not.toContain('audit security')
  } finally {
    stdout.isTTY = false
    instance.unmount()
    instance.cleanup()
  }
})

test('renders agents pushed into the same array reference (in-place mutation)', async () => {
  const stdin = new FakeTerminal()
  const stdout = new FakeTerminal()
  const readOutput = captureTerminalOutput(stdout)
  const agents: SubagentState[] = []

  const instance = renderSync(
    <ActivityFooter
      agents={agents}
      workflows={[]}
      open={false}
      onClose={() => {}}
      onOpenWorkflow={() => {}}
      onTaskAction={async () => ''}
      onWorkflowAction={async () => ''}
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
    // Simulate useSubagents.onSubagentStart: push into the SAME array reference.
    agents.push(fakeAgent({ status: 'running' }))
    // Wait for a useClock tick so the footer re-renders with the mutated array.
    await Bun.sleep(150)
    const output = readOutput()
      .replace(/\x1b\[\d*C/g, ' ')
      .replace(/\x1b\[[?0-9;]*[a-zA-Z]/g, '')
    expect(output).toContain('◯ Coder')
  } finally {
    stdout.isTTY = false
    instance.unmount()
    instance.cleanup()
  }
})

test('open list shows ❯ ● main then ◯ main with ❯ ● on the selected agent', async () => {
  const stdin = new FakeTerminal()
  const stdout = new FakeTerminal()
  const readOutput = captureTerminalOutput(stdout)
  const agent = fakeAgent({ status: 'running' })
  const normalize = (raw: string) => raw
    .replace(/\x1b\[\d*C/g, ' ')
    .replace(/\x1b\[[?0-9;]*[a-zA-Z]/g, '')

  const instance = renderSync(
    <ActivityFooter
      agents={[agent]}
      workflows={[]}
      open
      onClose={() => {}}
      onOpenWorkflow={() => {}}
      onTaskAction={async () => ''}
      onWorkflowAction={async () => ''}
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
    // Initially main is selected and the agent row uses the ◯ icon
    const initial = normalize(readOutput())
    expect(initial).toContain('❯ ● main')
    expect(initial).toContain('◯ Coder')

    // Move the ball down: main becomes ◯ and the agent becomes ❯ ●.
    // Ink redraws only the changed cells, so assert the icon tokens in the delta.
    stdin.write('\x1b[B')
    await Bun.sleep(100)
    const selected = normalize(readOutput())
    expect(selected).toContain('◯')     // main switched to the non-selected ◯ icon
    expect(selected).toContain('❯ ●')   // agent row is now the selection
    expect(selected).toContain('x stop') // contextual hint for an active agent
  } finally {
    stdout.isTTY = false
    instance.unmount()
    instance.cleanup()
  }
})

test('agent detail mode: x cancels running agent and r resumes resumable agent', async () => {
  const stdin = new FakeTerminal()
  const stdout = new FakeTerminal()
  const agentActions: string[] = []
  const agent = fakeAgent({ status: 'running' })

  const instance = renderSync(
    <ActivityFooter
      agents={[agent]}
      workflows={[]}
      open
      onClose={() => {}}
      onOpenWorkflow={() => {}}
      onTaskAction={async (_id, action) => { agentActions.push(action); return '' }}
      onWorkflowAction={async () => ''}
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
    // Move the ball from main (-1) to the agent, then enter detail mode
    stdin.write('\x1b[B')
    await Bun.sleep(100)
    stdin.write('\r')
    await Bun.sleep(100)
    // x should cancel even in detail mode
    stdin.write('x')
    await Bun.sleep(100)
    expect(agentActions).toEqual(['cancel'])
  } finally {
    stdout.isTTY = false
    instance.unmount()
    instance.cleanup()
  }
})

test('agent detail mode: r triggers resume for a failed agent', async () => {
  const stdin = new FakeTerminal()
  const stdout = new FakeTerminal()
  const agentActions: string[] = []
  const agent = fakeAgent({ status: 'failed' })

  const instance = renderSync(
    <ActivityFooter
      agents={[agent]}
      workflows={[]}
      open
      onClose={() => {}}
      onOpenWorkflow={() => {}}
      onTaskAction={async (_id, action) => { agentActions.push(action); return '' }}
      onWorkflowAction={async () => ''}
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
    // Move the ball from main (-1) to the agent, then enter detail mode
    stdin.write('\x1b[B')
    await Bun.sleep(100)
    stdin.write('\r')
    await Bun.sleep(100)
    // r should resume in detail mode
    stdin.write('r')
    await Bun.sleep(100)
    expect(agentActions).toEqual(['resume'])
  } finally {
    stdout.isTTY = false
    instance.unmount()
    instance.cleanup()
  }
})

test('fullscreen activity rows expose the selected transcript and stop button', async () => {
  const stdin = new FakeTerminal()
  const stdout = new FakeTerminal()
  stdout.resume()
  const output = stdout as unknown as NodeJS.WriteStream
  const actions: string[] = []
  const instance = renderSync(
    <ActivityFooter agents={[fakeAgent({ lastToolInfo: 'Reviewing session expiry' })]} workflows={[]} open
      viewport={{ columns: stdout.columns, rows: stdout.rows, cwd: '/project' }}
      onClose={() => {}} onOpenWorkflow={() => {}} onOpenSubagent={id => actions.push('open ' + id)}
      onTaskAction={async (id, action) => { actions.push(action + ' ' + id); return 'Stopped' }}
      onWorkflowAction={async () => ''} />,
    { stdin: stdin as unknown as NodeJS.ReadStream, stdout: output, stderr: output, exitOnCtrlC: false, patchConsole: false },
  )
  try {
    const ink = instances.get(output)!
    ink.setAltScreenActive(true, true)
    ink.repaint()
    const click = async (label: string) => {
      await waitFor(() => terminalText(output).includes(label), label)
      const lines = terminalText(output).split('\n')
      const y = lines.findIndex(line => line.includes(label))
      expect(ink.dispatchClick(lines[y]!.indexOf(label), y)).toBe(true)
    }
    await click('audit security')
    await click('Open transcript')
    expect(terminalText(output)).toContain('Reviewing session expiry')
    await click('Stop')
    expect(actions).toEqual(['open agent-1', 'cancel agent-1'])
  } finally {
    stdout.isTTY = false
    instance.unmount()
    instance.cleanup()
  }
})
