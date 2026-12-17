import { safeGraphemeEnd } from '../../utils/textBoundaries.js'
import { redactSecrets } from '../../orchestration/events.js'

/** Maps internal tool names → display names */
export const TOOL_DISPLAY: Record<string, string> = {
  read_file:        'Read',
  write_file:       'Write',
  patch_file:       'Edit',
  edit_file:        'Edit',
  read_folder:      'List',
  shell:            'Bash',
  grep:             'Grep',
  glob:             'Glob',
  web_fetch:        'WebFetch',
  web_search:       'WebSearch',
  browser:          'Browser',
  dev_server:       'Dev server',
  code_mode:        'Code',
  subagent:         'Agent',
  git:              'Git',
  introspect:       'Introspect',
  update_knowledge: 'UpdateKnowledge',
  todo:             'TodoWrite',
  ask_user_questions: 'AskUser',
}

const TOOL_PREVIEW_MAX_CHARS = 60

function truncatePreview(value: string, max = TOOL_PREVIEW_MAX_CHARS): string {
  value = value.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ')
  if (value.length <= max) return value
  if (max <= 1) return '…'.slice(0, max)
  return value.slice(0, safeGraphemeEnd(value, max - 1)) + '…'
}

/** Summarizes a question list as its first question (truncated) plus a `· N questions` suffix, or just the count when no question text exists. */
function summarizeAskUserQuestions(questions: unknown[]): string {
  const firstQuestion = questions.find((item): item is Record<string, unknown> => (
    !!item && typeof item === 'object' && typeof (item as Record<string, unknown>).question === 'string'
  ))
  const question = typeof firstQuestion?.question === 'string' ? firstQuestion.question : ''
  if (!question) return `${questions.length} question${questions.length === 1 ? '' : 's'}`
  const suffix = questions.length > 1 ? ` · ${questions.length} questions` : ''
  const questionBudget = Math.max(0, TOOL_PREVIEW_MAX_CHARS - suffix.length)
  return truncatePreview(question, questionBudget) + suffix
}

/** Converts AskUserQuestions payloads into a short human-readable TUI summary. */
export function summarizeAskUserPayload(payload: string): string {
  try {
    const parsed: unknown = JSON.parse(payload)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return truncatePreview(payload)
    const record = parsed as Record<string, unknown>
    if (Array.isArray(record.questions)) return summarizeAskUserQuestions(record.questions)
    if (record.cancelled === true) return 'cancelled'
    if (record.answers && typeof record.answers === 'object' && !Array.isArray(record.answers)) {
      const count = Object.keys(record.answers).length
      return `${count} answer${count === 1 ? '' : 's'}`
    }
  } catch {
    // Keep non-JSON errors readable below.
  }
  return truncatePreview(payload)
}

/** Keeps structured tool results compact without exposing raw JSON in the TUI. */
export function summarizeStructuredPayload(payload: string): string {
  try {
    const parsed = JSON.parse(payload) as unknown
    if (Array.isArray(parsed)) return `${parsed.length} item${parsed.length === 1 ? '' : 's'}`
    if (parsed && typeof parsed === 'object') {
      const record = parsed as Record<string, unknown>
      if (typeof record.error === 'string') return truncatePreview(`Error: ${record.error}`)
      const nestedError = record.error
      if (nestedError && typeof nestedError === 'object' && typeof (nestedError as Record<string, unknown>).message === 'string') {
        const { code, message } = nestedError as Record<string, unknown>
        if (code === 'VERIFICATION_COMMAND_MISMATCH') return 'Not run · Verification requires the full project test suite.'
        return truncatePreview(`Error: ${typeof code === 'string' ? code + ': ' : ''}${message}`)
      }
      // Relative inside the project, so a clipped preview keeps the file name.
      if (typeof record.path === 'string') return truncatePreview(record.path.replace(`${process.cwd()}/`, ''))
      const fieldCount = Object.keys(record).length
      return `${fieldCount} field${fieldCount === 1 ? '' : 's'}`
    }
  } catch {
    // Plain-text tool output remains readable below.
  }
  return truncatePreview(payload)
}

/** Whether a tool result reports a failure: a tool error envelope, a JSON `{ error }` object or text starting with `Error`. */
export function isToolError(result: string): boolean {
  if (/^\s*error\b/i.test(result)) return true
  try {
    const parsed: unknown = JSON.parse(result)
    if (!parsed || typeof parsed !== 'object') return false
    const record = parsed as Record<string, unknown>
    if (typeof record.error === 'string') return true
    // The host's versioned envelope nests the failure: `{ schemaVersion: 1, status: 'error' | 'partial', error: {...} }`.
    // A partial result still reports a failure: data survived, the call did not fully succeed.
    if (record.schemaVersion === 1 && (record.status === 'error' || record.status === 'partial')) {
      const nested = record.error
      if (nested && typeof nested === 'object' && typeof (nested as Record<string, unknown>).message === 'string') return true
    }
    return false
  } catch {
    return false
  }
}

/** Code Mode results carry the script outcome; failures must keep their cause instead of reading as a plain object. */
export function summarizeCodeModePayload(payload: string): string {
  try {
    const parsed = JSON.parse(payload) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>
      const error = record.error
      if (error && typeof error === 'object') {
        const detail = error as Record<string, unknown>
        const code = typeof detail.code === 'string' ? `${detail.code}: ` : ''
        return truncatePreview(`Error: ${code}${typeof detail.message === 'string' ? detail.message : 'Code Mode failed.'}`)
      }
      if (record.status === 'ok') {
        const calls = Array.isArray(record.calls) ? record.calls.length : 0
        return `ok · ${calls} call${calls === 1 ? '' : 's'}`
      }
    }
  } catch {
    // Fall through to the generic summary.
  }
  return summarizeStructuredPayload(payload)
}

/** Routes a tool payload to the AskUserQuestions, Code Mode or generic structured-payload summarizer. */
export function summarizeToolPayload(toolName: string, payload: string): string {
  if (toolName === 'ask_user_questions') return summarizeAskUserPayload(payload)
  if (toolName === 'code_mode') return summarizeCodeModePayload(payload)
  return summarizeStructuredPayload(payload)
}

/** Stores Code Mode transcript details in the shape the full-mode viewer expands, with secrets redacted. */
export function codeModeTranscriptDetail(script: string, output: string): string {
  return JSON.stringify({ arg: redactSecrets(script) as string, output: redactSecrets(output) as string })
}

/** Builds the active tool preview without leaking AskUserQuestions JSON. */
export function previewToolCallArgs(toolName: string, args: Record<string, unknown>): string {
  args = redactSecrets(args) as Record<string, unknown>
  if (toolName === 'ask_user_questions') return summarizeAskUserPayload(JSON.stringify(args))
  if (toolName === 'browser') return previewBrowserArgs(args)
  if (toolName === 'code_mode') {
    // The script's first meaningful line identifies the run; the full source stays in the transcript.
    const line = typeof args.script === 'string' ? args.script.split('\n').map(part => part.trim()).find(Boolean) : undefined
    return line ? truncatePreview(line) : 'script'
  }
  if (toolName === 'web_search') return truncatePreview(typeof args.query === 'string' ? args.query : '')
  const serialized = JSON.stringify(args)
  const fieldPreview = previewStreamingArgs(serialized)
  if (fieldPreview) return fieldPreview
  const stringValue = Object.values(args).find((value): value is string => typeof value === 'string' && value.trim().length > 0)
  if (stringValue) return truncatePreview(stringValue)
  const argumentCount = Object.keys(args).length
  return argumentCount > 0 ? `${argumentCount} argument${argumentCount === 1 ? '' : 's'}` : ''
}

/** `navigate localhost:3000/login`, `click e12`, `type e4`, `batch 5 steps`: the action and its target, never typed text. */
function previewBrowserArgs(args: Record<string, unknown>): string {
  const action = typeof args.action === 'string' ? args.action : ''
  if (action === 'batch') return `batch ${Array.isArray(args.steps) ? args.steps.length : 0} steps`
  const target = typeof args.url === 'string' ? args.url.replace(/^https?:\/\//, '')
    : [args.ref, args.key, args.query, args.op].find((value): value is string => typeof value === 'string')
  return truncatePreview(target ? `${action} ${target}` : action)
}

/** Compact one-line summary of a finished tool's result for the tool line. */
export function summarizeToolResult(toolName: string, result: string): string {
  return summarizeToolPayload(toolName, result)
}

/**
 * Pulls the key argument out of partially-streamed JSON tool args, so the tool
 * card can show `Write src/foo.ts` while the model is still emitting the call.
 * Intentionally a preview scanner, not a JSON parser — the closing brace may
 * never arrive. Ported from Kimi Code's STREAMING_ARGS_FIELD_RE.
 */
const STREAMING_ARGS_FIELD_RE =
  /"(path|file_path|command|pattern|query|url|action|task|description)"\s*:\s*"((?:\\.|[^"\\])*)"/g

/** Bounds the scan; a streamed `content` field can be megabytes long. */
const STREAMING_ARGS_PREVIEW_MAX_CHARS = 64 * 1024

/** Question payloads are summarized only after their complete arguments arrive. */
export function previewPendingToolArgs(toolName: string, argsText: string): string {
  return toolName === 'ask_user_questions' ? '' : previewStreamingArgs(argsText)
}

/** Returns the first key string argument (path, command, pattern, ...) found in possibly incomplete JSON args, unescaped and clipped to 60 chars; empty when none is found yet. */
export function previewStreamingArgs(argsText: string): string {
  const text = argsText.slice(0, STREAMING_ARGS_PREVIEW_MAX_CHARS)
  const match = STREAMING_ARGS_FIELD_RE.exec(text)
  STREAMING_ARGS_FIELD_RE.lastIndex = 0
  const value = match?.[2]
  if (!value) return ''
  let unescaped: string
  try { unescaped = JSON.parse(`"${value}"`).replace(/[\x00-\x1f\x7f-\x9f]/g, ' ') }
  catch { return '' }
  unescaped = redactSecrets(unescaped) as string
  return unescaped.length > 60 ? unescaped.slice(0, safeGraphemeEnd(unescaped, 60)) + '…' : unescaped
}
