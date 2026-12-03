import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Agent } from '../src/agent/agent.js'
import { printOutput } from './platform-commands.js'

const callbacks = () => ({
  onToken() {}, onThinking() {}, onToolCall() {}, onToolResult() {}, onDone() {}, onDenyAbort() {}, onAutoCompact() {},
})

const previousFeatures = process.env.DEEPSEEK_FEATURES

async function withAgent(run: (agent: Agent, internal: any, root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'deepseek-code-mode-'))
  const agent = new Agent({ provider: 'local', localModel: 'test-model' }, { projectRoot: root, logFile: null, snapshotFile: null })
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
