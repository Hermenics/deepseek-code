import type { Command } from '../types.js'

/** `/add-dir [remove] <path>`: lists, approves or revokes extra directories the agent may access this session. */
const command: Command = {
  name: 'add-dir',
  aliases: [],
  description: 'Approve an additional directory for this session',
  parse(args, raw = args.join(' ')) {
    if (args.length === 0) return { type: 'add-dir', action: 'list' }
    const action = args[0] === 'remove' ? 'remove' : 'add'
    const path = action === 'remove' ? raw.slice(6).trim() : raw
    return path
      ? { type: 'add-dir', action, path }
      : { type: 'unknown', input: 'Usage: /add-dir [remove] <path>' }
  },
}

export default command
