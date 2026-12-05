import type { Command } from '../types.js'

export default {
  name: 'pods',
  aliases: [],
  description: 'Open the Pods workspace in your browser',
  parse: () => ({ type: 'pods' }),
} satisfies Command
