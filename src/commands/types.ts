export type Model = string
export type EffortLevel = 'low' | 'high' | 'max'

export type CommandResult =
  | { type: 'quit' }
  | { type: 'model'; model: Model }
  | { type: 'models' }
  | { type: 'config' }
  | { type: 'clear' }
  | { type: 'compact' }
  | { type: 'help' }
  | { type: 'agent'; name: string }
  | { type: 'agents' }
  | { type: 'undo' }
  | { type: 'undo'; action: 'all' }
  | { type: 'undo'; action: 'list' }
  | { type: 'retry' }
  | { type: 'cost' }
  | { type: 'files' }
  | { type: 'diff' }
  | { type: 'ignore' }
  | { type: 'resume' }
  | { type: 'tools' }
  | { type: 'doctor' }
  | { type: 'verify' }
  | { type: 'catalog'; kind?: 'MCP' | 'Plugin' | 'Skill' }
  | { type: 'system' }
  | { type: 'checkpoint'; action: 'save'; label?: string }
  | { type: 'checkpoint'; action: 'list' }
  | { type: 'checkpoint'; action: 'restore'; id: string }
  | { type: 'sessions' }
  | { type: 'sessions'; action: 'export'; id: string; format: 'json' | 'md' }
  | { type: 'plan'; task: string }
  | { type: 'review'; target: string }
  | { type: 'branch'; title?: string }
  | { type: 'batch'; prompts: string[] }
  | { type: 'background'; prompt: string }
  | { type: 'add-dir'; action: 'list' | 'add' | 'remove'; path?: string }
  | { type: 'permissions' }
  | { type: 'btw'; question: string }
  | { type: 'steer'; instruction: string }
  | { type: 'revise'; objective: string }
  | { type: 'vim' }
  | { type: 'stats' }
  | { type: 'memory'; action: 'show' }
  | { type: 'memory'; action: 'clear'; target?: 'agent' | 'user' }
  | { type: 'effort'; action: 'status' }
  | { type: 'effort'; action: 'set'; level: EffortLevel }
  | { type: 'skill'; action: 'install'; repo: string }
  | { type: 'skill'; action: 'list' }
  | { type: 'skill'; action: 'remove'; name: string }
  | { type: 'skill'; action: 'update'; name: string }
  | { type: 'skill'; action: 'help' }
  | { type: 'skill'; action: 'error'; message: string }
  | { type: 'plugin'; action: 'install'; repo: string }
  | { type: 'plugin'; action: 'list' }
  | { type: 'plugin'; action: 'remove'; name: string }
  | { type: 'plugin'; action: 'update'; name: string }
  | { type: 'plugin'; action: 'help' }
  | { type: 'plugin'; action: 'error'; message: string }
  | { type: 'context' }
  | { type: 'tasks' }
  | { type: 'workflows' }
  | { type: 'workflow'; action: 'run'; name: string; args?: string }
  | { type: 'workflow'; action: 'pause' | 'resume' | 'stop' | 'restart'; id: string }
  | { type: 'workflow'; action: 'save'; id: string; name: string }
  | { type: 'custom'; name: string; prompt: string }
  | { type: 'task'; id: string; action: 'status' | 'cancel' | 'resume' | 'result' | 'integrate' | 'cleanup' }
  | { type: 'task'; id: string; action: 'message'; message: string }
  | { type: 'task'; id: string; action: 'reconcile'; resolution: 'no-effect' | 'effect-observed' | 'compensated'; evidence: string }
  | { type: 'worktree'; action: 'create' }
  | { type: 'worktree'; action: 'enter'; name: string }
  | { type: 'worktree'; action: 'exit'; keep: boolean }
  | { type: 'worktree'; action: 'list' }
  | { type: 'worktree'; action: 'status' }
  | { type: 'features'; action: 'list' }
  | { type: 'features'; action: 'toggle'; flag: string }
  | { type: 'features'; action: 'set'; flag: string; value: boolean }
  | { type: 'features'; action: 'error'; message: string }
  | { type: 'browser'; action: 'status' | 'show' | 'hide' | 'close' }
  | { type: 'browser'; action: 'error'; message: string }
  | { type: 'logout' }
  | { type: 'cwd'; path?: string }
  | { type: 'mobile' }
  | { type: 'pods' }
  | { type: 'goal'; action: 'show' }
  | { type: 'goal'; action: 'set'; objective: string; maxContinuations?: number }
  | { type: 'goal'; action: 'edit' }
  | { type: 'goal'; action: 'pause' | 'resume' | 'clear' }
  | { type: 'unknown'; input: string }

export interface CommandCompletionContext {
  /** Workspace used to scope any local ID lookup. */
  cwd: string
}

export interface Command {
  name: string
  aliases: string[]
  description: string
  parse(args: string[], raw?: string): CommandResult
  /** Optional, local-only argument suggestions. Implementations never execute a command or use the network. */
  complete?: (priorArgs: readonly string[], context: CommandCompletionContext) => readonly string[] | Promise<readonly string[]>
}
