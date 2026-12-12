import { Tool } from '../types.js'
import * as fs from 'fs/promises'
import { createHash } from 'node:crypto'
import { assertExecutionActive, assertSafePath, atomicWriteFile } from '../shared/pathSafety.js'

type DiffLine = { type: 'added' | 'removed' | 'context'; text: string; lineNo: number }

/** LCS line diff rendered as +/-/context lines for the UI diff view. O(m*n) memory, so it returns [] when either side exceeds 5000 lines. */
function computeDiff(oldLines: string[], newLines: string[], _filePath?: string): DiffLine[] {
  // Guard: skip expensive diff for very large files to prevent OOM
  if (oldLines.length > 5000 || newLines.length > 5000) {
    return []
  }

  const m = oldLines.length, n = newLines.length
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0))
  for (let i = m - 1; i >= 0; i--)
    for (let j = n - 1; j >= 0; j--)
      dp[i]![j] = oldLines[i] === newLines[j] ? 1 + dp[i + 1]![j + 1]! : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!)

  const result: DiffLine[] = []
  let i = 0, j = 0
  while (i < m || j < n) {
    if (i < m && j < n && oldLines[i] === newLines[j]) {
      result.push({ type: 'context', text: ` ${oldLines[i]}`, lineNo: j + 1 }); i++; j++
    } else if (j < n && (i >= m || dp[i]![j + 1]! >= dp[i + 1]![j]!)) {
      result.push({ type: 'added', text: `+${newLines[j]}`, lineNo: j + 1 }); j++
    } else {
      result.push({ type: 'removed', text: `-${oldLines[i]}`, lineNo: i + 1 }); i++
    }
  }
  return result
}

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

    let oldContent = ''
    let existed = true
    let oldHash = createHash('sha256').update('').digest('hex')
    try {
      const oldBytes = await fs.readFile(filePath)
      oldContent = oldBytes.toString('utf8')
      oldHash = createHash('sha256').update(oldBytes).digest('hex')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      existed = false
    }

    await atomicWriteFile(filePath, content, context, context?.expectedFileVersion ?? { exists: existed, hash: oldHash })

    if (oldContent === content) return JSON.stringify({ __diff: true, path: filePath, added: 0, removed: 0, firstChanged: 1, lines: [] })
    const oldLines = oldContent ? oldContent.split('\n') : []
    const newLines = content ? content.split('\n') : []
    const diff = computeDiff(oldLines, newLines)

    // Large file guard triggered — return summary instead of full diff
    if (diff.length === 0 && (oldLines.length > 5000 || newLines.length > 5000)) {
      return JSON.stringify({
        path: filePath,
        summary: `File too large for detailed diff (old: ${oldLines.length} lines, new: ${newLines.length} lines). Written successfully.`,
        newLineCount: newLines.length,
        oldLineCount: oldLines.length,
      })
    }

    const added = diff.filter((l) => l.type === 'added').length
    const removed = diff.filter((l) => l.type === 'removed').length
    const firstChanged = diff.find((l) => l.type !== 'context')?.lineNo ?? 1

    return JSON.stringify({ __diff: true, path: filePath, added, removed, firstChanged, lines: diff })
  },
}
