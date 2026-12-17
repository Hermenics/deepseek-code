import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { scrubbedEnv } from '../src/utils/platform.js'

const archive = process.argv[2]
assert.ok(archive, 'Provide the npm package tarball')
const root = await mkdtemp(join(tmpdir(), 'deepseek-packaged-codemode-'))
const home = join(root, 'home')
const config = join(home, '.deepseek')
const project = join(root, 'project')
const dist = join(root, 'package', 'dist')
let offeredCodeMode = false
let toolResult: string | undefined
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(request) {
    if (new URL(request.url).pathname !== '/v1/chat/completions') return new Response(null, { status: 404 })
    const body = await request.json() as {
      messages: Array<{ role: string; content: string }>
      tools?: Array<{ function: { name: string } }>
    }
    toolResult = body.messages.find(message => message.role === 'tool')?.content
    offeredCodeMode ||= body.tools?.some(tool => tool.function.name === 'code_mode') ?? false
    const delta = toolResult === undefined ? {
      role: 'assistant',
      tool_calls: [{
        index: 0, id: 'wasm-smoke', type: 'function',
        function: { name: 'code_mode', arguments: JSON.stringify({ script: 'return (await Promise.resolve(6)) * 7' }) },
      }],
    } : { role: 'assistant', content: 'Packaged Code Mode completed.' }
    const chunk = {
      id: 'packaged-codemode', object: 'chat.completion.chunk', created: 1, model: 'packaged-test',
      choices: [{ index: 0, delta, finish_reason: toolResult === undefined ? 'tool_calls' : 'stop' }],
    }
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
  },
})

try {
  const unpack = Bun.spawnSync(['tar', '-xzf', '-'], { cwd: root, stdin: Bun.file(resolve(archive)), stderr: 'pipe' })
  assert.equal(unpack.exitCode, 0, unpack.stderr.toString())
  const checkout = JSON.stringify(resolve(import.meta.dir, '..')).slice(1, -1)
  const cli = await Bun.file(join(dist, 'cli.mjs')).text()
  assert.ok(!cli.includes(checkout), 'The published CLI embeds the build machine checkout path')
  assert.ok(await Bun.file(join(dist, 'emscripten-module.wasm')).exists(), 'QuickJS WASM is missing from the tarball')
  await mkdir(config, { recursive: true })
  await mkdir(project)
  await writeFile(join(config, 'provider-profiles.json'), JSON.stringify({
    version: 1,
    profiles: [{
      id: 'packaged-test', name: 'Packaged test', provider: 'local',
      localBaseUrl: `http://127.0.0.1:${server.port}/v1`, localModel: 'packaged-test',
    }],
  }))
  await writeFile(join(config, 'settings.json'), JSON.stringify({
    provider: { activeProfileId: 'packaged-test' }, promptRefiner: { enabled: false }, risk: { enabled: false },
  }))

  const bunConfig = join(dist, 'runtime.bunfig.toml')
  const child = Bun.spawn([
    process.execPath, `--env-file=${bunConfig}`, `--config=${bunConfig}`, join(dist, 'runtime.mjs'),
    '--pipe', '--json', 'Run the Code Mode smoke test.',
  ], {
    cwd: project, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', timeout: 20_000,
    env: { ...scrubbedEnv(), HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, '.config'), DEEPSEEK_FEATURES: 'codeMode' },
  })
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited, new Response(child.stdout).text(), new Response(child.stderr).text(),
  ])
  assert.equal(exitCode, 0, stderr)
  assert.ok(offeredCodeMode, 'Packaged CLI did not offer Code Mode')
  assert.ok(toolResult, stdout + stderr)
  const result = JSON.parse(toolResult)
  assert.equal(result.status, 'ok', toolResult)
  assert.equal(result.value, 42, toolResult)
  assert.match(stdout, /Packaged Code Mode completed\./)
  console.log('Packaged Code Mode smoke test passed')
} finally {
  server.stop(true)
  await rm(root, { recursive: true, force: true })
}
