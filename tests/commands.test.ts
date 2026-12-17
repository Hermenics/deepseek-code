import { describe, it, expect } from 'bun:test'
import { COMMAND_DESCRIPTIONS, COMMAND_SUGGESTIONS, parseCommand } from '../src/commands.js'
import { getMatches } from '../src/ui/input/commandMatches.js'
import { getArgumentHint } from '../src/ui/input/ghost/argumentHints.js'

describe('parseCommand', () => {
  it('returns null for non-commands', () => {
    expect(parseCommand('hello')).toBeNull()
    expect(parseCommand('')).toBeNull()
  })

  it('parses /quit and /q', () => {
    expect(parseCommand('/quit')).toEqual({ type: 'quit' })
    expect(parseCommand('/q')).toEqual({ type: 'quit' })
  })

  it('parses /clear', () => {
    expect(parseCommand('/clear')).toEqual({ type: 'clear' })
  })

  it('parses /help', () => {
    expect(parseCommand('/help')).toEqual({ type: 'help' })
  })

  it('parses /agents', () => {
    expect(parseCommand('/agents')).toEqual({ type: 'agents' })
  })

  it('parses /revise with its replacement objective', () => {
    expect(parseCommand('/revise Replace the current objective')).toEqual({
      type: 'revise',
      objective: 'Replace the current objective',
    })
  })

  it('offers /revise in slash-command autocomplete', () => {
    expect(COMMAND_SUGGESTIONS).toContain('/revise')
    expect(COMMAND_DESCRIPTIONS['/revise']).toBeString()
    expect(getMatches('/rev')).toContain('/revise')
    expect(getArgumentHint('/revise')).toMatchObject({ text: '<new objective>', fullCommand: '/revise' })
  })

  it('parses /config', () => {
    expect(parseCommand('/config')).toEqual({ type: 'config' })
  })

  it('parses /agent <name>', () => {
    expect(parseCommand('/agent rust-expert')).toEqual({ type: 'agent', name: 'rust-expert' })
  })

  it('returns unknown for /agent without name', () => {
    const result = parseCommand('/agent')
    expect(result?.type).toBe('unknown')
  })

  it('parses /model deepseek-chat', () => {
    expect(parseCommand('/model deepseek-chat')).toEqual({ type: 'model', model: 'deepseek-chat' })
  })

  it('parses /model deepseek-reasoner', () => {
    expect(parseCommand('/model deepseek-reasoner')).toEqual({ type: 'model', model: 'deepseek-reasoner' })
  })

  it('accepts any model string (no hardcoded validation)', () => {
    expect(parseCommand('/model gpt-4')).toEqual({ type: 'model', model: 'gpt-4' })
  })

  it('parses /model with any string model name', () => {
    expect(parseCommand('/model deepseek-v4-flash')).toEqual({ type: 'model', model: 'deepseek-v4-flash' })
  })

  it('parses /model with arbitrary model name', () => {
    expect(parseCommand('/model llama3')).toEqual({ type: 'model', model: 'llama3' })
  })

  it('returns models selector for /model without argument', () => {
    const result = parseCommand('/model')
    expect(result?.type).toBe('models')
  })

  it('returns models selector for /model with empty space', () => {
    const result = parseCommand('/model ')
    expect(result?.type).toBe('models')
  })

  it('parses /model with special characters (dots, colon, version suffix)', () => {
    const model = 'anthropic.claude-3-5-sonnet-20241022-v2:0'
    expect(parseCommand(`/model ${model}`)).toEqual({ type: 'model', model })
  })

  it('parses /model with slash (provider/model format)', () => {
    const model = 'google/gemini-2.0-flash-001'
    // split on whitespace — the slash is part of the first token
    expect(parseCommand(`/model ${model}`)).toEqual({ type: 'model', model })
  })

  it('returns unknown for unknown commands', () => {
    const result = parseCommand('/foobar')
    expect(result?.type).toBe('unknown')
  })
})

describe('parseCommand — context', () => {
  it('parses /context', () => {
    expect(parseCommand('/context')).toEqual({ type: 'context' })
  })

  it('parses /ctx alias', () => {
    expect(parseCommand('/ctx')).toEqual({ type: 'context' })
  })
})

describe('parseCommand — task orchestration', () => {
  it('parses task inspection and lifecycle actions', () => {
    expect(parseCommand('/tasks')).toEqual({ type: 'tasks' })
    expect(parseCommand('/task abc')).toEqual({ type: 'task', id: 'abc', action: 'status' })
    expect(parseCommand('/task abc cancel')).toEqual({ type: 'task', id: 'abc', action: 'cancel' })
    expect(parseCommand('/task abc integrate')).toEqual({ type: 'task', id: 'abc', action: 'integrate' })
    expect(parseCommand('/task abc reconcile no-effect I checked the remote state and no effect occurred')).toEqual({
      type: 'task', id: 'abc', action: 'reconcile', resolution: 'no-effect', evidence: 'I checked the remote state and no effect occurred',
    })
  })

  it('parses structured mailbox messages and rejects incomplete actions', () => {
    expect(parseCommand('/task abc message need permission')).toEqual({ type: 'task', id: 'abc', action: 'message', message: 'need permission' })
    expect(parseCommand('/task abc message')?.type).toBe('unknown')
    expect(parseCommand('/task abc reconcile no-effect')?.type).toBe('unknown')
    expect(parseCommand('/task')?.type).toBe('unknown')
  })
})

describe('parseCommand — worktree', () => {
  it('parses /worktree with no args → create', () => {
    expect(parseCommand('/worktree')).toEqual({ type: 'worktree', action: 'create' })
  })

  it('parses /wt alias → create', () => {
    expect(parseCommand('/wt')).toEqual({ type: 'worktree', action: 'create' })
  })

  it('parses /worktree exit → keep: false', () => {
    expect(parseCommand('/worktree exit')).toEqual({ type: 'worktree', action: 'exit', keep: false })
  })

  it('parses /worktree exit keep → keep: true', () => {
    expect(parseCommand('/worktree exit keep')).toEqual({ type: 'worktree', action: 'exit', keep: true })
  })

  it('parses /worktree enter swift-fox', () => {
    expect(parseCommand('/worktree enter swift-fox')).toEqual({ type: 'worktree', action: 'enter', name: 'swift-fox' })
  })

  it('parses /worktree list', () => {
    expect(parseCommand('/worktree list')).toEqual({ type: 'worktree', action: 'list' })
  })

  it('parses /worktree ls alias', () => {
    expect(parseCommand('/worktree ls')).toEqual({ type: 'worktree', action: 'list' })
  })

  it('parses /worktree status', () => {
    expect(parseCommand('/worktree status')).toEqual({ type: 'worktree', action: 'status' })
  })

  it('parses /worktree leave as exit', () => {
    expect(parseCommand('/worktree leave')).toEqual({ type: 'worktree', action: 'exit', keep: false })
  })
})

describe('parseCommand — branch', () => {
  it('parses /branch without a title', () => {
    expect(parseCommand('/branch')).toEqual({ type: 'branch' })
  })

  it('parses an optional branch title', () => {
    expect(parseCommand('/branch investigate auth flow')).toEqual({ type: 'branch', title: 'investigate auth flow' })
  })
})

describe('parseCommand — parallel and multi-root commands', () => {
  it('parses batch prompts and background work', () => {
    expect(parseCommand('/batch inspect auth -- run tests')).toEqual({ type: 'batch', prompts: ['inspect auth', 'run tests'] })
    expect(parseCommand('/background monitor the build')).toEqual({ type: 'background', prompt: 'monitor the build' })
    expect(parseCommand('/background')?.type).toBe('unknown')
  })

  it('parses additional directory management', () => {
    expect(parseCommand('/add-dir')).toEqual({ type: 'add-dir', action: 'list' })
    expect(parseCommand('/add-dir ../outside')).toEqual({ type: 'add-dir', action: 'add', path: '../outside' })
    expect(parseCommand('/add-dir remove /tmp/work')).toEqual({ type: 'add-dir', action: 'remove', path: '/tmp/work' })
  })
})

it('does not treat an unrecognized keep option as a request to remove a worktree', () => {
  for (const input of ['/worktree exit kep', '/wt leave --keep', '/wt exit keep other']) {
    expect(parseCommand(input)).toMatchObject({ type: 'unknown', input: expect.stringContaining('/worktree exit') })
  }
})
