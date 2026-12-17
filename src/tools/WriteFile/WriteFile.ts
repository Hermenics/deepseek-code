import { Tool } from '../types.js'
import * as fs from 'fs/promises'
import { createHash } from 'node:crypto'
import { assertExecutionActive, assertSafePath, atomicWriteFile } from '../shared/pathSafety.js'
import { fileDiff } from '../shared/fileDiff.js'
import { decodeTextFile, isValidText } from '../shared/textEdits.js'

/** Tool that creates or fully overwrites a file through `assertSafePath` and an atomic write, returning a diff against the previous content. */
export const WriteFile: Tool = {
  name: 'write_file',
  description: 'Create a file or replace its entire content. Creates parent directories if needed. For changes to an existing file prefer edit_file or patch_file after reading it; use write_file for new files or full rewrites, and split very large files into a write followed by targeted edits.',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'File path' },
      content: { type: 'string', description: 'File content' },
    },
    required: ['path', 'content'],
  },
  async execute(args, context) {
    assertExecutionActive(context)
    const filePath = await assertSafePath(args.path as string, context)
    const content = args.content as string
    if (!isValidText(content)) return 'Error: File content must be valid UTF-8 text.'

    let oldContent = ''
    let existed = true
    let oldHash = createHash('sha256').update('').digest('hex')
    try {
      const oldBytes = await fs.readFile(filePath)
      try { oldContent = decodeTextFile(oldBytes) }
      catch (error) { return 'Error: ' + (error as Error).message }
      oldHash = createHash('sha256').update(oldBytes).digest('hex')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      existed = false
    }

    await atomicWriteFile(filePath, content, context, context?.expectedFileVersion ?? { exists: existed, hash: oldHash })

    return fileDiff(filePath, oldContent, content)
  },
}
