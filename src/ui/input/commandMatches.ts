import Fuse from 'fuse.js'
import { commandName, COMMAND_DESCRIPTIONS, COMMAND_SUGGESTIONS } from '../../commands.js'
import { getWorkflowCommandDescriptions, getWorkflowCommandSuggestions } from '../../workflows/commands.js'
import { getCustomCommandDescriptions, getCustomCommandSuggestions } from '../../commands/custom.js'

let fuseInstance: Fuse<string> | null = null
let fuseKey = ''

/** All slash commands available for completion (built-in, workflow and custom), de-duplicated. */
export function getCommandSuggestions(): string[] {
  return [...new Set([...COMMAND_SUGGESTIONS, ...getWorkflowCommandSuggestions(), ...getCustomCommandSuggestions()])]
}

/** Returns a cached Fuse index over the command list, rebuilt only when the set of commands changes (e.g. custom commands were added). */
function getFuse(): Fuse<string> {
  const suggestions = getCommandSuggestions()
  const key = suggestions.join('\0')
  if (!fuseInstance || key !== fuseKey) {
    fuseKey = key
    fuseInstance = new Fuse(suggestions, {
      threshold: 0.4,
      distance: 100,
      includeScore: true,
      minMatchCharLength: 2,
    })
  }

  return fuseInstance
}

/** Slash-command completions for the input: every command for a bare '/', prefix matches when any exist, otherwise up to 8 fuzzy matches. Empty once the input contains whitespace, i.e. arguments have started. */
export function getMatches(value: string): string[] {
  if (!value.startsWith('/') || /\s/.test(value)) return []
  const suggestions = getCommandSuggestions()
  const distinct = (matches: string[]) => {
    const seen = new Set<string>()
    const ordered = matches.includes(value) ? [value, ...matches] : matches
    return ordered.filter(item => {
      const name = commandName(item)
      if (seen.has(name)) return false
      seen.add(name)
      return true
    })
  }
  const prefixMatches = suggestions.filter(s => s.startsWith(value))
  if (prefixMatches.length > 0) return distinct(prefixMatches)

  const query = value.slice(1)
  const descriptions = { ...getCustomCommandDescriptions(), ...getWorkflowCommandDescriptions(), ...COMMAND_DESCRIPTIONS }
  const semantic = query.length < 3 ? [] : suggestions.filter(cmd => descriptions[cmd]?.toLowerCase().includes(query.toLowerCase()))
  return distinct([...semantic, ...getFuse().search(query).map(r => r.item)]).slice(0, 8)
}
