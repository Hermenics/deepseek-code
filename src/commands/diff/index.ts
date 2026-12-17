import type { Command } from '../types.js'

const command: Command = {
  name: 'diff',
  aliases: [],
  description: 'Review staged and unstaged Git changes',
  parse(args) {
    return args.length ? { type: 'unknown', input: 'Usage: /diff' } : { type: 'diff' }
  },
}

export default command
