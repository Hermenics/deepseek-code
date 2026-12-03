import type { Tool } from '../types.js'

/**
 * Advertised only while the Code Mode feature flag is on. The agent loop intercepts this call
 * before generic execution: each `tool()` call inside the script must go back through the normal
 * authorization, hook and audit path with live callbacks, which a standalone `Tool.execute`
 * cannot do. Calling it directly reports that Code Mode runs only inside the agent loop.
 */
export const CodeMode: Tool = {
  name: 'code_mode',
  description: `Run one short JavaScript script that calls tools by name.
The script is the body of an async function. It receives \`tool(name, args)\`, which resolves to that tool's result, plus \`log(value)\` and the frozen \`args\` object. Return a JSON-serializable value.
A call that fails rejects with the tool's error message and \`code\`, so wrap it in try/catch when the script can continue; a partial result stays a value. Every \`tool()\` call is authorized, hooked and audited separately, exactly like a normal call, and a denial or hook block stops the whole run instead of becoming catchable.
Use it when several calls depend on earlier results and one round-trip is cheaper than many: filter a listing then inspect only the matches, chain three or more conditional calls, or aggregate several results. Prefer ordinary tool calls for one or two independent calls.
Calls run one at a time unless the script starts them together, and the whole run is bounded by call, concurrency, time and byte limits. The script has no filesystem, network, process or Node access.
Example:
const listing = String(await tool('glob', { pattern: 'src/**/*.ts' }))
const hits = []
for (const path of listing.split('\\n').filter(Boolean).slice(0, 20)) {
  const found = await tool('grep', { pattern: 'TODO', path }).then(String, (error) => 'error: ' + error.message)
  if (!/No matches/i.test(found) && !found.startsWith('error:')) hits.push(path)
}
return hits`,
  parameters: {
    type: 'object',
    properties: {
      script: {
        type: 'string',
        description: 'JavaScript function body. Use await tool(name, args) to call an installed tool and return a JSON-serializable value.',
      },
      args: {
        type: 'object',
        description: 'Optional JSON object exposed to the script as the frozen `args` value.',
      },
    },
    required: ['script'],
  },
  async execute() {
    throw new Error('code_mode runs only inside the agent loop; each tool() call needs the normal authorization path')
  },
}
