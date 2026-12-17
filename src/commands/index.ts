import type { Command, CommandCompletionContext, CommandResult } from './types.js'

import help from './help/index.js'
import model from './model/index.js'
import clear from './clear/index.js'
import compact from './compact/index.js'
import plan from './plan/index.js'
import review from './review/index.js'
import config from './config/index.js'
import agent from './agent/index.js'
import agents from './agents/index.js'
import vim from './vim/index.js'
import quit from './quit/index.js'
import checkpoint from './checkpoint/index.js'
import sessions from './sessions/index.js'
import undo from './undo/index.js'
import retry from './retry/index.js'
import cost from './cost/index.js'
import ignore from './ignore/index.js'
import diff from './diff/index.js'
import resume from './resume/index.js'
import files from './files/index.js'
import tools from './tools/index.js'
import doctor from './doctor/index.js'
import verify from './verify/index.js'
import catalog from './catalog/index.js'
import system from './system/index.js'
import permissions from './permissions/index.js'
import btw from './btw/index.js'
import revise from './revise/index.js'
import steer from './steer/index.js'
import stats from './stats/index.js'
import memory from './memory/index.js'
import effort from './effort/index.js'
import skill from './skill/index.js'
import plugin from './plugin/index.js'
import context from './context/index.js'
import tasks from './tasks/index.js'
import task from './task/index.js'
import cwd from './cwd/index.js'
import worktree from './worktree/index.js'
import pods from './pods/index.js'
import mobile from './mobile/index.js'
import logout from './logout/index.js'
import features from './features/index.js'
import browser from './browser/index.js'
import { resolveCustomCommand } from './custom.js'
import { resolveWorkflowCommand } from '../workflows/commands.js'
import goal from './goal/index.js'
import workflow from './workflow/index.js'
import workflows from './workflows/index.js'
import branch from './branch/index.js'
import batch from './batch/index.js'
import background from './background/index.js'
import addDir from './add-dir/index.js'

const commands: Command[] = [
  help,
  model,
  clear,
  compact,
  plan,
  review,
  config,
  agent,
  agents,
  vim,
  quit,
  checkpoint,
  sessions,
  undo,
  retry,
  cost,
  files,
  diff,
  ignore,
  resume,
  tools,
  doctor,
  verify,
  catalog,
  system,
  permissions,
  btw,
  revise,
  steer,
  stats,
  memory,
  effort,
  skill,
  plugin,
  context,
  tasks,
  task,
  cwd,
  worktree,
  mobile,
  pods,
  logout,
  goal,
  workflow,
  workflows,
  branch,
  batch,
  background,
  addDir,
  features,
  browser,
]

const commandsByName = new Map(commands.flatMap(command =>
  [command.name, ...command.aliases].map(name => [name, command] as const),
))

/** Matches input against built-in commands by name or alias. Returns null for non-slash input and an `unknown` result for unrecognised commands. */
export function parseCommand(input: string): CommandResult | null {
  const trimmed = input.trim()
  if (!trimmed.startsWith('/')) return null
  const [cmd, ...args] = trimmed.slice(1).split(/\s+/)

  const command = commandsByName.get(cmd)
  if (command) return command.parse(args, trimmed.slice(cmd.length + 1).trimStart())

  return { type: 'unknown', input: `Unknown command: /${cmd}. Use /help to see available commands.` }
}

/** Returns optional local argument suggestions for a built-in command; suggestions never execute the command. */
export async function getCommandArgumentSuggestions(
  name: string,
  priorArgs: readonly string[],
  context: CommandCompletionContext,
): Promise<string[]> {
  const command = commandsByName.get(name)
  if (!command?.complete) return []
  const suggestions = await command.complete(priorArgs, context)
  return [...new Set(suggestions.filter(value => typeof value === 'string' && value.length > 0))]
}

/** Resolves interactive slash commands with one stable precedence policy. */
export async function resolveCommand(input: string, cwd: string): Promise<CommandResult | null> {
  const parsed = parseCommand(input)
  if (parsed?.type !== 'unknown') return parsed

  const name = input.trim().slice(1).split(/\s+/, 1)[0]
  if (commandsByName.has(name)) return parsed

  // Built-ins win first, then saved workflows, then user/project commands.
  return await resolveWorkflowCommand(input, cwd)
    ?? await resolveCustomCommand(input, cwd)
    ?? parsed
}

/** Maps each built-in command and alias to its description for the command dropdown. */
export const COMMAND_DESCRIPTIONS = Object.fromEntries(
  Array.from(commandsByName, ([name, command]) => [`/${name}`, command.description]),
) as Record<string, string>
/** Every built-in command name and alias with a leading slash, used for autocomplete. */
export const COMMAND_SUGGESTIONS = Object.keys(COMMAND_DESCRIPTIONS)

/** Group aliases with the command they invoke, without hiding an explicitly typed alias. */
export function commandName(suggestion: string): string {
  return commandsByName.get(suggestion.slice(1))?.name ?? suggestion.slice(1)
}

export { HELP_TEXT } from './help/index.js'
export { REVIEW_PROMPT } from './review/index.js'
export type { CommandResult, Command, Model } from './types.js'
