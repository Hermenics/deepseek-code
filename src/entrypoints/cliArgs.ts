type StartupCommand = 'chat' | 'resume' | 'doctor' | 'update' | 'logout' | 'version' | 'help' | 'pipe'

interface Startup {
  command: StartupCommand
  agentName: string | null
  initialMessage: string | null
  resumeId: string | null
}

/** Interpret options before -- only. A typo must not turn into a prompt or a destructive command. */
export function parseCliArgs(args: string[]): Startup {
  const result: Startup = { command: 'chat', agentName: null, initialMessage: null, resumeId: null }
  const separator = args.indexOf('--')
  const options = separator < 0 ? args : args.slice(0, separator)
  const literal = separator < 0 ? [] : args.slice(separator + 1)
  const [first, name, ...rest] = options
  if (first === 'help' || options.includes('--help') || options.includes('-h')) return { ...result, command: 'help' }
  if (options.includes('--pipe')) return { ...result, command: 'pipe' }
  if (first === 'version' || first === 'v' || first === '--version' || first === '-v') return { ...result, command: 'version' }
  if (first === 'logout' || first === 'doctor' || first === 'update') {
    if (args.length !== 1) throw new Error(`Usage: deepseek ${first}`)
    return { ...result, command: first }
  }
  if (first === '--resume') {
    if (args.length > 2 || name?.startsWith('-') || (name !== undefined && !name.trim())) {
      throw new Error('Usage: deepseek --resume [SESSION_ID]')
    }
    return { ...result, command: 'resume', resumeId: name ?? null }
  }
  if (first === 'agent' && (!name?.trim() || name.startsWith('-'))) throw new Error('Usage: deepseek agent NAME [MESSAGE]')
  const prompt = first === 'agent' ? rest : options
  for (const word of prompt) {
    if (['--json', '--jsonl', '--output-schema'].includes(word)) throw new Error(`${word} requires --pipe`)
    if (/^--?[^\s]+$/.test(word)) throw new Error(`Unknown option ${word}. Use -- before a literal prompt.`)
  }
  return {
    ...result,
    agentName: first === 'agent' ? name! : null,
    initialMessage: [...prompt, ...literal].join(' ') || null,
  }
}
