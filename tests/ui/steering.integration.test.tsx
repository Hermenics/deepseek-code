import { loadSession, newSessionId, saveSessionCheckpoint, type SessionData } from '../../src/agent/session.js'
import inkInstances from '../../src/ink/instances.js'
import { terminalText } from '../helpers/terminalText.js'
import type { ToolPermissionHandler, ToolPermissionResult } from '../../src/agent/agent.js'
import { afterEach, expect, it, spyOn } from 'bun:test'
import React from 'react'
import { PassThrough } from 'node:stream'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { execa } from 'execa'
import * as os from 'node:os'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Agent, type AgentCallbacks } from '../../src/agent/agent.js'
import { getGoal, setGoal } from '../../src/agent/goal.js'
import { renderSync } from '../../src/ink/root.js'
import { App } from '../../src/ui/App.js'
import * as customCommands from '../../src/commands/custom.js'
import * as ignoreSetup from '../../src/tools/shared/deepseekignore.js'

class FakeTerminal extends PassThrough {
  isTTY = true
  isRaw = false
  columns = 100
  rows = 30
  setRawMode(enabled: boolean): this { this.isRaw = enabled; return this }
  ref(): this { return this }
  unref(): this { return this }
}

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>(complete => { resolve = complete })
  return { promise, resolve }
}

async function waitFor(predicate: () => boolean, message: string): Promise<void> {
  const deadline = Date.now() + 10_000
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${message}`)
    await Bun.sleep(10)
  }
}

async function typeAndSubmit(stdin: FakeTerminal, text: string): Promise<void> {
  for (const key of text) {
    stdin.write(key)
    await Bun.sleep(10)
  }
  stdin.write('\r')
  await Bun.sleep(100)
}

const roots: string[] = []
const instances: Array<ReturnType<typeof renderSync>> = []
let restoreHomedir: (() => void) | undefined
let editorAssociationSpy: ReturnType<typeof spyOn> | undefined
let priorHome: string | undefined
let priorUserProfile: string | undefined

afterEach(async () => {
  editorAssociationSpy?.mockRestore()
  editorAssociationSpy = undefined
  restoreHomedir?.()
  restoreHomedir = undefined
  for (const instance of instances.splice(0)) {
    instance.unmount()
    instance.cleanup()
  }
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
  if (priorHome === undefined) delete process.env.HOME
  else process.env.HOME = priorHome
  if (priorUserProfile === undefined) delete process.env.USERPROFILE
  else process.env.USERPROFILE = priorUserProfile
})

async function renderApp(initialMessage: string, alternateScreen = false, onSwitchSession?: (session: SessionData | null) => void, git = false, persistence?: { sessionId: string; sessionWrites: { current: Promise<void> } }) {
  const root = await mkdtemp(join(tmpdir(), 'deepseek-steering-'))
  roots.push(root)
  const home = join(root, 'home')
  const project = join(root, 'project')
  await Promise.all([mkdir(home, { recursive: true }), mkdir(project, { recursive: true })])
  if (git) await mkdir(join(project, '.git'))
  ignoreSetup.writeIgnoreDefaults(project)
  priorHome = process.env.HOME
  priorUserProfile = process.env.USERPROFILE
  process.env.HOME = home
  process.env.USERPROFILE = home
  const homedirSpy = spyOn(os, 'homedir').mockReturnValue(home)
  restoreHomedir = () => homedirSpy.mockRestore()
  // Editor onboarding must not capture this fixture's steering input.
  editorAssociationSpy = spyOn(ignoreSetup, 'shouldOfferEditorAssociation').mockReturnValue(false)

  const stdin = new FakeTerminal()
  const stdout = new FakeTerminal()
  if (onSwitchSession) {
    stdout.columns = 152
    const now = new Date().toISOString()
    await saveSessionCheckpoint({ id: newSessionId(), title: 'Review session expiry', cwd: project,
      createdAt: now, updatedAt: now, language: null, model: 'fake', provider: 'local',
      agentMessages: [], uiMessages: [], activeAgent: null, filesModified: [] })
  }
  const instance = renderSync(
    <App
      {...persistence}
      onSwitchSession={onSwitchSession}
      theme="dark"
      providerConfig={{ provider: 'local', localBaseUrl: 'http://127.0.0.1:1/v1', localModel: 'steering-test' }}
      initialSession={{ cwd: project, goal: null } as never}
      initialMessage={initialMessage}
      alternateScreen={alternateScreen}
      initialSettings={{ interaction: { defaultMode: git ? 'build' : 'plan' }, promptRefiner: { enabled: false } }}
      workspaceTrusted
    />,
    {
      stdin: stdin as unknown as NodeJS.ReadStream,
      stdout: stdout as unknown as NodeJS.WriteStream,
      stderr: stdout as unknown as NodeJS.WriteStream,
      exitOnCtrlC: false,
      patchConsole: false,
    },
  )
  instances.push(instance)
  return { stdin, stdout, project }
}

it('keeps gateway IDs private until a single model lookup is confirmed', async () => {
  const list = spyOn(Agent.prototype, 'getAvailableModels').mockResolvedValue(['local-one', 'private-two'])
  const research = spyOn(Agent.prototype, 'generateDescriptions').mockResolvedValue({ 'private-two': 'Fixture description' })
  try {
    const { stdin, stdout } = await renderApp('', true)
    const screen = () => terminalText(stdout as unknown as NodeJS.WriteStream)
    const see = (text: string) => waitFor(() => screen().includes(text), text)
    await see('Ask DeepSeek')
    await typeAndSubmit(stdin, '/model')
    await see('Select model')
    expect(research).not.toHaveBeenCalled()
    stdin.write('j')
    await see('2/2')
    stdin.write('r')
    await see('DuckDuckGo')
    expect(screen()).toContain('private-two')
    expect(screen()).toContain('may cost')
    stdin.write('\x1b')
    await see('Select model')
    expect(screen()).toContain('2/2')
    expect(research).not.toHaveBeenCalled()
    stdin.write('r')
    await see('DuckDuckGo')
    stdin.write('y')
    await see('Fixture description')
    expect(research.mock.calls).toEqual([[['private-two']]])
    expect(screen()).toContain('2/2')
    stdin.write('\x1b')
    await see('Ask DeepSeek')
  } finally {
    list.mockRestore()
    research.mockRestore()
  }
})

it('steers without a goal, waits for the active run, and precedes ordinary queued input', async () => {
  setGoal(null)
  const activeRun = deferred<void>()
  const runs: Array<{
    agent: Agent
    prompt: string
    callbacks: AgentCallbacks
    settled: boolean
    startedAfterPriorSettled: boolean
  }> = []
  const runSpy = spyOn(Agent.prototype, 'run').mockImplementation(function (this: Agent, userMessage, callbacks) {
    const prompt = typeof userMessage === 'string' ? userMessage : userMessage.text
    const prior = runs.at(-1)
    const run = {
      agent: this,
      prompt,
      callbacks,
      settled: false,
      startedAfterPriorSettled: prior?.settled ?? true,
    }
    runs.push(run)
    if (runs.length === 1) {
      return activeRun.promise.then(() => {
        run.settled = true
        callbacks.onDone()
      })
    }
    run.settled = true
    callbacks.onToken(`RUN_${runs.length}_FINISHED`)
    callbacks.onDone()
    return Promise.resolve()
  })
  const ui = await renderApp('INITIAL_TASK_MARKER')

  try {
    await waitFor(() => runs.length === 1, 'the initial Agent.run call')
    expect(getGoal()).toBeNull()
    const initialEpoch = runs[0]!.agent.getObjectiveEpoch()

    await typeAndSubmit(ui.stdin, 'ORDINARY_QUEUE_MARKER')
    await typeAndSubmit(ui.stdin, '/steer STEERING_CORRECTION_MARKER')
    await waitFor(() => runs[0]!.agent.getObjectiveEpoch() === initialEpoch + 1, 'the objective epoch to advance')

    expect(runs).toHaveLength(1)
    expect(runs[0]!.settled).toBe(false)
    expect(getGoal()).toBeNull()

    // A background command refresh can fail while the next input is already queued.
    const refresh = spyOn(customCommands, 'refreshCustomCommands').mockRejectedValueOnce(new Error('Registry unavailable'))
    try {
      activeRun.resolve()
      await waitFor(() => runs.length >= 3, 'the correction and queued prompt to run')
      expect(refresh).toHaveBeenCalled()
    } finally {
      refresh.mockRestore()
    }

    expect(runs[1]!.startedAfterPriorSettled).toBe(true)
    expect(runs[1]!.prompt).toContain('STEERING_CORRECTION_MARKER')
    expect(runs[1]!.prompt).not.toContain('ORDINARY_QUEUE_MARKER')
    expect(runs[2]!.startedAfterPriorSettled).toBe(true)
    expect(runs[2]!.prompt).toContain('ORDINARY_QUEUE_MARKER')
    expect(runs[1]!.agent.getObjectiveEpoch()).toBe(initialEpoch + 1)
  } finally {
    activeRun.resolve()
    runSpy.mockRestore()
    ui.stdout.isTTY = false
  }
}, 15_000)

it('keeps a dequeued ordinary prompt queued when steering replaces its pending timer', async () => {
  setGoal(null)
  const activeRun = deferred<void>()
  const runs: Array<{ prompt: string }> = []
  const runSpy = spyOn(Agent.prototype, 'run').mockImplementation(function (this: Agent, userMessage, callbacks) {
    const prompt = typeof userMessage === 'string' ? userMessage : userMessage.text
    runs.push({ prompt })
    if (runs.length === 1) {
      return activeRun.promise.then(() => callbacks.onDone())
    }
    callbacks.onDone()
    return Promise.resolve()
  })
  const originalSetTimeout = globalThis.setTimeout
  let interceptQueueTimer = false
  let heldQueueTimer: ReturnType<typeof setTimeout> | undefined
  let capturedQueueCallback: (() => void) | undefined
  const timerSpy = spyOn(globalThis, 'setTimeout').mockImplementation((function (
    callback: (...args: unknown[]) => void,
    delay?: number,
    ...args: unknown[]
  ) {
    if (interceptQueueTimer && delay === 0) {
      interceptQueueTimer = false
      capturedQueueCallback = () => callback(...args)
      heldQueueTimer = originalSetTimeout(() => {}, 60_000)
      return heldQueueTimer
    }
    return originalSetTimeout(callback, delay, ...args)
  }) as typeof setTimeout)
  const ui = await renderApp('INITIAL_TASK_MARKER')

  try {
    await waitFor(() => runs.length === 1, 'the initial Agent.run call')
    await typeAndSubmit(ui.stdin, 'DEQUEUED_ORDINARY_MARKER')
    interceptQueueTimer = true
    activeRun.resolve()
    await waitFor(() => capturedQueueCallback !== undefined, 'the queued prompt dispatch timer')

    await typeAndSubmit(ui.stdin, '/steer TIMER_RACE_CORRECTION_MARKER')
    await waitFor(() => runs.some(run => run.prompt.includes('TIMER_RACE_CORRECTION_MARKER')), 'the steering correction to run')
    await waitFor(() => runs.some(run => run.prompt.includes('DEQUEUED_ORDINARY_MARKER')), 'the retained ordinary prompt to run')

    expect(runs.findIndex(run => run.prompt.includes('TIMER_RACE_CORRECTION_MARKER')))
      .toBeLessThan(runs.findIndex(run => run.prompt.includes('DEQUEUED_ORDINARY_MARKER')))
  } finally {
    activeRun.resolve()
    if (heldQueueTimer) clearTimeout(heldQueueTimer)
    timerSpy.mockRestore()
    runSpy.mockRestore()
    ui.stdout.isTTY = false
  }
}, 15_000)

it('/btw answers immediately without aborting or replacing the active run', async () => {
  setGoal(null)
  const activeRun = deferred<void>()
  const runs: Array<{ agent: Agent; settled: boolean }> = []
  const runSpy = spyOn(Agent.prototype, 'run').mockImplementation(function (this: Agent) {
    const run = { agent: this, settled: false }
    runs.push(run)
    return activeRun.promise.then(() => { run.settled = true })
  })
  const askBtwSpy = spyOn(Agent.prototype, 'askBtw').mockResolvedValue('BTW_RESPONSE_MARKER')
  const abortSpy = spyOn(Agent.prototype, 'abort')
  const ui = await renderApp('INITIAL_TASK_MARKER')

  try {
    await waitFor(() => runs.length === 1, 'the initial Agent.run call')
    const initialEpoch = runs[0]!.agent.getObjectiveEpoch()
    await typeAndSubmit(ui.stdin, '/btw SIDE_QUESTION_MARKER')
    await waitFor(() => askBtwSpy.mock.calls.length === 1, 'the immediate side-question request')

    expect(askBtwSpy).toHaveBeenCalledWith('SIDE_QUESTION_MARKER', expect.any(AbortSignal))
    await expect(askBtwSpy.mock.results[0]!.value).resolves.toBe('BTW_RESPONSE_MARKER')
    expect(runs).toHaveLength(1)
    expect(runs[0]!.settled).toBe(false)
    expect(runs[0]!.agent.getObjectiveEpoch()).toBe(initialEpoch)
    expect(abortSpy).not.toHaveBeenCalled()
  } finally {
    activeRun.resolve()
    runSpy.mockRestore()
    askBtwSpy.mockRestore()
    abortSpy.mockRestore()
    ui.stdout.isTTY = false
  }
}, 15_000)

for (const resume of [false, true]) {
  it(`dispatches a single continuation at the turn limit (resume=${resume})`, async () => {
    setGoal(null)
    const prompts: string[] = []
    const run = spyOn(Agent.prototype, 'run').mockImplementation(async (input, callbacks) => {
      prompts.push(typeof input === 'string' ? input : input.text)
      callbacks.onToken('fixture')
      callbacks.onDone()
    })
    const count = spyOn(Agent.prototype, 'getTurnToolCallCount').mockReturnValue(1)
    try {
      const ui = await renderApp('SETUP')
      await waitFor(() => prompts.length === 1, 'setup')
      await Bun.sleep(250)
      if (resume) {
        const { createGoal, updateGoal } = await import('../../src/agent/goal.js')
        createGoal('audit', undefined, 1)
        updateGoal({ status: 'paused', updatedAt: new Date().toISOString() })
        await typeAndSubmit(ui.stdin, '/goal resume ')
      } else {
        await typeAndSubmit(ui.stdin, '/goal audit --turns 1')
      }
      await waitFor(() => getGoal()?.status === 'budget_limited', 'the single continuation to finish')
      await Bun.sleep(500)
      expect(prompts.filter(prompt => prompt.startsWith('[Goal continuation'))).toHaveLength(1)
    } finally {
      count.mockRestore()
      run.mockRestore()
      setGoal(null)
    }
  })
}
for (const scenario of ['keeps completed goals terminal on pause', 'accounts for the final turn on completion', 'does not advance an active goal on resume']) {
  it(scenario, async () => {
    const { createGoal, markGoalComplete } = await import('../../src/agent/goal.js')
    setGoal(null)
    const run = spyOn(Agent.prototype, 'run').mockImplementation(async function(this: Agent, _input, callbacks) {
      if (getGoal()) {
        this.tokenCount += 123
        markGoalComplete()
      }
      callbacks.onToken('fixture')
      callbacks.onDone()
    })
    try {
      const ui = await renderApp('SETUP')
      await waitFor(() => run.mock.calls.length === 1, 'setup')
      await Bun.sleep(250)
      if (scenario.startsWith('keeps')) {
        createGoal('done')
        markGoalComplete()
        await typeAndSubmit(ui.stdin, '/goal pause ')
        expect(getGoal()?.status).toBe('complete')
      } else if (scenario.startsWith('accounts')) {
        await typeAndSubmit(ui.stdin, '/goal finish now ')
        await waitFor(() => getGoal()?.status === 'complete', 'final turn')
        await Bun.sleep(350)
        expect(getGoal()?.tokensUsed).toBe(123)
      } else {
        createGoal('in progress', undefined, 1)
        await typeAndSubmit(ui.stdin, '/goal resume ')
        await Bun.sleep(500)
        expect(getGoal()?.continuations).toBe(0)
      }
    } finally {
      run.mockRestore()
      setGoal(null)
    }
  }, 15_000)
}

it('drains queued local commands before the next prompt and cancels a paused goal continuation', async () => {
  setGoal(null)
  const started = deferred()
  const finish = deferred()
  const prompts: string[] = []
  const run = spyOn(Agent.prototype, 'run').mockImplementation(async (input, cb) => {
    prompts.push(typeof input === 'string' ? input : input.text)
    if (prompts.length === 2) {
      started.resolve()
      await finish.promise
    }
    cb.onToken('fixture')
    cb.onDone()
  })
  try {
    const ui = await renderApp('SETUP')
    await waitFor(() => prompts.length === 1, 'setup')
    await Bun.sleep(250)
    await typeAndSubmit(ui.stdin, '/goal task --turns 1')
    await started.promise
    await typeAndSubmit(ui.stdin, '/goal pause ')
    await typeAndSubmit(ui.stdin, '/cwd ')
    await typeAndSubmit(ui.stdin, 'NEXT_PROMPT')
    finish.resolve()
    await waitFor(() => prompts.length >= 3, 'queued prompt after local commands')
    await Bun.sleep(400)
    expect(prompts.slice(2)).toEqual(['NEXT_PROMPT'])
    expect(getGoal()?.status).toBe('paused')
    expect(getGoal()?.continuations).toBe(0)
  } finally {
    finish.resolve()
    run.mockRestore()
    setGoal(null)
  }
}, 15_000)

it('keeps the draft through F6, scoped mouse approval and review of a queued long command', async () => {
  let ask: ToolPermissionHandler | null = null
  const original = Agent.prototype.setToolPermissionHandler
  const binding = spyOn(Agent.prototype, 'setToolPermissionHandler').mockImplementation(function (this: Agent, handler) {
    ask = handler
    original.call(this, handler)
  })
  const done = deferred()
  const run = spyOn(Agent.prototype, 'run').mockImplementation(async (_, callbacks) => {
    callbacks.onStep?.({ active: 'Running the test', done: 'Test completed' })
    callbacks.onToolCall('shell', { command: 'bun test session.ts' }, 'test-call')
    await done.promise
    callbacks.onDone()
  })
  const decisions: ToolPermissionResult[] = []
  try {
    const { stdin, stdout } = await renderApp('Check session expiry', true)
    const output = stdout as unknown as NodeJS.WriteStream
    const ink = inkInstances.get(output)!
    ink.setAltScreenActive(true, true)
    const screen = () => terminalText(output)
    const see = async (text: string) => waitFor(() => screen().includes(text), text)
    const click = (label: string) => {
      const lines = screen().split('\n')
      const row = lines.findIndex(line => line.includes(label))
      expect(row).toBeGreaterThanOrEqual(0)
      expect(ink.dispatchClick(lines[row]!.indexOf(label), row)).toBe(true)
    }
    await waitFor(() => !!ask && run.mock.calls.length === 1, 'ready agent')
    stdin.write('draft')
    await see('draft')
    const request = (command: string) => ask!({ toolName: 'shell', args: { command }, reason: 'permission',
      shellScope: 'bun test', shellScopeKind: 'prefix', shellCwd: '/project' }).then(result => decisions.push(result))
    const first = request('bun test session.ts')
    const second = request('bun test ' + 'tests/long-name.ts '.repeat(10) + '--coverage')
    await see('Allow once')
    expect(screen()).toContain('Waiting for approval')
    expect(screen()).not.toContain("Deny won't undo edits")
    expect(screen()).not.toContain('Bash(bun test')
    expect(screen()).not.toContain('Running the test')
    stdin.write('123')
    await see('draft123')
    expect(decisions).toEqual([])
    stdin.write('\x1b[17~')
    await see('Allow all bun test commands')
    click('Allow all')
    await first
    await see('...')
    expect(screen()).not.toContain('Allow once')
    click('[ Review ]')
    await see('--coverage')
    expect(screen()).toContain('draft123')
    stdin.write('\x1b')
    await see('[ Review ]')
    expect(decisions).toEqual(['scope'])
    click('bun test')
    await see('--coverage')
    click('Deny')
    await second
    expect(decisions).toEqual(['scope', 'reject'])
    await waitFor(() => !screen().includes('--coverage') && !screen().includes('Waiting for approval') && screen().includes('draft123'), 'composer focus restored')
    stdin.write('xyz')
    await see('draft123xyz')
  } finally {
    done.resolve()
    binding.mockRestore()
    run.mockRestore()
  }
}, 30000)

it('opens saved chats by keyboard and mouse, protecting drafts across sidebar resizes', async () => {
  const opened: Array<string | undefined> = []
  const { stdin, stdout } = await renderApp('', true, session => opened.push(session?.title))
  const output = stdout as unknown as NodeJS.WriteStream
  const ink = inkInstances.get(output)!
  ink.setAltScreenActive(true, true)
  const screen = () => terminalText(output)
  const see = (text: string) => waitFor(() => screen().includes(text), text)
  const savedChat = 'Review session expiry'
  const chatPosition = (label: string): [number, number] => {
    const rows = screen().split('\n')
    const row = rows.findIndex(line => line.includes(label))
    expect(row).toBeGreaterThanOrEqual(0)
    return [rows[row]!.indexOf(label), row]
  }
  const click = () => expect(ink.dispatchClick(...chatPosition(savedChat))).toBe(true)
  await see('Review session expiry')
  expect(screen().split('\n')[0]).toContain('╭')
  expect(screen().split('\n')[stdout.rows - 1]).toContain('╯')
  await see('Ask DeepSeek')
  ink.dispatchHover(...chatPosition(savedChat))
  await see('› ' + savedChat)
  expect(screen()).not.toContain('› New chat')
  expect(screen()).toContain('focus chats')
  expect(opened).toEqual([])
  ink.dispatchHover(...chatPosition('+ New'))
  // The pointer has changed targets but is still inside the sidebar.
  await Bun.sleep(50)
  expect(screen()).toContain('› ' + savedChat)
  const seeHidden = () => waitFor(() => !/› (?:New chat|Review session expiry)/.test(screen()), 'hidden chat selector')
  ink.dispatchHover(60, 4)
  await seeHidden()
  stdin.write('\x1b[D')
  await see('Enter open')
  await see('› ' + savedChat)
  ink.dispatchHover(...chatPosition(savedChat))
  ink.dispatchHover(60, 4)
  await seeHidden()
  stdin.write('\x1b[A')
  await see('› New chat')
  ink.dispatchHover(...chatPosition(savedChat))
  await see('› ' + savedChat)
  expect(opened).toEqual([])
  stdin.write('\r')
  await waitFor(() => opened.length === 1, 'keyboard switch')
  stdin.write('\x1b[C')
  await see('focus chats')
  click()
  await waitFor(() => opened.length === 2, 'mouse switch')
  stdin.write('unfinished prompt')
  await see('unfinished prompt')
  click()
  await see('Finish your draft first')
  expect(opened).toEqual(['Review session expiry', 'Review session expiry'])
  stdout.columns = 90
  stdout.emit('resize')
  await waitFor(() => !screen().includes('All chats'), 'collapsed sidebar')
  expect(screen()).toContain('unfinished prompt')
  stdout.columns = 150
  stdout.emit('resize')
  await see('All chats')
  expect(screen()).toContain('unfinished prompt')
})

it('keeps the current chat while a turn is running', async () => {
  const done = deferred()
  const run = spyOn(Agent.prototype, 'run').mockImplementation(async (_, callbacks) => {
    await done.promise
    callbacks.onDone()
  })
  const opened: unknown[] = []
  try {
    const { stdout } = await renderApp('Run the checks', true, session => opened.push(session))
    const output = stdout as unknown as NodeJS.WriteStream
    const ink = inkInstances.get(output)!
    ink.setAltScreenActive(true, true)
    await waitFor(() => run.mock.calls.length === 1 && terminalText(output).includes('Working'), 'working chat')
    const lines = terminalText(output).split('\n')
    const row = lines.findIndex(line => line.includes('+ New'))
    expect(ink.dispatchClick(lines[row]!.indexOf('+ New'), row)).toBe(true)
    await waitFor(() => terminalText(output).includes('Finish the current turn'), 'busy guard')
    expect(opened).toEqual([])
  } finally {
    done.resolve()
    run.mockRestore()
  }
})

it('keeps the full chat sidebar in place while the transcript scrolls', async () => {
  const done = deferred()
  let active: AgentCallbacks | undefined
  const run = spyOn(Agent.prototype, 'run').mockImplementation(async (_, callbacks) => {
    active = callbacks
    await done.promise
    callbacks.onDone()
  })
  try {
    const { stdin, stdout } = await renderApp('List the changes', true, () => {})
    const output = stdout as unknown as NodeJS.WriteStream
    inkInstances.get(output)!.setAltScreenActive(true, true)
    const screen = () => terminalText(output)
    const sidebar = () => screen().split('\n').map(row => row.slice(0, 34).trimEnd())
    await waitFor(() => Boolean(active) && screen().includes('All chats (2)') && screen().includes('Working'), 'active chat sidebar')
    const fixed = sidebar()

    active!.onToken(Array.from({ length: 60 }, (_, i) => `- Transcript line ${i + 1}\n`).join(''))
    await waitFor(() => screen().includes('Transcript line 60'), 'latest transcript line')
    expect(sidebar()).toEqual(fixed)

    active!.onToken('- Transcript line 61\n')
    await waitFor(() => screen().includes('Transcript line 61'), 'followed stream')
    expect(sidebar()).toEqual(fixed)

    stdin.write('\x1b[5~')
    await waitFor(() => !screen().includes('Transcript line 61'), 'older transcript lines')
    expect(sidebar()).toEqual(fixed)

    stdin.write('\x1b[6~')
    await waitFor(() => screen().includes('Transcript line 61'), 'latest transcript line again')
    expect(sidebar()).toEqual(fixed)
  } finally {
    done.resolve()
    run.mockRestore()
  }
})

it('shows the assistant heading before thinking, tools, or reply text arrive', async () => {
  const done = deferred()
  let active: AgentCallbacks | undefined
  const run = spyOn(Agent.prototype, 'run').mockImplementation(async (_, callbacks) => {
    active = callbacks
    await done.promise
    callbacks.onDone()
  })
  try {
    const { stdout } = await renderApp('Run the checks', true, () => {})
    const output = stdout as unknown as NodeJS.WriteStream
    inkInstances.get(output)!.setAltScreenActive(true, true)
    const screen = () => terminalText(output)
    const headings = () => screen().split('\n').filter(line => line.slice(34).trim() === 'DeepSeek')
    await waitFor(() => Boolean(active) && screen().includes('Working'), 'active turn')
    expect(headings()).toHaveLength(1)

    active!.onThinking!('Reasoning about the checks')
    await waitFor(() => screen().includes('Thinking for'), 'live thinking')
    expect(screen()).toMatch(/Run the checks[\s\S]*\bDeepSeek\s*\n[\s\S]*Thinking for/)

    active!.onToken('I will read the README first.')
    await waitFor(() => screen().includes('I will read the README first.'), 'intermediate reply')
    active!.onToolCall('read_file', { path: 'README.md' }, 'read-1')
    await waitFor(() => screen().includes('Read(README.md)'), 'live tool')
    expect(screen()).toContain('I will read the README first.')
    expect(headings()).toHaveLength(1)

    active!.onToolResult('read_file', 'Read complete', { path: 'README.md' }, 'read-1')
    active!.onToken('Checks are complete.')
    await waitFor(() => screen().includes('Checks are complete.'), 'streamed reply')
    expect(headings()).toHaveLength(1)

    done.resolve()
    await waitFor(() => screen().includes('Work collapsed'), 'completed reply')
    expect(headings()).toHaveLength(1)
  } finally {
    done.resolve()
    run.mockRestore()
  }
})


it('cancels worktree setup without dispatch and restores the draft exactly once', async () => {
  const sent: string[] = []
  const runSpy = spyOn(Agent.prototype, 'run').mockImplementation(async (input, callbacks) => {
    sent.push(typeof input === 'string' ? input : input.text)
    callbacks.onDone()
  })
  try {
    const { stdin, stdout } = await renderApp('', true, undefined, true)
    const screen = () => terminalText(stdout as unknown as NodeJS.WriteStream)
    await waitFor(() => screen().includes('Ask DeepSeek'), 'empty editor')
    await typeAndSubmit(stdin, 'Inspect timer')
    await waitFor(() => screen().includes('worktree') || sent.length > 0, 'worktree question')
    expect(sent).toEqual([])
    expect(screen()).toContain('current folder')
    expect(screen()).toContain('last commit')
    stdin.write('\x1b[200~y\x1b[201~')
    await Bun.sleep(100)
    expect(screen()).toContain('worktree')
    stdin.write('\x1b')
    await waitFor(() => !screen().includes('worktree'), 'cancel worktree')
    expect(sent).toEqual([])
    expect(screen()).toContain('Inspect timer')
    await typeAndSubmit(stdin, ' now')
    await waitFor(() => screen().includes('worktree'), 'worktree question again')
    stdin.write('n')
    await waitFor(() => sent.length === 1 && screen().includes('Ask DeepSeek'), 'empty draft after dispatch')
    expect(sent).toEqual(['Inspect timer now'])
    stdin.write('X')
    await waitFor(() => screen().includes('X'), 'follow-up text')
    expect(screen()).not.toContain('Inspect timer nowX')
  } finally { runSpy.mockRestore() }
})


it('can use the current folder for this chat only after an explicit choice', async () => {
  const sent: string[] = []
  const run = spyOn(Agent.prototype, 'run').mockImplementation(async (input, callbacks) => {
    sent.push(typeof input === 'string' ? input : input.text)
    callbacks.onDone()
  })
  try {
    const { stdin, stdout } = await renderApp('', true, undefined, true)
    const output = stdout as unknown as NodeJS.WriteStream
    const ink = inkInstances.get(output)!
    ink.setAltScreenActive(true, true)
    const screen = () => terminalText(output)
    const see = (text: string) => waitFor(() => screen().includes(text), text)
    await see('Ask DeepSeek')
    await typeAndSubmit(stdin, 'First')
    await see('isolated Git')
    expect(screen()).toContain('[c] current for chat')
    stdin.write('n')
    await see('Ask DeepSeek')
    await typeAndSubmit(stdin, 'Second')
    await see('isolated Git')
    stdin.write('\x1b[200~c\x1b[201~')
    await Bun.sleep(60)
    expect(sent).toEqual(['First'])
    const rows = screen().split('\n')
    const index = rows.findIndex(line => line.includes('[c] current'))
    expect(ink.dispatchClick(rows[index]!.indexOf('current for chat'), index)).toBe(true)
    await see('Ask DeepSeek')
    await typeAndSubmit(stdin, 'Third')
    await waitFor(() => sent.length === 3 || screen().includes('isolated Git'), 'third turn')
    expect(sent).toEqual(['First', 'Second', 'Third'])
    await see('Ask DeepSeek')
    await typeAndSubmit(stdin, '/clear')
    await see('›  /clear')
    stdin.write('\r') // A destructive command completes into a draft first.
    await see('Ask DeepSeek')
    await typeAndSubmit(stdin, 'Fourth')
    await see('isolated Git')
    expect(sent).toHaveLength(3)
    stdin.write('c')
    await waitFor(() => sent.length === 4, 'keyboard selection')
  } finally { run.mockRestore() }
}, 25_000)

it('queues the complete transcript before a completed turn can unmount', async () => {
  const sessionId = newSessionId()
  const sessionWrites = { current: Promise.resolve() }
  const finished = deferred()
  const run = spyOn(Agent.prototype, 'run').mockImplementation(async (_message, callbacks) => {
    callbacks.onToken('FAST_RESPONSE')
    callbacks.onDone()
    finished.resolve()
  })
  try {
    await renderApp('FAST_PROMPT', false, undefined, false, { sessionId, sessionWrites })
    await finished.promise
    const instance = instances.pop()!
    instance.unmount()
    instance.cleanup()
    await sessionWrites.current
    const saved = await loadSession(sessionId)
    expect(saved?.uiMessages.map(message => message.content)).toContain('FAST_PROMPT')
    expect(saved?.uiMessages.at(-1)?.content).toBe('FAST_RESPONSE')
  } finally {
    run.mockRestore()
  }
})

it('reviews Git beside chat when it fits, retains the reading position and never types review keys into the prompt', async () => {
  const { stdin, stdout, project } = await renderApp('', true, () => { throw new Error('Unexpected chat switch') })
  const output = stdout as unknown as NodeJS.WriteStream
  const ink = inkInstances.get(output)!
  ink.setAltScreenActive(true, true)
  const screen = () => terminalText(output)
  const see = (text: string) => waitFor(() => screen().includes(text), text)
  const resize = (columns: number) => {
    stdout.columns = columns
    stdout.rows = 32
    stdout.emit('resize')
  }
  const timer = 'exports.toSeconds = (ms) => ms / 1000'
  await execa('git', ['init', '-q'], { cwd: project })
  await writeFile(join(project, 'timer.js'), timer + '\n' + Array.from({ length: 75 }, (_, i) => 'line ' + i).join('\n') + '\n')
  await execa('git', ['add', 'timer.js'], { cwd: project })
  await see('Ask DeepSeek')
  resize(110)
  await typeAndSubmit(stdin, '/diff')
  await see('Git changes')
  expect(screen()).toContain('Ask DeepSeek')
  expect(screen()).toContain('+' + timer)
  expect(screen()).toContain('f expand')
  stdin.write('\x1b[F')
  await see('line 74')
  stdin.write('f')
  await see('f split')
  expect(screen()).not.toContain('Ask DeepSeek')
  expect(screen()).toContain('line 74')
  stdin.write('f')
  await see('Ask DeepSeek')
  resize(80)
  await waitFor(() => !screen().includes('Ask DeepSeek'), 'full-width review')
  expect(screen()).toContain('line 74')
  expect(screen()).not.toContain('f split')
  resize(152)
  await see('Chats')
  expect(screen()).toContain('Ask DeepSeek')
  expect(screen()).toContain('line 74')
  stdin.write('q')
  await waitFor(() => !screen().includes('Git changes'), 'review closed')
  expect(screen()).toContain('Ask DeepSeek')
  expect(screen()).not.toContain('›  q')
}, 25_000)

it('searches help without running the highlighted command and keeps the current permission mode visible on a small screen', async () => {
  const { stdin, stdout } = await renderApp('', true)
  const output = stdout as unknown as NodeJS.WriteStream
  const ink = inkInstances.get(output)!
  ink.setAltScreenActive(true, true)
  const screen = () => terminalText(output)
  const see = (text: string) => waitFor(() => screen().includes(text), text)
  await see('Ask DeepSeek')
  stdout.columns = 56
  stdout.rows = 16
  stdout.emit('resize')
  stdin.write('/help')
  await see('/help')
  stdin.write('\r')
  await see('Search commands')
  stdin.write('perm')
  await see('› /permissions')
  stdin.write('\x15')
  await see('Type a name')
  stdin.write('risk')
  await see('risk█')
  await see('› /permissions')
  stdin.write('\x15')
  await see('Type a name')
  stdin.write('logout')
  await see('› /logout')
  stdin.write('\r')
  await see('›  /logout')
  expect(screen()).not.toContain('Search commands')
  stdin.write('\x15')
  await see('Ask DeepSeek')
  stdin.write('/permissions')
  await see('/permissions')
  stdin.write('\r')
  await see('Permissions')
  await see('Current · Plan')
  expect(screen()).toContain('Build')
  expect(screen()).toContain('Auto')
  const click = (label: string) => {
    const lines = screen().split('\n')
    // The home guidance above the composer also names the mode until the next frame.
    const row = lines.findLastIndex(line => line.includes(label))
    expect(row).toBeGreaterThanOrEqual(0)
    expect(ink.dispatchClick(lines[row]!.indexOf(label), row)).toBe(true)
  }
  click('Auto')
  await see('Enable Auto')
  stdin.write('\x1b[200~y\x1b[201~')
  await Bun.sleep(40)
  expect(screen()).toContain('Enable Auto')
  stdin.write('\x1b')
  await waitFor(() => !screen().includes('Enable Auto'), 'cancelled mode change')
  expect(screen()).toContain('Current · Plan')
  stdin.write('\t')
  await see('Settings allow rules')
  stdin.write('\t')
  await see('Tab rules')
  click('Review')
  await see('Ask DeepSeek')
  expect(screen()).toContain('Review')
  stdin.write('unfinished draft')
  await see('unfinished draft')
  click('Review')
  await see('Current · Review')
  stdin.write('c')
  await see('Settings / Permissions')
  stdin.write('\x1b')
  await see('unfinished draft')
  expect(screen()).not.toContain('Decision order')
}, 30000)

it('keeps the project as the resume location after a turn in an isolated worktree', async () => {
  const sessionId = newSessionId()
  const sessionWrites = { current: Promise.resolve() }
  const finished = deferred()
  let workspace = ''
  const run = spyOn(Agent.prototype, 'run').mockImplementation(async function (this: Agent, _input, callbacks) {
    workspace = this.getWorkingDirectory()
    callbacks.onToken('ISOLATED_RESPONSE')
    callbacks.onDone()
    finished.resolve()
  })
  try {
    const { execa } = await import('execa')
    const { stdin, stdout, project } = await renderApp('', true, undefined, true, { sessionId, sessionWrites })
    const screen = () => terminalText(stdout as unknown as NodeJS.WriteStream)
    await execa('git', ['init', '-q'], { cwd: project })
    await execa('git', ['-c', 'user.email=test@example.com', '-c', 'user.name=Test', 'commit', '--allow-empty', '-qm', 'base'], { cwd: project })
    await waitFor(() => screen().includes('Ask DeepSeek'), 'empty editor')
    await typeAndSubmit(stdin, 'Check this checkout')
    await waitFor(() => screen().includes('worktree'), 'worktree question')
    stdin.write('y')
    await finished.promise
    await sessionWrites.current
    expect(workspace).toContain(join('.deepseek', 'worktrees'))
    expect((await loadSession(sessionId, project))?.uiMessages.at(-1)?.content).toBe('ISOLATED_RESPONSE')
  } finally {
    run.mockRestore()
  }
})
