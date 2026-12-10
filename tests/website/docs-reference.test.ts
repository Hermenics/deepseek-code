import { expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { COMMAND_SUGGESTIONS } from '../../src/commands/index.js'
import { FEATURES } from '../../src/features.js'
import { allTools } from '../../src/tools/index.js'

function reference(page: string): string {
  return readFileSync(new URL(`../../website/src/docs/pages/${page}.jsx`, import.meta.url), 'utf8')
}

it('documents every built-in tool, slash command and alias', () => {
  const tools = reference('Tools')
  for (const { name } of allTools) expect(tools).toContain(`["${name}",`)
  const commands = new Set(reference('SlashCommands').match(/\/[a-z][a-z-]*/g))
  expect(COMMAND_SUGGESTIONS.filter(command => !commands.has(command))).toEqual([])
})

it('lists the actual default for every feature flag', () => {
  const featureRows = [...reference('Features').matchAll(/\["(\w+)", "[^"]+", "(true|false)",/g)]
  const documented = Object.fromEntries(featureRows.map(([, name, value]) => [name, value === 'true']))
  const defaults = Object.fromEntries(Object.entries(FEATURES).map(([name, flag]) => [name, flag.default]))
  expect(documented).toEqual(defaults)
})
