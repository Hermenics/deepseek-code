import { Tool } from '../types.js'
import * as fs from 'fs/promises'
import { createHash } from 'node:crypto'
import { assertExecutionActive, assertSafePath, atomicWriteFile } from '../shared/pathSafety.js'
import { fileDiff } from '../shared/fileDiff.js'
import { decodeTextFile, isValidText } from '../shared/textEdits.js'

/** Points the model at the likely target when old_content has no exact match. */
export function closestMatchHint(source: string, snippet: string): string {
  const wanted = snippet.split('\n').map((line) => line.trim()).filter(Boolean)
  if (wanted.length === 0) return ''
  const nonEmpty = source.split('\n').flatMap((line, i) => (line.trim() ? [{ line: i + 1, text: line.trim() }] : []))
  for (let i = 0; i + wanted.length <= nonEmpty.length; i++) {
    if (wanted.every((text, j) => nonEmpty[i + j]!.text === text)) {
      return ` — it matches at line ${nonEmpty[i]!.line} if whitespace is ignored; re-read that range with read_file and copy the text exactly, indentation included`
    }
  }
  const firstLine = nonEmpty.find((entry) => entry.text === wanted[0])
  if (firstLine) return ` — its first line appears at line ${firstLine.line} but the following lines differ; re-read that range with read_file`
  return ' — re-read the file with read_file; it may have changed since you last saw it'
}

/** Tool that replaces one exact, unique occurrence of `old_content`. Paths go through `assertSafePath`, CRLF files keep CRLF endings, and the write is atomic. Returns a diff payload. */
export const PatchFile: Tool = {
  name: 'patch_file',
  description:
    'Edit a file by replacing a specific string with new content. More efficient than write_file for targeted changes — only the changed section is sent. Fails if old_content is not found exactly once. Uniform CRLF files accept LF snippets and normalize replacement newlines to CRLF, reported in the result. Mixed line endings require exact snippets and are not normalized; bytes outside the replacement are preserved.',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'File path' },
      old_content: { type: 'string', minLength: 1, description: 'Exact non-empty string to find and replace' },
      new_content: { type: 'string', description: 'Replacement string' },
    },
    required: ['path', 'old_content', 'new_content'],
  },
  async execute(args, context) {
    assertExecutionActive(context)
    const filePath = await assertSafePath(args.path as string, context)
    let oldContent = args.old_content as string
    let newContent = args.new_content as string
    if (!oldContent.length) return 'Error: old_content must be a non-empty exact snippet.'

    let sourceBytes: Buffer
    try {
      sourceBytes = await fs.readFile(filePath)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      return `Error: file not found: ${filePath}`
    }
    let source: string
    try { source = decodeTextFile(sourceBytes) }
    catch (error) { return 'Error: ' + (error as Error).message }
    if (!isValidText(oldContent) || !isValidText(newContent)) return 'Error: Patches must contain valid UTF-8 text.'
    const expectedFileVersion = context?.expectedFileVersion ?? {
      exists: true,
      hash: createHash('sha256').update(sourceBytes).digest('hex'),
    }

    // Normalize only uniform CRLF files; mixed endings must match exactly.
    if (source.includes('\r\n') && !/(^|[^\r])\n|\r(?!\n)/.test(source)) {
      if (oldContent.includes('\n') && !oldContent.includes('\r\n')) oldContent = oldContent.replace(/\n/g, '\r\n')
      newContent = newContent.replace(/\r?\n/g, '\r\n')
    }
    const lineEndingNormalization = oldContent !== args.old_content || newContent !== args.new_content ? 'CRLF' : null

    let count = 0
    for (let offset = 0; (offset = source.indexOf(oldContent, offset)) !== -1; offset++) count++
    if (count === 0) return `Error: old_content not found in ${filePath}${closestMatchHint(source, oldContent)}`
    if (count > 1) return `Error: old_content matches ${count} times — be more specific`

    // Use a function replacement to avoid special $ patterns in newContent being interpreted
    const updated = source.replace(oldContent, () => newContent)
    await atomicWriteFile(filePath, updated, context, expectedFileVersion)

    return fileDiff(filePath, source, updated, lineEndingNormalization)
  },
}
