import type { Command } from '../types.js'

/** `/permissions`: choose the mode or inspect the current tool policy. */
const command: Command = {
  name: 'permissions',
  aliases: [],
  description: 'Change mode or inspect risk and approval rules',
  parse() {
    return { type: 'permissions' }
  },
}

export default command
