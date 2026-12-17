import type { Command } from '../types.js'

/** `/goal`: shows, sets, edits, pauses, resumes or clears the persistent session goal; `--turns <n>` caps automatic continuations. */
const goalCommand: Command = {
  name: 'goal',
  aliases: [],
  description: 'Set, view, or manage a persistent goal. Usage: /goal [<objective> [--turns <n>]]',
  complete(args) {
    return args.length === 0 ? ['edit', 'pause', 'resume', 'clear'] : []
  },
  parse(args, raw = args.join(' ')) {
    if (!args.length) return { type: 'goal', action: 'show' }
    const sub = args[0]!.toLowerCase()
    if (args.length === 1 && (sub === 'edit' || sub === 'pause' || sub === 'resume' || sub === 'clear')) {
      return { type: 'goal', action: sub }
    }

    const usage = { type: 'unknown' as const, input: 'Usage: /goal <objective> [--turns <positive integer>]' }
    const flags = [...raw.matchAll(/(?:^|\s)--turns(?=\s|$)(?:\s+(\S+))?/g)]
    if (flags.length > 1) return usage
    const flag = flags[0]
    const maxContinuations = flag ? Number(flag[1]) : undefined
    if (flag && (!/^\d+$/.test(flag[1] ?? '') || !Number.isSafeInteger(maxContinuations) || !maxContinuations)) return usage
    const objective = (flag ? raw.replace(flag[0], '') : raw).trim()
    return objective ? { type: 'goal', action: 'set', objective, maxContinuations } : usage
  },
}

export default goalCommand
