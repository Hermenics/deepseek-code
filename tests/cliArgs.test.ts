import { expect, test } from 'bun:test'
import { parseCliArgs } from '../src/entrypoints/cliArgs.js'
import { parsePipeArgs } from '../src/entrypoints/pipe.js'

test('startup keeps every word and respects literal flags after --', () => {
  expect(parseCliArgs(['explain', 'these', 'changes']).initialMessage).toBe('explain these changes')
  expect(parseCliArgs(['agent', 'review', 'first', 'second'])).toMatchObject({ agentName: 'review', initialMessage: 'first second' })
  expect(parseCliArgs(['--', 'logout', '--pipe', '--json'])).toMatchObject({ command: 'chat', initialMessage: 'logout --pipe --json' })
  expect(parseCliArgs(['--resume'])).toMatchObject({ command: 'resume', resumeId: null })
  expect(parseCliArgs(['--resume', 'abc123'])).toMatchObject({ command: 'resume', resumeId: 'abc123' })
  expect(parseCliArgs(['--pipe', '--json']).command).toBe('pipe')
  expect(parseCliArgs(['--pipe', '--help']).command).toBe('help')
})

test('invalid options and subcommands cannot silently dispatch a different task', () => {
  for (const args of [['--versoin'], ['agent'], ['--resume', '--bad'], ['--resume', 'abc', 'other'],
    ['--json'], ['--jsonl'], ['--output-schema', 'schema.json'], ['logout', 'unexpected'], ['update', '--bad']]) {
    expect(() => parseCliArgs(args)).toThrow()
  }
  expect(parseCliArgs(['logout', '--help']).command).toBe('help')
  expect(parseCliArgs(['update', '-h']).command).toBe('help')
})

test('pipe rejects a mistyped option and keeps literal arguments after --', () => {
  expect(parsePipeArgs(['--pipe', '--jsno']).parseError).toContain('--jsno')
  expect(parsePipeArgs(['--pipe', '--', '--json', '--output-schema', 'test'])).toMatchObject({
    format: 'text', promptArgs: ['--json', '--output-schema', 'test'],
  })
})
