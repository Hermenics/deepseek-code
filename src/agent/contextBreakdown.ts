export interface ContextCategory {
  name: string
  tokens: number      // estimated
  percent: number     // of contextUsage
  color: string       // for display
}

export interface ContextBreakdown {
  categories: ContextCategory[]
  total: number        // contextUsage from API (exact)
  limit: number        // contextLimit
  usagePercent: number // total/limit * 100
  suggestions: string[]
  stale: boolean       // true if post-compact, no new API response yet
  /** Project instruction sources actually injected into this session, with their scopes and versions. */
  instructions?: LoadedInstructionSource[]
}

/** One project rule file that was loaded into the session, and the aliases that resolved to the same body. */
export interface LoadedInstructionSource {
  filePath: string
  scope: string
  version: string
  aliases: string[]
}

export interface ContextSnapshotInput {
  systemPrompt: string
  toolsPayload: string            // the actual string sent to provider
  messages: Array<{ role: string; content?: string | null; tool_calls?: unknown[]; reasoning_content?: string | null }>
  contextUsage: number
  contextLimit: number
}

const MEMORY_START = '--- MEMORY ---'
const MEMORY_END = '--- END MEMORY ---'

/** Splits the `--- MEMORY ---` block out of the system prompt so memory can be counted as its own category. */
function extractMemoryFromPrompt(prompt: string): { memory: string; promptWithoutMemory: string } {
  const startIdx = prompt.indexOf(MEMORY_START)
  if (startIdx === -1) return { memory: '', promptWithoutMemory: prompt }
  const endIdx = prompt.indexOf(MEMORY_END, startIdx)
  const end = endIdx === -1 ? prompt.length : endIdx + MEMORY_END.length
  const memory = prompt.slice(startIdx, end)
  const promptWithoutMemory = prompt.slice(0, startIdx) + prompt.slice(end)
  return { memory, promptWithoutMemory }
}

/**
 * Splits the provider-reported context usage across categories (system prompt, memory, tools, messages, tool results)
 * in proportion to their character counts, plus usage suggestions. The total is exact; per-category numbers are estimates.
 * Returns a `stale` breakdown when no API response has reported usage yet.
 */
export function estimateContextBreakdown(input: ContextSnapshotInput): ContextBreakdown {
  const { systemPrompt, toolsPayload, messages, contextUsage, contextLimit } = input

  // If no API response yet, return stale
  if (contextUsage === 0) {
    return {
      categories: [],
      total: 0,
      limit: contextLimit,
      usagePercent: 0,
      suggestions: [],
      stale: true,
    }
  }

  // Extract memory section from system prompt
  const { memory, promptWithoutMemory } = extractMemoryFromPrompt(systemPrompt)

  // Measure character lengths for each category
  const systemPromptChars = promptWithoutMemory.length
  const memoryChars = memory.length
  const toolsChars = toolsPayload.length

  let userAssistantChars = 0
  let toolResultChars = 0

  let countedSeed = false
  for (const msg of messages) {
    if (!countedSeed && msg.role === 'system' && msg.content === systemPrompt) {
      countedSeed = true
      continue
    }
    const contentLen = typeof msg.content === 'string' ? msg.content.length : 0
    const toolCallsLen = msg.tool_calls ? JSON.stringify(msg.tool_calls).length : 0
    const reasoningLen = typeof msg.reasoning_content === 'string' ? msg.reasoning_content.length : 0
    const totalMsgLen = contentLen + toolCallsLen + reasoningLen

    if (msg.role === 'tool') {
      toolResultChars += totalMsgLen
    } else if (msg.role === 'user' && typeof msg.content === 'string' && msg.content.includes('<tool_result>')) {
      // Bedrock-style tool results embedded in user messages
      toolResultChars += totalMsgLen
    } else {
      userAssistantChars += totalMsgLen
    }
  }

  // Distribute contextUsage proportionally
  const totalChars = systemPromptChars + memoryChars + toolsChars + userAssistantChars + toolResultChars
  if (totalChars === 0) {
    return {
      categories: [{ name: 'Free', tokens: Math.max(0, contextLimit - contextUsage), percent: 0, color: 'dim' }],
      total: contextUsage,
      limit: contextLimit,
      usagePercent: (contextUsage / contextLimit) * 100,
      suggestions: [],
      stale: false,
    }
  }

  // Round cumulative boundaries so the partitions always sum to the reported total.
  let charsSeen = 0
  let allocated = 0
  function distribute(chars: number): number {
    charsSeen += chars
    const boundary = Math.round(charsSeen / totalChars * contextUsage)
    const tokens = boundary - allocated
    allocated = boundary
    return tokens
  }

  const systemTokens = distribute(systemPromptChars)
  const memoryTokens = distribute(memoryChars)
  const toolsTokens = distribute(toolsChars)
  const toolResultTokens = distribute(toolResultChars)
  const messagesTokens = contextUsage - allocated

  const categories: ContextCategory[] = []

  if (systemTokens > 0) categories.push({ name: 'System Prompt', tokens: systemTokens, percent: (systemTokens / contextUsage) * 100, color: 'cyan' })
  if (memoryTokens > 0) categories.push({ name: 'Memory', tokens: memoryTokens, percent: (memoryTokens / contextUsage) * 100, color: 'green' })
  if (toolsTokens > 0) categories.push({ name: 'Tools', tokens: toolsTokens, percent: (toolsTokens / contextUsage) * 100, color: 'blue' })
  if (messagesTokens > 0) categories.push({ name: 'Messages', tokens: messagesTokens, percent: (messagesTokens / contextUsage) * 100, color: 'yellow' })
  if (toolResultTokens > 0) categories.push({ name: 'Tool Results', tokens: toolResultTokens, percent: (toolResultTokens / contextUsage) * 100, color: 'magenta' })

  const freeTokens = Math.max(0, contextLimit - contextUsage)
  categories.push({ name: 'Free', tokens: freeTokens, percent: (freeTokens / contextLimit) * 100, color: 'dim' })

  // Suggestions based on proportion of USED context
  const suggestions: string[] = []
  const usageRatio = contextUsage / contextLimit

  if (usageRatio >= 0.85) {
    suggestions.push('⚠️  Context nearly full. Run /compact to free up space.')
  }
  if (toolResultTokens / contextUsage > 0.4) {
    suggestions.push('💡 Tool results consuming >40% of used context. Consider /compact.')
  }
  if (messagesTokens / contextUsage > 0.6) {
    suggestions.push('💡 Message history consuming >60%. Use /compact or /clear.')
  }

  return {
    categories,
    total: contextUsage,
    limit: contextLimit,
    usagePercent: usageRatio * 100,
    suggestions,
    stale: false,
  }
}

/** Renders a context breakdown as a plain-text table with per-category usage bars for the /context command. */
export function formatContextBreakdown(breakdown: ContextBreakdown): string {
  const instructionLines: string[] = []
  if (breakdown.instructions?.length) {
    instructionLines.push('')
    instructionLines.push('Project instructions loaded into this session:')
    for (const source of breakdown.instructions) {
      const aliases = source.aliases.length ? ` (also read as ${source.aliases.join(', ')})` : ''
      instructionLines.push(`  ${source.filePath}  scope ${source.scope}  version ${source.version.slice(0, 12)}${aliases}`)
    }
    instructionLines.push('  Listed from the files this session loaded; this is not a check that the model followed them.')
  }
  if (breakdown.stale) {
    return ['⏳ Waiting for first API response; breakdown unavailable.', ...instructionLines].join('\n')
  }

  const BAR_WIDTH = 20
  const lines: string[] = []

  const usedStr = breakdown.total.toLocaleString()
  const limitStr = breakdown.limit.toLocaleString()
  lines.push(`Context: ${breakdown.usagePercent.toFixed(1)}% (${usedStr} / ${limitStr} tokens)`)
  lines.push('')
  lines.push('  (proportional estimates — total is exact from provider)')
  lines.push('Estimated share of total capacity')

  for (const cat of breakdown.categories) {
    const share = breakdown.limit > 0 ? cat.tokens / breakdown.limit : 0
    const filled = Math.min(Math.round(share * BAR_WIDTH), BAR_WIDTH)
    const bar = '█'.repeat(filled) + '░'.repeat(BAR_WIDTH - filled)
    const pct = (share * 100).toFixed(0) + '%'
    const tokStr = cat.tokens.toLocaleString().padStart(10)
    const name = cat.name.padEnd(14)
    lines.push(`  ${name} ${bar}  ${pct.padStart(4)}  ${tokStr}`)
  }

  if (breakdown.suggestions.length > 0) {
    lines.push('')
    for (const s of breakdown.suggestions) {
      lines.push(`  ${s}`)
    }
  }

  lines.push(...instructionLines)

  return lines.join('\n')
}
