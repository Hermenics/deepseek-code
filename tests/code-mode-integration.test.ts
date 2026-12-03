import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Agent, type AgentOptions } from '../src/agent/agent.js'
import { toolReplayArgsDigest } from '../src/agent/sessionEvidence.js'
import { approvalKey } from '../src/permissions/matcher.js'
import { formatToolError } from '../src/tools/result.js'
import { printOutput } from './platform-commands.js'

const callbacks = () => ({
  onToken() {}, onThinking() {}, onToolCall() {}, onToolResult() {}, onDone() {}, onDenyAbort() {}, onAutoCompact() {},
})

const previousFeatures = process.env.DEEPSEEK_FEATURES

async function withAgent(run: (agent: Agent, internal: any, root: string) => Promise<void>, options: Pick<AgentOptions, 'checkpointHistory'> = {}) {
  const root = await mkdtemp(join(tmpdir(), 'deepseek-code-mode-'))
  const agent = new Agent({ provider: 'local', localModel: 'test-model' }, { projectRoot: root, logFile: null, snapshotFile: null, ...options })
  try {
    await agent.readyPromise
    const internal = agent as any
    internal.settings = { permissions: { allow: [], deny: [] }, risk: { enabled: false } }
    await run(agent, internal, root)
  } finally {
    await agent.shutdown()
    await rm(root, { recursive: true, force: true })
  }
}

describe('Code Mode integration', () => {
  beforeEach(() => { process.env.DEEPSEEK_FEATURES = 'codeMode' })
  afterEach(() => {
    if (previousFeatures === undefined) delete process.env.DEEPSEEK_FEATURES
    else process.env.DEEPSEEK_FEATURES = previousFeatures
  })

  it('requires fresh approval for each interrupted inner shell retry, even in a revised script', async () => {
    await withAgent(async (agent, internal) => {
      const first = { command: printOutput('first fixture command') }
      const second = { command: printOutput('second fixture command') }
      const unrelated = { command: printOutput('unrelated fixture command') }
      const outerCall = (id: string, script: string) => ({
        id, type: 'function' as const, function: { name: 'code_mode', arguments: JSON.stringify({ script }) },
      })
      const invoke = (id: string, args: object) => {
        const script = `return await tool('shell', ${JSON.stringify(args)})`
        return internal.checkAndExecuteTool(outerCall(id, script), { script }, callbacks())
      }
      const interrupted = outerCall('interrupted-code-mode',
        `await tool('shell', ${JSON.stringify(first)}); await tool('shell', ${JSON.stringify(second)})`)
      internal.messages.push({ role: 'assistant', content: null, tool_calls: [interrupted] })
      for (const [index, args] of [first, second].entries()) {
        internal.persistPrimaryTaskEffectAttempt(`${interrupted.id}:${index + 1}`, 'shell', false, false, interrupted.id, args)
      }
      await agent.loadSessionMessages(agent.getRawMessages(), true)
      await agent.readyPromise
      internal.settings = { permissions: { allow: ['shell'], deny: [] }, risk: { enabled: false } }
      internal.sessionApprovedTools.add(approvalKey('shell', first))
      internal.toolMap.set('shell', { ...internal.toolMap.get('shell'), execute: async () => {
        executions++
        return 'fixture command result'
      } })
      let executions = 0
      const requests: string[] = []
      agent.setToolPermissionHandler(async request => {
        requests.push(request.reason)
        return requests.length === 1 ? 'session' : 'once'
      })

      expect(JSON.parse((await invoke('unrelated', unrelated)).result).status).toBe('ok')
      const refused = JSON.parse((await invoke('revised-refused', first)).result)
      expect(refused.error.code).toBe('FATAL_TOOL_ERROR')
      expect(refused.error.message).toContain('one-call approval')
      expect(executions).toBe(1)
      const allowed = await invoke('revised-approved', first)
      expect(JSON.parse(allowed.result).status).toBe('ok')
      expect(requests).toEqual(['interrupted_replay', 'interrupted_replay'])
      expect(executions).toBe(2)
      const pending = (args: Record<string, unknown>) => internal.sessionEvidence.hasPendingToolReplay('shell', toolReplayArgsDigest(args))
      expect(pending(first)).toBe(true)
      internal.messages.push({ role: 'assistant', content: null, tool_calls: [allowed.tc] },
        { role: 'tool', tool_call_id: allowed.tc.id, content: allowed.result })
      await internal.persistApprovedInterruptedReplays([allowed.tc.id])
      expect(pending(first)).toBe(false)
      expect(pending(second)).toBe(true)

      for (let index = 0; index < 128; index++) internal.beginPrimaryTaskEffectAttempt(`ledger-fixture-${index}`, 'shell')
      const unavailable = JSON.parse((await invoke('ledger-at-capacity', unrelated)).result)
      expect(unavailable.partial.calls[0]).toMatchObject({ ok: false, error: expect.stringContaining('Cannot record recovery evidence') })
      expect(executions).toBe(2)
    }, { checkpointHistory: async () => {} })
  })

  it('rejects a committed write with an unconfirmed receipt and preserves ordinary partial reads', async () => {
    await withAgent(async (_agent, internal, root) => {
      internal.settings.permissions.allow = ['read_file', 'write_file']
      internal.settings.git = { checkpoint: true }
      const file = join(root, 'created.txt')
      const partialRead = formatToolError('tool', 'READ_FILE_PARTIAL', 'Incomplete read', true, { content: 'prefix' })
      internal.toolMap.set('read_file', { ...internal.toolMap.get('read_file'), execute: async () => partialRead })
      const script = [
        `const read = await tool('read_file', { path: 'notes.txt' })`,
        `try { await tool('write_file', ${JSON.stringify({ path: file, content: 'committed' })}) }`,
        "catch (error) { return { read, code: error.code, message: error.message, partial: error.partial, retryable: error.retryable } }",
        "return 'write appeared successful'",
      ].join('\n')
      const call = { id: 'unconfirmed-code-mode-write', type: 'function' as const, function: { name: 'code_mode', arguments: JSON.stringify({ script }) } }
      const outcomes: string[] = []
      const result = await internal.checkAndExecuteTool(call, { script }, {
        ...callbacks(),
        onToolResult(name: string, result: string) { if (name === 'write_file') outcomes.push(result) },
      })
      const payload = JSON.parse(result.result)
      expect(payload).toMatchObject({ status: 'ok', value: {
        read: JSON.parse(partialRead),
        code: 'FILE_EFFECT_RECEIPT_PERSIST_FAILED',
        message: expect.stringContaining('could not be durably recorded'),
        partial: { path: file, checkpointId: expect.any(String), receipt: 'unknown' },
        retryable: false,
      } })
      expect(payload.calls.map(({ tool, ok }: { tool: string; ok: boolean }) => [tool, ok])).toEqual([['read_file', true], ['write_file', false]])
      expect(JSON.parse(outcomes[0]!)).toMatchObject({
        status: 'partial', error: { retryable: false },
        partial: { path: file, checkpointId: expect.any(String), receipt: 'unknown' },
      })
      expect(await readFile(file, 'utf8')).toBe('committed')
    }, { checkpointHistory: async messages => {
      if (JSON.stringify(messages).includes('file-effect-outcome:unconfirmed-code-mode-write:2')) throw new Error('fixture receipt storage failure')
    } })
  })

  it('runs a script whose tool() calls execute real tools and are reported per call', async () => {
    await withAgent(async (agent, internal, root) => {
      await writeFile(join(root, 'note.txt'), 'hello from the workspace')
      const script = [
        "const first = String(await tool('read_file', { path: 'note.txt' }))",
        "const second = String(await tool('read_file', { path: 'note.txt' }))",
        "return { first: first.includes('hello'), both: first.length === second.length }",
      ].join('\n')
      const call = { id: 'code-mode-reads', type: 'function' as const, function: { name: 'code_mode', arguments: JSON.stringify({ script }) } }

      const { result } = await internal.checkAndExecuteTool(call, { script }, callbacks())
      const payload = JSON.parse(result)

      expect(payload).toMatchObject({ schemaVersion: 1, status: 'ok', value: { first: true, both: true } })
      expect(payload.calls.map((entry: { tool: string; ok: boolean }) => [entry.tool, entry.ok])).toEqual([
        ['read_file', true],
        ['read_file', true],
      ])
      expect(payload.usage.calls).toBe(2)
    })
  })

  it('rejects a failed tool call so the script can catch it, and records the failure', async () => {
    await withAgent(async (_agent, internal) => {
      const script = [
        "const outcome = await tool('read_file', { path: 'missing.txt' }).then(() => ({ rejected: false }), (error) => ({ rejected: true, code: String(error.code ?? error.message) }))",
        'return outcome',
      ].join('\n')
      const call = { id: 'code-mode-failure', type: 'function' as const, function: { name: 'code_mode', arguments: JSON.stringify({ script }) } }

      const { result } = await internal.checkAndExecuteTool(call, { script }, callbacks())
      const payload = JSON.parse(result)

      expect(payload.status).toBe('ok')
      expect(payload.value.rejected).toBe(true)
      expect(payload.value.code).toBe('TOOL_ERROR')
      expect(payload.calls[0]).toMatchObject({ tool: 'read_file', ok: false })
      expect(payload.calls[0].error).toBeString()
    })
  })

  it('stops the run on a permission-rule denial so the script cannot catch it and call another tool', async () => {
    await withAgent(async (_agent, internal, root) => {
      await writeFile(join(root, 'note.txt'), 'must not be read')
      internal.settings = { permissions: { allow: [], deny: ['read_file'] }, risk: { enabled: false } }
      const script = [
        "try { await tool('read_file', { path: 'note.txt' }) } catch (error) {}",
        "await tool('read_folder', { path: '.' })",
        "return 'unexpected'",
      ].join('\n')
      const call = { id: 'code-mode-policy-deny', type: 'function' as const, function: { name: 'code_mode', arguments: JSON.stringify({ script }) } }

      const { result } = await internal.checkAndExecuteTool(call, { script }, callbacks())
      const payload = JSON.parse(result)

      expect(payload).toMatchObject({ schemaVersion: 1, status: 'partial', error: { code: 'FATAL_TOOL_ERROR' } })
      expect(payload.partial.calls.map((entry: { tool: string }) => entry.tool)).toEqual(['read_file'])
      expect(payload.partial.calls[0]).toMatchObject({ ok: false })
      expect(payload.error.message).toContain('blocked by permission rule')
    })
  })

  it('stops the run on an agent allowlist denial', async () => {
    await withAgent(async (_agent, internal, root) => {
      await writeFile(join(root, 'note.txt'), 'must not be read')
      internal.allowedTools = ['code_mode', 'read_folder']
      const script = [
        "try { await tool('read_file', { path: 'note.txt' }) } catch (error) {}",
        "await tool('read_folder', { path: '.' })",
        "return 'unexpected'",
      ].join('\n')
      const call = { id: 'code-mode-agent-config-deny', type: 'function' as const, function: { name: 'code_mode', arguments: JSON.stringify({ script }) } }

      const { result } = await internal.checkAndExecuteTool(call, { script }, callbacks())
      const payload = JSON.parse(result)

      expect(payload).toMatchObject({ schemaVersion: 1, status: 'partial', error: { code: 'FATAL_TOOL_ERROR' } })
      expect(payload.partial.calls.map((entry: { tool: string }) => entry.tool)).toEqual(['read_file'])
      expect(payload.error.message).toContain('not allowed by the current agent configuration')
    })
  })

  it('reports Code Mode as unavailable while the feature flag is off', async () => {
    process.env.DEEPSEEK_FEATURES = '-codeMode'
    await withAgent(async (_agent, internal) => {
      const call = { id: 'code-mode-off', type: 'function' as const, function: { name: 'code_mode', arguments: '{"script":"return 1"}' } }
      const { result } = await internal.checkAndExecuteTool(call, { script: 'return 1' }, callbacks())

      expect(JSON.parse(result)).toMatchObject({ status: 'error', error: { code: 'CODE_MODE_DISABLED' } })
    })
  })

  it('stops the run on a PreToolUse hook block so the script cannot catch it and call another tool', async () => {
    await withAgent(async (_agent, internal, root) => {
      await writeFile(join(root, 'note.txt'), 'hello from the workspace')
      internal.settings = {
        permissions: { allow: [], deny: [] },
        hooks: { PreToolUse: [{ matcher: 'read_file', hooks: [{ type: 'command', command: printOutput('{"decision":"block","reason":"fixture policy"}') }] }] },
        risk: { enabled: false },
      }
      const script = [
        "let caught = 'none'",
        "try { await tool('read_file', { path: 'note.txt' }) } catch (error) { caught = String(error.code ?? error.message) }",
        "await tool('read_folder', { path: '.' })",
        "return { caught, secondCallRan: true }",
      ].join('\n')
      const call = { id: 'code-mode-hook-block', type: 'function' as const, function: { name: 'code_mode', arguments: JSON.stringify({ script }) } }

      const { result } = await internal.checkAndExecuteTool(call, { script }, callbacks())
      const payload = JSON.parse(result)

      // The hook block is a host decision: the run fails and the second tool is never issued.
      expect(payload).toMatchObject({ schemaVersion: 1, status: 'partial', error: { code: 'FATAL_TOOL_ERROR' } })
      expect(payload.value).toBeUndefined()
      expect(payload.partial.calls.map((entry: { tool: string }) => entry.tool)).toEqual(['read_file'])
      expect(payload.partial.calls[0]).toMatchObject({ ok: false })
      expect(payload.error.message).toContain('fixture policy')
    })
  })

  it('reports a terminal outer result before an inner permission denial stops the turn', async () => {
    await withAgent(async (agent, internal) => {
      internal.settings = { permissions: { allow: [], deny: [] }, risk: { enabled: false } }
      internal.allowedTools = '*'
      agent.interactionMode = 'build'
      internal.toolPermissionHandler = async (request: { toolName: string }) => request.toolName === 'code_mode' ? 'once' : 'deny'
      const script = [
        "try { await tool('read_file', { path: '/etc/hostname' }) } catch (error) {}",
        "await tool('read_folder', { path: '.' })",
        "return 'unexpected'",
      ].join('\n')
      const call = { id: 'code-mode-user-deny', type: 'function' as const, function: { name: 'code_mode', arguments: JSON.stringify({ script }) } }
      const outerResults: any[][] = []
      const cb = { ...callbacks(), onToolResult: (...values: any[]) => outerResults.push(values) }

      await expect(internal.checkAndExecuteTool(call, { script }, cb)).rejects.toThrow()

      const terminalResult = outerResults.find(([name, _result, _args, id]) => name === 'code_mode' && id === call.id)?.[1]
      expect(JSON.parse(terminalResult)).toMatchObject({ schemaVersion: 1, error: { kind: 'permission', code: 'CODE_MODE_STOPPED' } })
      expect(outerResults.some(([name]) => name === 'read_folder')).toBe(false)
    })
  })

  it('stops the run on a PermissionRequest hook denial so the script cannot catch it and call another tool', async () => {
    await withAgent(async (_agent, internal) => {
      internal.settings = {
        permissions: { allow: [], deny: [] },
        hooks: { PermissionRequest: [
          { matcher: 'code_mode', hooks: [{ type: 'command', command: printOutput('{"hookSpecificOutput":{"decision":{"behavior":"allow"}}}') }] },
          { matcher: 'introspect', hooks: [{ type: 'command', command: printOutput('{"hookSpecificOutput":{"decision":{"behavior":"deny","message":"fixture policy hook"}}}') }] },
        ] },
        risk: { enabled: false },
      }
      internal.allowedTools = '*'
      const script = [
        "try { await tool('introspect', {}) } catch (error) {}",
        "await tool('read_folder', { path: '.' })",
        "return 'unexpected'",
      ].join('\n')
      const call = { id: 'code-mode-permission-hook-block', type: 'function' as const, function: { name: 'code_mode', arguments: JSON.stringify({ script }) } }

      const { result } = await internal.checkAndExecuteTool(call, { script }, callbacks())
      const payload = JSON.parse(result)

      expect(payload).toMatchObject({ schemaVersion: 1, status: 'partial', error: { code: 'FATAL_TOOL_ERROR' } })
      expect(payload.partial.calls.map((entry: { tool: string }) => entry.tool)).toEqual(['introspect'])
      expect(payload.error.message).toContain('fixture policy hook')
    })
  })

  it('never authorizes the script as a batch and refuses a nested code_mode call', async () => {
    await withAgent(async (_agent, internal) => {
      const { resolvePermission } = await import('../src/permissions/index.js')
      // A script is a container: policy allowlists must not turn it into an approval for its calls.
      expect(resolvePermission(undefined, 'code_mode', {})).toBe('allow')
      expect(resolvePermission({ allow: ['introspect'], deny: [] }, 'code_mode', {})).toBe('allow')
      expect(resolvePermission({ allow: [], deny: ['code_mode'] }, 'code_mode', {})).toBe('deny')

      const script = "const nested = await tool('code_mode', { script: 'return 1' }).then(() => 'ran', (error) => String(error.message))\nreturn nested.slice(0, 200)"
      const call = { id: 'code-mode-nested', type: 'function' as const, function: { name: 'code_mode', arguments: JSON.stringify({ script }) } }
      const { result } = await internal.checkAndExecuteTool(call, { script }, callbacks())
      const payload = JSON.parse(result)

      expect(payload.status).toBe('ok')
      expect(payload.value).toContain('cannot call code_mode')
      expect(payload.calls[0]).toMatchObject({ tool: 'code_mode', ok: false })
    })
  })
})
