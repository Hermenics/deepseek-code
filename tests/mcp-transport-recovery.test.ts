import { afterEach, describe, expect, it, spyOn } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js'
import { Agent } from '../src/agent/agent.js'
import { approveMcpConfig, isMcpTransportClosedError, loadMcpTools } from '../src/agent/mcp.js'
import type { Tool } from '../src/tools/types.js'
import { sandboxAvailable } from '../src/utils/platform.js'

const callbacks = () => ({
  onToken() {}, onThinking() {}, onToolCall() {}, onToolResult() {}, onDone() {}, onDenyAbort() {}, onAutoCompact() {},
})

const openRoots: string[] = []

async function withAgent(run: (internal: any, root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'deepseek-mcp-transport-'))
  openRoots.push(root)
  const agent = new Agent({ provider: 'local', localModel: 'test-model' }, { projectRoot: root, logFile: null, snapshotFile: null })
  try {
    await agent.readyPromise
    const internal = agent as any
    internal.settings = { permissions: { allow: [], deny: [] }, risk: { enabled: false } }
    await run(internal, root)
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

  it.skipIf(!sandboxAvailable())('revalidates through the real MCP loader after small-catalog transport closure without replay', async () => {
    let connections = 0
    let executions = 0
    const connect = spyOn(Client.prototype, 'connect').mockImplementation(async () => { connections++ })
    const listTools = spyOn(Client.prototype, 'listTools').mockResolvedValue({
      tools: [{ name: 'probe', description: 'probe', inputSchema: { type: 'object' } }],
    } as any)
    const callTool = spyOn(Client.prototype, 'callTool').mockImplementation(async () => {
      executions++
      if (executions === 1) throw new Error('Connection closed')
      return { content: [{ type: 'text', text: `call-${executions}` }] } as any
    })
    try {
      await withAgent(async (internal, root) => {
      const trustFile = join(root, 'trust.json')
      const mcpDirectory = join(root, '.deepseek')
      await mkdir(mcpDirectory, { recursive: true })
      await writeFile(join(mcpDirectory, 'mcp.json'), JSON.stringify({
        servers: { fixture: { transport: 'stdio', command: process.execPath, args: ['-e', ''] } },
      }))

      const options = { enabled: true, trustFile, initialTimeoutMs: 5_000 }
      const pending = await loadMcpTools(root, options)
      expect(pending.approval).toBeDefined()
      await approveMcpConfig(root, pending.approval!, trustFile)
      const originalMcpLoadOptions = internal.mcpLoadOptions.bind(internal)
      internal.mcpLoadOptions = (enabled: boolean, eager = false, extra = {}) => originalMcpLoadOptions(enabled, eager, { ...extra, trustFile, initialTimeoutMs: 5_000 })
      internal.settings = { permissions: { allow: [], deny: [] }, risk: { enabled: false }, mcp: { enabled: true } }
      await internal.reloadMcpTools(root, true)

      const firstTool = internal.toolMap.get('fixture__probe') as Tool
      const firstGeneration = internal.mcpToolGenerations.get(firstTool)
      expect(firstTool).toBeDefined()
      expect(firstGeneration).toBeDefined()
      expect(firstGeneration.schemaValidatedServers.has('fixture')).toBe(true)
      expect(internal.requiresMcpToolDiscovery()).toBe(false)

      const first = await internal.executeTool(firstTool.name, {}, false, [], callbacks(), undefined, undefined, undefined, 'probe-call-1')
      expect(JSON.parse(first)).toMatchObject({ schemaVersion: 1, status: 'error' })
      expect(executions).toBe(1)
      expect(connections).toBe(1)
      expect(firstGeneration.schemaValidatedServers.has('fixture')).toBe(false)

      const second = await internal.executeTool(firstTool.name, {}, false, [], callbacks(), undefined, undefined, undefined, 'probe-call-2')
      const secondTool = internal.toolMap.get(firstTool.name) as Tool
      expect(second).toBe('call-2')
      expect(executions).toBe(2)
      expect(connections).toBe(2)
      expect(internal.mcpToolGenerations.get(secondTool)).not.toBe(firstGeneration)
      })
    } finally {
      callTool.mockRestore()
      listTools.mockRestore()
      connect.mockRestore()
    }
  })
})
