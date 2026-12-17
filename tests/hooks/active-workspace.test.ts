import { expect, it } from 'bun:test'
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildInput, runHookCommand, runPostToolHooks, runPreToolHooks } from '../../src/hooks/executor.js'
import { isWindows } from '../../src/utils/platform.js'

it.skipIf(isWindows)('runs hooks and sends tool events from the active project after switching chats', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'dsc-hook-project-'))
  try {
    const tool = 'read_file'
    const hook = (event: string) => [{
      matcher: tool, hooks: [{ type: 'command' as const, command: `cat > "${cwd}/${event}.json"` }],
    }]
    const session = 'workspace'
    const output = await runHookCommand({ type: 'command', command: 'cat >/dev/null && pwd -P' }, buildInput({
      event: 'SessionStart', session_id: session, cwd,
    }))
    expect(output).toBe(await realpath(cwd))
    await runPreToolHooks({ PreToolUse: hook('pre') }, tool, {}, session, undefined, cwd)
    await runPostToolHooks({ PostToolUse: hook('post') }, tool, {}, 'ok', session, undefined, cwd)
    const read = async (name: string) => readFile(join(cwd, name + '.json'), 'utf8').catch(() => '')
    for (let n = 0; n < 100 && !(await read('post')); n++) await Bun.sleep(15)
    for (const name of ['pre', 'post']) expect(JSON.parse(await read(name)).cwd).toBe(cwd)
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
})

it.skipIf(isWindows)('honors the decision and exit code when a hook does not read stdin', async () => {
  const input = buildInput({ event: 'UserPromptSubmit', session_id: 'fast-hook', prompt: 'x'.repeat(256 * 1024) })
  const output = await runHookCommand({ type: 'command', command: 'printf \'{"decision":"block","reason":"Checks pending"}\'' }, input)
  expect(JSON.parse(output)).toEqual({ decision: 'block', reason: 'Checks pending' })
  const failed = await runHookCommand({ type: 'command', command: 'exit 3' }, input)
  expect(JSON.parse(failed)).toMatchObject({ decision: 'block', reason: expect.stringContaining('code 3') })
})
