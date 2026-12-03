import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { executeCodeModeScript } from '../../src/codemode/runtime.js'
import { CodeModeConfig, CodeModeStopError } from '../../src/codemode/types.js'

setDefaultTimeout(15_000)

const enabled = (limits?: CodeModeConfig['limits']): CodeModeConfig => ({ enabled: true, limits })

describe('code mode runtime', () => {
  test('stays off unless enabled is literally true', async () => {
    let calls = 0
    const onCall = async () => { calls++; return 1 }

    const missing = executeCodeModeScript({ script: 'return 1', onCall })
    await expect(missing.result).rejects.toMatchObject({ code: 'CODE_MODE_DISABLED' })

    const explicitOff = executeCodeModeScript({ script: 'return 1', config: { enabled: false }, onCall })
    await expect(explicitOff.result).rejects.toMatchObject({ code: 'CODE_MODE_DISABLED' })

    const truthyString = executeCodeModeScript({ script: 'return 1', config: { enabled: 'true' as unknown as boolean }, onCall })
    await expect(truthyString.result).rejects.toMatchObject({ code: 'CODE_MODE_DISABLED' })

    expect(calls).toBe(0)
  })

  test('chains tool results, exposes script and calls, and freezes args', async () => {
    const seen: string[] = []
    const script = `
      const listing = await tool('list_pages', {});
      const name = listing.items[1].name;
      const detail = await tool('get_page', {name});
      log('fetched ' + detail.title);
      args.label = 'mutated';
      return {names: listing.items.map(item => item.name), title: detail.title, label: args.label, process: typeof process};
    `
    const execution = executeCodeModeScript({
      config: enabled(),
      script,
      args: { label: 'original' },
      onCall: async request => {
        seen.push(`${request.tool}:${JSON.stringify(request.args)}:${request.callIndex}`)
        if (request.tool === 'list_pages') return JSON.stringify({ items: [{ name: 'a' }, { name: 'b' }] })
        return JSON.stringify({ title: 'Page B' })
      },
    })
    const result = await execution.result

    expect(result.value).toEqual({ names: ['a', 'b'], title: 'Page B', label: 'original', process: 'undefined' })
    expect(seen).toEqual(['list_pages:{}:1', 'get_page:{"name":"b"}:2'])
    expect(result.script).toBe(script)
    expect(result.calls.map(call => [call.callIndex, call.tool, call.ok])).toEqual([[1, 'list_pages', true], [2, 'get_page', true]])
    expect(result.events.filter(event => event.type === 'log')).toEqual([{ type: 'log', message: 'fetched Page B' }])
    expect(result.events.slice(0, 2).map(event => event.type)).toEqual(['tool_call', 'tool_result'])
    expect(result.usage.calls).toBe(2)
    expect(result.usage.resultBytes).toBeGreaterThan(0)
  })

  test('passes the exact JSON value whose representation passed the byte limit', async () => {
    let serializations = 0
    const execution = executeCodeModeScript({
      config: enabled(),
      script: `return await tool('changing-json', {})`,
      onCall: async () => ({
        toJSON() {
          serializations += 1
          return { generation: serializations }
        },
      }),
    })

    await expect(execution.result).resolves.toMatchObject({ value: { generation: 1 } })
    expect(serializations).toBe(1)
  })

  test('runs JavaScript without filesystem, network, process, Node or dynamic code', async () => {
    const execution = executeCodeModeScript({
      config: enabled(),
      script: `
        const probes = {
          process: typeof process,
          require: typeof require,
          fetch: typeof fetch,
          node: typeof Bun,
          worker: typeof postMessage,
          bridge: typeof globalThis.__codeModeCall,
          functionConstructor: false,
          dynamicImport: false,
        };
        try { new Function('return typeof process')(); } catch { probes.functionConstructor = true }
        try { await import('node:fs'); } catch { probes.dynamicImport = true }
        return probes;
      `,
      onCall: async () => { throw new Error('no tools expected') },
    })
    const result = await execution.result

    expect(result.value).toEqual({
      process: 'undefined',
      require: 'undefined',
      fetch: 'undefined',
      node: 'undefined',
      worker: 'undefined',
      bridge: 'undefined',
      functionConstructor: true,
      dynamicImport: true,
    })
  })

  test('keeps guest object and typed-array allocations within the configured WASM heap', async () => {
    const objectHeap = executeCodeModeScript({
      config: enabled({ maxMemoryBytes: 1_048_576 }),
      script: `const values = []; for (let i = 0; i < 100_000; i++) values.push({i, text: 'x'.repeat(128)}); return values.length`,
      onCall: async () => null,
    })
    await expect(objectHeap.result).rejects.toMatchObject({
      code: 'SANDBOX_ERROR',
      message: expect.stringContaining('out of memory'),
    })

    const typedArrayHeap = executeCodeModeScript({
      config: enabled({ maxMemoryBytes: 1_048_576 }),
      script: `return new Uint8Array(8 * 1024 * 1024).length`,
      onCall: async () => null,
    })
    await expect(typedArrayHeap.result).rejects.toMatchObject({
      code: 'SANDBOX_ERROR',
      message: expect.stringContaining('out of memory'),
    })
  })

  test('bounds calls, keeps running after a denied call, and never retries a denial', async () => {
    const seen: string[] = []
    const execution = executeCodeModeScript({
      config: enabled({ maxCalls: 2 }),
      script: `
        const outcomes = [];
        try { await tool('shell', {command: 'rm -rf /'}) } catch (error) { outcomes.push(error.code) }
        outcomes.push((await tool('read_file', {path: 'a.txt'})).text);
        try { await tool('read_file', {path: 'b.txt'}) } catch (error) { outcomes.push(error.code) }
        return outcomes;
      `,
      onCall: async request => {
        seen.push(request.tool)
        if (request.tool === 'shell') throw Object.assign(new Error('user denied this tool call'), { code: 'PERMISSION_DENIED' })
        return JSON.stringify({ text: 'ok' })
      },
    })
    const result = await execution.result

    expect(result.value).toEqual(['PERMISSION_DENIED', 'ok', 'CALL_LIMIT'])
    expect(seen).toEqual(['shell', 'read_file'])
    expect(result.calls.map(call => [call.tool, call.ok])).toEqual([['shell', false], ['read_file', true]])
    expect(result.events.filter(event => event.type === 'limit').map(event => event.type === 'limit' && event.limit)).toEqual(['calls'])
  })

  test('keeps the call-limit event bounded no matter how far a script exceeds maxCalls', async () => {
    const run = async (attempts: number) => {
      let executed = 0
      const execution = executeCodeModeScript({
        config: enabled({ maxCalls: 1 }),
        script: `
          const codes = [];
          await tool('once', {});
          for (let i = 0; i < ${attempts}; i++) {
            try { await tool('once', {}) } catch (error) { codes.push(error.code) }
          }
          return codes.length;
        `,
        onCall: async () => {
          executed++
          return 'ok'
        },
      })
      const result = await execution.result
      return { result, executed }
    }

    const small = await run(50)
    const large = await run(2_000)

    // The limit still rejects each excess attempt with a code the script can catch.
    expect(small.result.value).toBe(50)
    expect(large.result.value).toBe(2_000)
    expect(small.executed).toBe(1)
    expect(large.executed).toBe(1)
    expect(large.result.calls).toHaveLength(1)

    // One latched event, and the same total event count for 40x more attempts.
    expect(small.result.events.filter(event => event.type === 'limit')).toHaveLength(1)
    expect(large.result.events.filter(event => event.type === 'limit')).toHaveLength(1)
    expect(large.result.events).toHaveLength(small.result.events.length)
    expect(large.result.events.length).toBeLessThanOrEqual(3)
  })

  test('keeps at most maxConcurrentCalls in flight while preserving issue order', async () => {
    let running = 0
    let peak = 0
    const execution = executeCodeModeScript({
      config: enabled({ maxConcurrentCalls: 2 }),
      script: `return await Promise.all(Array.from({length: 6}, (_, i) => tool('slow', {i})));`,
      onCall: async request => {
        running++
        peak = Math.max(peak, running)
        await Bun.sleep(20)
        running--
        return { index: request.args.i }
      },
    })
    const result = await execution.result

    expect(peak).toBe(2)
    expect(result.value).toEqual([0, 1, 2, 3, 4, 5].map(index => ({ index })))
    expect(result.calls).toHaveLength(6)
  })

  test('times out a script that never settles', async () => {
    const execution = executeCodeModeScript({
      config: enabled({ timeoutMs: 200 }),
      script: `await new Promise(() => {}); return 1;`,
      onCall: async () => 1,
    })
    await expect(execution.result).rejects.toMatchObject({ code: 'TIMEOUT' })
  })

  test('interrupts a synchronous infinite loop', async () => {
    const execution = executeCodeModeScript({
      config: enabled({ timeoutMs: 5_000, maxSyncMs: 100 }),
      script: `while (true) {}`,
      onCall: async () => 1,
    })
    await expect(execution.result).rejects.toMatchObject({ code: 'TIMEOUT' })
  })

  test('propagates cancel() and an aborted signal into in-flight tool calls', async () => {
    const aborted: string[] = []
    const stall = (name: string) => {
      let markReady!: () => void
      const ready = new Promise<void>(resolve => { markReady = resolve })
      const onCall = (request: { signal: AbortSignal }) => new Promise<never>((_resolve, reject) => {
        request.signal.addEventListener('abort', () => {
          aborted.push(name)
          reject(new Error('tool call aborted'))
        }, { once: true })
        markReady()
      })
      return { onCall, ready }
    }
    const waitForBroker = async (execution: ReturnType<typeof executeCodeModeScript>, ready: Promise<void>) => {
      await Promise.race([
        ready,
        execution.result.then(
          () => { throw new Error('Code Mode completed before its broker call became ready') },
          error => { throw error },
        ),
      ])
    }

    const cancelStall = stall('cancel()')
    const cancelled = executeCodeModeScript({
      config: enabled(),
      script: `return await tool('slow', {});`,
      onCall: cancelStall.onCall,
    })
    await waitForBroker(cancelled, cancelStall.ready)
    cancelled.cancel('user stopped the run')
    await expect(cancelled.result).rejects.toMatchObject({ message: 'user stopped the run', code: 'CANCELLED' })

    const controller = new AbortController()
    const signalStall = stall('signal')
    const abortedRun = executeCodeModeScript({
      config: enabled(),
      script: `return await tool('slow', {});`,
      signal: controller.signal,
      onCall: signalStall.onCall,
    })
    await waitForBroker(abortedRun, signalStall.ready)
    controller.abort(new Error('user pressed stop'))
    await expect(abortedRun.result).rejects.toMatchObject({ message: 'user pressed stop', code: 'CANCELLED' })

    expect(aborted).toEqual(['cancel()', 'signal'])
  })

  test('enforces result and total byte ceilings per call', async () => {
    const execution = executeCodeModeScript({
      config: enabled({ maxResultBytes: 120, maxTotalBytes: 150 }),
      script: `
        const outcomes = [];
        try { await tool('big', {}) } catch (error) { outcomes.push(error.code) }
        outcomes.push((await tool('small', {})).length);
        try { await tool('small', {}) } catch (error) { outcomes.push(error.code) }
        return outcomes;
      `,
      onCall: async request => 'x'.repeat(request.tool === 'big' ? 500 : 100),
    })
    const result = await execution.result

    expect(result.value).toEqual(['RESULT_TOO_LARGE', 100, 'RESULT_TOO_LARGE'])
    expect(result.events.filter(event => event.type === 'limit').map(event => event.type === 'limit' && event.limit)).toEqual(['resultBytes', 'totalBytes'])
  })

  test('preserves structured fields on caught tool errors within the result byte limits', async () => {
    const partial = { saved: false, count: 3, note: 'receipt missing' }
    const execution = executeCodeModeScript({
      config: enabled(),
      script: `
        try { await tool('write_file', {}) }
        catch (error) { return { code: error.code, message: error.message, partial: error.partial, retryable: error.retryable } }
      `,
      onCall: async () => {
        throw Object.assign(new Error('write completed but receipt was not saved'), {
          code: 'WRITE_UNCONFIRMED', partial, retryable: false,
        })
      },
    })

    const result = await execution.result
    expect(result.value).toEqual({
      code: 'WRITE_UNCONFIRMED',
      message: 'write completed but receipt was not saved',
      partial,
      retryable: false,
    })
    expect(result.usage.resultBytes).toBeGreaterThan(0)
    expect(result.calls[0]?.resultBytes).toBeGreaterThan(0)
  })

  test('bounds structured tool error fields by the per-call result byte limit', async () => {
    const execution = executeCodeModeScript({
      config: enabled({ maxResultBytes: 128, maxTotalBytes: 128 }),
      script: `try { await tool('write_file', {}) } catch (error) { return error.code }`,
      onCall: async () => {
        throw Object.assign(new Error('write failed'), {
          code: 'WRITE_UNCONFIRMED', partial: { data: 'x'.repeat(512) }, retryable: false,
        })
      },
    })

    const result = await execution.result
    expect(result.value).toBe('RESULT_TOO_LARGE')
    expect(result.events.filter(event => event.type === 'limit').map(event => event.type === 'limit' && event.limit)).toEqual(['resultBytes'])
  })

  test('rejects oversized arguments before any tool runs', async () => {
    let calls = 0
    const execution = executeCodeModeScript({
      config: enabled({ maxArgsBytes: 64 }),
      script: `try { await tool('read_file', {path: 'x'.repeat(200)}) } catch (error) { return error.code }`,
      onCall: async () => { calls++; return 'unexpected' },
    })
    expect(await execution.result).toEqual(expect.objectContaining({ value: 'ARGUMENTS_TOO_LARGE' }))
    expect(calls).toBe(0)
  })

  test('rejects a script result that cannot be serialized or exceeds the byte ceiling', async () => {
    const unserializable = executeCodeModeScript({
      config: enabled(),
      script: `return () => 1`,
      onCall: async () => 1,
    })
    await expect(unserializable.result).rejects.toMatchObject({ code: 'SANDBOX_ERROR' })

    const tooLarge = executeCodeModeScript({
      config: enabled({ maxResultBytes: 64, maxTotalBytes: 64 }),
      script: `return 'y'.repeat(200)`,
      onCall: async () => 1,
    })
    await expect(tooLarge.result).rejects.toMatchObject({ code: 'RESULT_TOO_LARGE' })
  })

  test('rejects invalid limits, oversized scripts and unserializable run args before starting', async () => {
    const onCall = async () => 1
    await expect(executeCodeModeScript({ config: enabled({ maxCalls: 0 }), script: 'return 1', onCall }).result).rejects.toMatchObject({ code: 'INVALID_LIMITS' })
    await expect(executeCodeModeScript({ config: enabled({ maxConcurrentCalls: 99 }), script: 'return 1', onCall }).result).rejects.toMatchObject({ code: 'INVALID_LIMITS' })
    await expect(executeCodeModeScript({ config: enabled({ maxScriptBytes: 64 }), script: 'return ' + '1 + '.repeat(40) + '1', onCall }).result).rejects.toMatchObject({ code: 'SCRIPT_TOO_LARGE' })
    await expect(executeCodeModeScript({ config: enabled(), script: 'return 1', args: { self: undefined, big: 1n }, onCall }).result).rejects.toMatchObject({ code: 'ARGUMENTS_NOT_SERIALIZABLE' })
    await expect(executeCodeModeScript({ config: enabled(), script: '   ', onCall }).result).rejects.toMatchObject({ code: 'INVALID_SCRIPT' })
  })

  test('does not expose worker globals to the guest', async () => {
    const execution = executeCodeModeScript({
      config: enabled(),
      script: `return typeof postMessage`,
      onCall: async () => 1,
    })
    expect((await execution.result).value).toBe('undefined')
  })

  test('reports a syntax error instead of starting the script', async () => {
    const execution = executeCodeModeScript({
      config: enabled(),
      script: `return (1 +`,
      onCall: async () => 1,
    })
    await expect(execution.result).rejects.toMatchObject({ code: 'SANDBOX_ERROR' })
  })

  test('exposes no host-function constructor that could escape the guest', async () => {
    const execution = executeCodeModeScript({
      config: enabled(),
      args: { marker: 1 },
      script: `
        const probe = value => {
          try {
            const FunctionCtor = value && value.constructor && value.constructor.constructor;
            if (typeof FunctionCtor !== 'function') return 'missing';
            return 'leak:' + FunctionCtor('return typeof process')();
          } catch { return 'blocked' }
        };
        return {tool: probe(tool), log: probe(log), args: probe(args), global: probe(globalThis)};
      `,
      onCall: async () => 1,
    })
    expect((await execution.result).value).toEqual({ tool: 'missing', log: 'missing', args: 'missing', global: 'missing' })
  })

  test('ends the whole run when the host stops a call, without letting the script catch it', async () => {
    const seen: string[] = []
    const execution = executeCodeModeScript({
      config: enabled(),
      script: `
        const outcomes = [];
        try { await tool('read_file', {path: 'a.txt'}) } catch { outcomes.push('caught') }
        return outcomes;
      `,
      onCall: async request => {
        seen.push(request.tool)
        throw new CodeModeStopError('user denied the tool call')
      },
    })
    await expect(execution.result).rejects.toMatchObject({ message: 'user denied the tool call', code: 'FATAL_TOOL_ERROR' })
    expect(seen).toEqual(['read_file'])
  })

  test('aborts a tool call the script never awaited when the run ends', async () => {
    let aborted = false
    const execution = executeCodeModeScript({
      config: enabled(),
      script: `tool('slow', {}); await tool('quick', {}); return 'done'`,
      onCall: async request => {
        if (request.tool === 'quick') return { ok: true }
        return new Promise(resolve => {
          request.signal.addEventListener('abort', () => { aborted = true; resolve({ late: true }) }, { once: true })
        })
      },
    })
    expect((await execution.result).value).toBe('done')
    expect(aborted).toBe(true)
  })

  test('continues when an observer throws', async () => {
    const execution = executeCodeModeScript({
      config: enabled(),
      script: `log('hello'); return await tool('echo', {});`,
      onCall: async () => 'plain text',
      onEvent: () => { throw new Error('observer failed') },
    })
    expect((await execution.result).value).toBe('plain text')
  })
})
