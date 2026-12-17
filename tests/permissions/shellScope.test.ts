import { describe, expect, it, spyOn } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Agent, type AgentCallbacks, type ToolPermissionHandler, type ToolPermissionRequest } from '../../src/agent/agent.js'
import { shellPermissionPrefix } from '../../src/permissions/shellScope.js'

describe('shell command families', () => {
  it.each([
    ['bun test tests/a.test.ts --coverage --coverage-dir ./coverage/auth', 'bun test'],
    ['git\t diff --cached -- src/index.ts', 'git diff'],
    ['git log --oneline -n 5', 'git log'],
    ['git status --porcelain', 'git status'],
    ['npm run lint:auth -- src/auth', 'npm run lint:auth'],
    ['docker compose ps --status running -q', 'docker compose ps'],
    ['cargo check -p crate --all-targets', 'cargo check'],
    ['go test ./... -run TestAuth', 'go test'],
    ['pytest -q tests/test_auth.py', 'pytest'],
  ])('infers a literal scope for %s', (command, prefix) => {
    expect(shellPermissionPrefix(command)).toBe(prefix)
  })

  it.each([
    'bun testing',
    'bun test --preload runner.ts',
    'bun test --coverage-dir ./other',
    'bun test ../tests',
    'bun test /tmp/tests',
    'git diff --output=out.txt',
    'git diff --ext-diff',
    'git diff --stat && printf inspected',
    'git diff | cat',
    'git diff > out.txt',
    'git diff\nprintf inspected',
    'git diff\n',
    'git diff "$(printf file)"',
    'git diff `printf file`',
    'git diff \'notes.txt\'',
    'git diff src/*.ts',
    'git diff src/\\ name.txt',
    'git -C moved diff',
    'git -c color.ui=never diff',
    './git diff',
    'GIT_OPTIONAL_LOCKS=0 git diff',
    'docker compose ps-extra',
    'docker compose --project-name alternate ps',
    'cargo check --config alternate',
    'go test -exec runner',
    'npm run lint-other -- --fix',
    'custom inspect input.txt',
  ])('requires exact approval for %s', command => {
    expect(shellPermissionPrefix(command)).toBeUndefined()
  })
})

const callbacks: AgentCallbacks = { onToken() {}, onToolCall() {}, onToolResult() {}, onDone() {} }

async function withAgent(run: (fixture: {
  agent: Agent
  cwd: string
  otherCwd: string
  requests: ToolPermissionRequest[]
  executed: string[]
  invoke: (command: string, options?: Record<string, unknown>) => Promise<string>
  decide: (handler: ToolPermissionHandler) => void
}) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'deepseek-shell-scope-'))
  const cwd = join(root, 'workspace')
  const otherCwd = join(root, 'other')
  await Promise.all([Bun.write(join(cwd, 'source.txt'), 'original'), Bun.write(join(otherCwd, 'source.txt'), 'original')])
  const agent = new Agent({ provider: 'local', localModel: 'fixture' }, { projectRoot: cwd, logFile: null, snapshotFile: null })
  try {
    await agent.readyPromise
    agent.interactionMode = 'build'
    const internal = agent as any
    internal.settings = { permissions: { allow: [], deny: [] }, risk: { enabled: false } }
    const requests: ToolPermissionRequest[] = []
    const executed: string[] = []
    internal.executeTool = async (_name: string, args: { command: string }) => {
      executed.push(args.command)
      return 'executed'
    }
    const decide = (handler: ToolPermissionHandler) => agent.setToolPermissionHandler(async (request, signal) => {
      requests.push(request)
      return handler(request, signal)
    })
    decide(async request => request.shellScope ? 'scope' : 'reject')
    const invoke = async (command: string, options: Record<string, unknown> = {}) => {
      const args = { command, ...options }
      const call = { id: randomUUID(), type: 'function', function: { name: 'shell', arguments: JSON.stringify(args) } }
      return (await internal.checkAndExecuteTool(call, args, callbacks)).result
    }
    await run({ agent, cwd, otherCwd, requests, executed, invoke, decide })
  } finally {
    await agent.shutdown()
    await rm(root, { recursive: true, force: true })
  }
}

describe('agent shell approval', () => {
  it('reuses safe arguments only for the approved family and working directory', async () => {
    await withAgent(async ({ agent, cwd, otherCwd, requests, executed, invoke, decide }) => {
      expect(await invoke('bun test tests/auth.test.ts')).toBe('executed')
      expect(await invoke('bun test tests/other.test.ts --coverage-dir ./coverage/auth')).toBe('executed')
      expect(requests).toHaveLength(1)
      expect(requests[0]).toMatchObject({ reason: 'permission', shellScope: 'bun test', shellScopeKind: 'prefix', shellCwd: cwd })

      decide(async () => 'reject')
      expect(await invoke('git diff-other')).toContain('USER_DENIED')
      expect(await invoke('git diff --stat')).toContain('USER_DENIED')
      expect(await invoke('bun test tests/auth.test.ts', { background: true })).toContain('USER_DENIED')
      expect(requests.slice(1).map(request => request.shellScopeKind)).toEqual(['exact', 'prefix', 'exact'])

      const internal = agent as any
      const askSettings = internal.settings
      await agent.setWorkingDirectory(otherCwd)
      internal.settings = askSettings
      agent.interactionMode = 'build'
      expect(agent.getPermissionsInfo().sessionApproved).toHaveLength(1)
      expect(await invoke('bun test tests/auth.test.ts')).toContain('USER_DENIED')
      expect(requests.at(-1)).toMatchObject({ shellCwd: otherCwd, shellScope: 'bun test' })
      expect(executed).toHaveLength(2)
    })
  })

  it('matches compound fallbacks by the whole invocation', async () => {
    await withAgent(async ({ executed, requests, invoke }) => {
      const command = 'git diff --stat && printf inspected'
      expect(await invoke(command)).toBe('executed')
      expect(await invoke(command)).toBe('executed')
      expect(requests).toHaveLength(1)
      expect(requests[0]).toMatchObject({ shellScope: command, shellScopeKind: 'exact' })

      expect(await invoke(command, { timeout: 10 })).toBe('executed')
      expect(await invoke('git diff --stat && printf different')).toBe('executed')
      expect(await invoke('git diff --stat')).toBe('executed')
      expect(requests.map(request => request.shellScopeKind)).toEqual(['exact', 'exact', 'exact', 'prefix'])
      expect(executed).toHaveLength(5)
    })
  })

  it('asks again after input changes, clearing approvals, or restoring the transcript', async () => {
    await withAgent(async ({ agent, cwd, requests, invoke }) => {
      await invoke('git diff --stat')
      await invoke('git diff --name-only')
      expect(requests).toHaveLength(1)

      await writeFile(join(cwd, 'source.txt'), 'changed')
      await invoke('git diff --stat')
      expect(requests).toHaveLength(2)

      agent.clearSessionApprovals()
      await invoke('git diff --stat')
      expect(requests).toHaveLength(3)

      await agent.loadSessionMessages(agent.getRawMessages())
      await agent.readyPromise
      await invoke('git diff --stat')
      expect(requests).toHaveLength(4)
    })
  })

  it('keeps configured denies, hooks, and mandatory package-script approval in force', async () => {
    await withAgent(async ({ agent, requests, executed, invoke, decide }) => {
      const internal = agent as any
      await invoke('bun test')
      const hook = spyOn(internal, 'permissionHookDecision').mockResolvedValue({ decision: 'block', reason: 'blocked by test hook' })
      expect(await invoke('bun test tests/auth.test.ts')).toContain('PERMISSION_HOOK_BLOCKED')
      hook.mockRestore()

      internal.settings.permissions.deny = ['Shell(bun test *blocked*)']
      expect(await invoke('bun test blocked.test.ts')).toContain('POLICY_DENIED')
      expect(requests).toHaveLength(1)

      decide(async () => 'scope')
      expect(await invoke('npm run lint -- src/auth')).toContain('USER_DENIED')
      expect(requests.at(-1)?.reason).toBe('risk')
      expect(requests.at(-1)?.shellScope).toBeUndefined()
      expect(executed).toEqual(['bun test'])
    })
  })

  it('stops a queued shell call when its approval is cleared before execution', async () => {
    await withAgent(async ({ agent, executed, invoke }) => {
      await invoke('git status')
      const journal = spyOn(agent.orchestrator, 'executeJournaled').mockImplementation(async (_name, _args, execute) => {
        agent.clearSessionApprovals()
        return execute()
      })
      try {
        expect(await invoke('git status --short')).toContain('AUTHORIZATION_CHANGED')
        expect(await invoke('git status')).toContain('AUTHORIZATION_CHANGED')
        expect(agent.getPermissionsInfo().sessionApproved).toEqual([])
        expect(executed).toEqual(['git status'])
      } finally {
        journal.mockRestore()
      }
    })
  })

  it('offers scoped approval at the agent configuration gate for shell rules that otherwise allow the command', async () => {
    await withAgent(async ({ agent, requests, invoke }) => {
      const internal = agent as any
      internal.settings.permissions.allow = ['Shell(git diff*)']
      internal.allowedTools = '*'
      expect(await invoke('git diff --stat')).toBe('executed')
      expect(await invoke('git diff --cached')).toBe('executed')
      expect(requests).toHaveLength(1)
      expect(requests[0]).toMatchObject({ reason: 'agent_config', shellScope: 'git diff', shellScopeKind: 'prefix' })
    })
  })
})
