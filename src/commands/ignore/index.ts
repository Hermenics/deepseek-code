import type { Command } from '../types.js'

const command: Command = {
  name: 'ignore',
  aliases: [],
  description: 'Set up .deepseekignore in this folder',
  parse(args) {
    return args.length ? { type: 'unknown', input: 'Usage: /ignore' } : { type: 'ignore' }
  },
}

export default command
