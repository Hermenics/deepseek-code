import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtemp, rm } from 'fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js'
import { Agent } from '../src/agent/agent.js'
import { isMcpTransportClosedError } from '../src/agent/mcp.js'
import type { Tool } from '../src/tools/types.js'

const callbacks = () => ({
  onToken() {}, onThinking() {}, onToolCall() {}, onToolResult() {}, onDone() {}, onDenyAbort() {}, onAutoCompact() {},
})

const openRoots: string[] = []

async function withAgent(run: (internal: any) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'deepseek-mcp-transport-'))
  openRoots.push(root)
  const agent = new Agent({ provider: 'local', localModel: 'test-model' }, { projectRoot: root, logFile: null, snapshotFile: null })
  try {
    await agent.readyPromise
    const internal = agent as any
    internal.settings = { permissions: { allow: [], deny: [] }, risk: { enabled: false } }
    await run(internal)
  } finally {
    await agent.shutdown()
  }
}

afterEach(async () => {
  for (const root of openRoots.splice(0)) await rm(root, { recursive: true, force: true })
})

function installProbe(internal: any, execute: () => Promise<string>): { generation: any; tool: Tool } {
  const tool: Tool = {
    name: 'probe_server__probe',
    description: 'probe',
    parameters: { type: 'object', properties: {} },
    mcpServerName: 'probe-server',
    execute,
  }
  internal.tools.push(tool)
  internal.toolMap.set(tool.name, tool)
  internal.mcpToolNames.add(tool.name)
  const generation = {
    activeCalls: 0,
    retired: false,
    schemaValidatedServers: new Set(['probe-server']),
    schemaValidations: new Map(),
    cleanup: async () => {},
    closed: Promise.resolve(),
    resolveClosed: () => {},
  }
  internal.mcpToolGenerations.set(tool, generation)
  return { generation, tool }
}

describe('MCP transport closure detection', () => {
  it('recognizes only the SDK and transport failures that mean the client is gone', () => {
    expect(isMcpTransportClosedError(new McpError(ErrorCode.ConnectionClosed, 'Connection closed'))).toBe(true)
    expect(isMcpTransportClosedError(new Error('Not connected'))).toBe(true)
    expect(isMcpTransportClosedError(new Error('write EPIPE'))).toBe(true)
    expect(isMcpTransportClosedError(Object.assign(new Error('boom'), { code: 'ECONNRESET' }))).toBe(true)
    expect(isMcpTransportClosedError(new Error('this socket has been ended by the other party'))).toBe(true)

    // Application-level failures mention similar words but do not prove the transport is dead.
    expect(isMcpTransportClosedError(new Error('database not connected'))).toBe(false)
    expect(isMcpTransportClosedError(new Error('query failed: relation does not exist'))).toBe(false)
    expect(isMcpTransportClosedError(new McpError(ErrorCode.InternalError, 'connection closed by upstream service'))).toBe(false)
    expect(isMcpTransportClosedError(new Error('timed out after 30s'))).toBe(false)
  })
})

describe('MCP transport recovery', () => {
  it('drops schema validation for the closed server so the next call reconnects', async () => {
    await withAgent(async (internal) => {
      const { generation } = installProbe(internal, async () => { throw new Error('Not connected') })

      const result = await internal.executeTool('probe_server__probe', {}, false, [], callbacks(), undefined, undefined, undefined, 'probe-call')

      expect(JSON.parse(result)).toMatchObject({ schemaVersion: 1, status: 'error', error: { kind: 'tool' } })
      expect(generation.schemaValidatedServers.has('probe-server')).toBe(false)
      expect(generation.activeCalls).toBe(0)
      expect(internal.mcpDiscoveryFreshUntil).toBe(0)
    })
  })

  it('keeps the validated client when the tool itself failed', async () => {
    await withAgent(async (internal) => {
      const { generation } = installProbe(internal, async () => { throw new Error('query failed: relation does not exist') })

      const result = await internal.executeTool('probe_server__probe', {}, false, [], callbacks(), undefined, undefined, undefined, 'probe-call')

      expect(JSON.parse(result)).toMatchObject({ schemaVersion: 1, status: 'error', error: { kind: 'tool' } })
      expect(generation.schemaValidatedServers.has('probe-server')).toBe(true)
    })
  })

  it('does not replay the call that lost its transport', async () => {
    await withAgent(async (internal) => {
      let calls = 0
      installProbe(internal, async () => { calls++; throw new Error('Connection closed') })

      await internal.executeTool('probe_server__probe', {}, false, [], callbacks(), undefined, undefined, undefined, 'probe-call')

      expect(calls).toBe(1)
    })
  })

  it('revalidates and reconnects the next call even when the catalog is below the discovery threshold', async () => {
    await withAgent(async (internal) => {
      let executions = 0
      const { generation, tool } = installProbe(internal, async () => { executions++; throw new Error('Not connected') })
      // The premise: this catalog is small enough that MCP tools are offered eagerly.
      expect(internal.requiresMcpToolDiscovery()).toBe(false)

      let validations = 0
      const reconnected: Tool = { ...tool, execute: async () => 'reconnected' }
      internal.validateMcpClientGeneration = async () => {
        validations++
        internal.toolMap.set(reconnected.name, reconnected)
        internal.mcpToolGenerations.set(reconnected, generation)
        generation.schemaValidatedServers.add('probe-server')
        return { tool: reconnected }
      }

      const first = await internal.executeTool('probe_server__probe', {}, false, [], callbacks(), undefined, undefined, undefined, 'probe-call-1')
      expect(JSON.parse(first)).toMatchObject({ schemaVersion: 1, status: 'error' })
      expect(executions).toBe(1)
      expect(generation.schemaValidatedServers.has('probe-server')).toBe(false)
      expect(validations).toBe(0)

      const second = await internal.executeTool('probe_server__probe', {}, false, [], callbacks(), undefined, undefined, undefined, 'probe-call-2')
      // The dead client was revalidated before use and the ambiguous call was not replayed.
      expect(validations).toBe(1)
      expect(executions).toBe(1)
      expect(second).toBe('reconnected')
    })
  })
})
