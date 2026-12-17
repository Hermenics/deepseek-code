import { expect, it } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

it.each([
  { name: 'preserves trailing newlines', ending: '\n\n', closeReader: false },
  { name: 'appends a missing newline', ending: '', closeReader: false },
  { name: 'fails when the reader closes', ending: '\n', closeReader: true },
])('--pipe text $name', async ({ ending, closeReader }) => {
  const chunks = Array.from({ length: 64 }, (_, i) => String.fromCharCode(65 + i % 26).repeat(16 * 1024))
  const last = chunks.length - 1
  chunks[last] = chunks[last]!.slice(ending.length) + ending
  const body = chunks.map((content, i) => {
    const choices = [{ index: 0, delta: { content }, finish_reason: i === chunks.length - 1 ? 'stop' : null }]
    return `data: ${JSON.stringify({ choices })}\n\n`
  }).join('') + 'data: [DONE]\n\n'
  const requested = Promise.withResolvers<void>()
  const server = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    fetch(request) {
      if (new URL(request.url).pathname !== '/v1/chat/completions') return new Response(null, { status: 404 })
      requested.resolve()
      return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
    },
  })
  const home = await mkdtemp(join(tmpdir(), 'deepseek-pipe-text-'))
  try {
    const configDir = join(home, '.deepseek')
    await mkdir(configDir)
    await writeFile(join(configDir, 'settings.json'), JSON.stringify({
      provider: { name: 'local', endpoint: `http://127.0.0.1:${server.port}/v1` },
      promptRefiner: { enabled: false },
    }))
    const child = Bun.spawn([process.execPath, resolve('src/entrypoints/cli.tsx'), '--pipe', 'Stream the response.'], {
      cwd: home,
      env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, '.config') },
      stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', lazy: true,
    })
    const stderr = new Response(child.stderr).text()
    let timedOut = false
    const timeout = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, 15_000)
    try {
      expect(await Promise.race([requested.promise.then(() => true), child.exited.then(() => false)]), 'provider request').toBe(true)
      // Leave stdout unread while the provider's 1 MiB response fills the pipe.
      await Bun.sleep(500)
      if (closeReader) {
        await child.stdout.cancel()
        expect(await child.exited, await stderr).toBe(1)
        expect(await stderr).toMatch(/^Error: /m)
      } else {
        const actual = Buffer.from(await new Response(child.stdout).arrayBuffer())
        expect(await child.exited, await stderr).toBe(0)
        const expected = Buffer.from(chunks.join('') + (ending ? '' : '\n'))
        expect(actual.length).toBe(expected.length)
        expect(actual.equals(expected)).toBe(true)
      }
      expect(timedOut).toBe(false)
    } finally {
      clearTimeout(timeout)
      child.kill()
      await child.exited
    }
  } finally {
    await server.stop(true)
    await rm(home, { recursive: true, force: true })
  }
}, 20_000)

it.each(['text', 'tool', 'empty'])('--pipe --jsonl rejects a truncated %s stream before executing tools', async kind => {
  let requests = 0
  const server = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    fetch(request) {
      if (!request.url.endsWith('/chat/completions')) return new Response(null, { status: 404 })
      requests++
      const delta = kind === 'tool'
        ? { tool_calls: [{ index: 0, id: 'unconfirmed', type: 'function', function: { name: 'read_file', arguments: '{"path":"file.txt"}' } }] }
        : { content: 'Partial text' }
      const choice = requests === 1 ? { index: 0, delta, finish_reason: null } : { index: 0, delta: { content: 'Retry' }, finish_reason: 'stop' }
      const body = requests === 1 && kind === 'empty' ? '' : `data: ${JSON.stringify({ choices: [choice] })}\n\n`
      return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
    },
  })
  const home = await mkdtemp(join(tmpdir(), 'deepseek-pipe-truncated-'))
  try {
    await mkdir(join(home, '.deepseek'))
    await writeFile(join(home, '.deepseek', 'settings.json'), JSON.stringify({ promptRefiner: { enabled: false } }))
    const child = Bun.spawn([process.execPath, resolve('src/entrypoints/cli.tsx'), '--pipe', '--jsonl', 'Check file.txt'], {
      cwd: home,
      env: {
        PATH: process.env.PATH, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, '.config'),
        DEEPSEEK_BASE_URL: `http://127.0.0.1:${server.port}/v1`, DEEPSEEK_API_KEY: 'temporary',
      },
      stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', timeout: 15_000,
    })
    const [exit, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()])
    const events = stdout.trim().split('\n').map(line => JSON.parse(line))
    expect(exit, stderr).toBe(1)
    expect(requests).toBe(1)
    expect(events.map(x => x.type)).toEqual(kind === 'text' ? ['start', 'token', 'error'] : ['start', 'error'])
    expect(events.at(-1)).toMatchObject({ ok: false, partialOutput: kind === 'text' })
    expect(events.at(-1).error).toMatch(/stream.*incomplete/i)
    expect(await Bun.file(join(home, '.deepseek/provider-profiles.json')).exists()).toBe(false)
  } finally {
    await server.stop(true)
    await rm(home, { recursive: true, force: true })
  }
}, 20_000)
