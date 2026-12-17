import type { Command } from '../types.js'

const command: Command = {
  name: 'resume',
  aliases: [],
  description: 'Find and reopen a saved chat',
  parse(args) {
    return args.length ? { type: 'unknown', input: 'Use /resume to choose a saved chat, or deepseek --resume <id> from the terminal.' } : { type: 'resume' }
  },
}

export default command
