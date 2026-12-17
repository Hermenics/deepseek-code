import { expect, it } from 'bun:test'
import { commandPreview, shellChoices } from '../../../src/ui/questions/ShellPermission.js'

it('clips by terminal cells without splitting wide or combined characters', () => {
  expect(commandPreview('run 文件.test', 9)).toBe('run 文...')
  expect(commandPreview('e\u0301abcdef', 4)).toBe('e\u0301...')
  expect(commandPreview('bun test', 8)).toBe('bun test')
  expect(commandPreview('bun test', 2)).toBe('..')
})

it('never offers a reusable scope for lifecycle risk, even with a suggested prefix', () => {
  const choices = shellChoices({ toolName: 'shell', reason: 'risk', args: { command: 'npm rebuild' },
    shellScope: 'npm rebuild', shellScopeKind: 'prefix' })
  expect(choices.map(choice => choice.result)).toEqual(['once', 'reject', 'deny'])
})

it('keeps the exact-command label independent of sensitive arguments', () => {
  const command = 'example --private value'
  const choices = shellChoices({ toolName: 'shell', reason: 'permission', args: { command },
    shellScope: command, shellScopeKind: 'exact' })
  expect(choices[1]).toEqual({ label: 'Allow this exact command again', result: 'scope' })
})
