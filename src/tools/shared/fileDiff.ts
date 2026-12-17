import { MAX_TEXT_DOCUMENT_BYTES } from './textEdits.js'

type DiffLine = { type: 'added' | 'removed' | 'context'; text: string; lineNo: number }
const MAX_DIFF_LINES = 5000

function lineCount(text: string) {
  let count = text ? 1 : 0
  for (let pos = text.indexOf('\n'); pos >= 0; pos = text.indexOf('\n', pos + 1)) count++
  return count
}

/** Compare only the changed middle. Keep two LCS rows and one bit per cell for reconstruction. */
function computeDiff(before: string[], after: string[]): DiffLine[] {
  let start = 0, endOld = before.length, endNew = after.length
  while (start < endOld && start < endNew && before[start] === after[start]) start++
  while (endOld > start && endNew > start && before[endOld - 1] === after[endNew - 1]) {
    endOld--
    endNew--
  }

  const width = endNew - start
  const insert = new Uint8Array(Math.ceil((endOld - start) * width / 8))
  let row = new Uint16Array(width + 1)
  let next = new Uint16Array(width + 1)
  for (let i = endOld - 1; i >= start; i--) {
    for (let j = width - 1; j >= 0; j--) {
      if (before[i] === after[start + j]) row[j] = next[j + 1]! + 1
      else if (row[j + 1]! > next[j]!) {
        row[j] = row[j + 1]!
        const bit = (i - start) * width + j
        insert[bit >> 3]! |= 1 << (bit & 7)
      } else row[j] = next[j]! // Prefer removals on ties, as in a unified diff.
    }
    const previous = next
    next = row
    row = previous
  }

  const lines: DiffLine[] = []
  let i = start, j = start
  const context = (n: number) => lines.push({ type: 'context', text: ' ' + after[n], lineNo: n + 1 })
  for (let n = 0; n < start; n++) context(n)
  while (i < endOld || j < endNew) {
    const bit = (i - start) * width + j - start
    if (i < endOld && j < endNew && before[i] === after[j]) {
      context(j++)
      i++
    } else if (i === endOld || (j < endNew && (insert[bit >> 3]! & (1 << (bit & 7))) !== 0)) {
      lines.push({ type: 'added', text: '+' + after[j], lineNo: j + 1 })
      j++
    } else {
      lines.push({ type: 'removed', text: '-' + before[i], lineNo: i + 1 })
      i++
    }
  }
  while (j < after.length) context(j++)
  return lines
}

/** Build the same review payload for block edits and complete file writes. */
export function fileDiff(path: string, before: string, after: string, lineEndingNormalization?: 'CRLF' | null) {
  if (before === after) return JSON.stringify({ __diff: true, path, added: 0, removed: 0, firstChanged: 1, lines: [], lineEndingNormalization })
  const oldLineCount = lineCount(before), newLineCount = lineCount(after)
  if (Math.max(oldLineCount, newLineCount) > MAX_DIFF_LINES ||
      Math.max(Buffer.byteLength(before), Buffer.byteLength(after)) > MAX_TEXT_DOCUMENT_BYTES) {
    return JSON.stringify({
      path, oldLineCount, newLineCount, lineEndingNormalization,
      summary: `File too large for detailed diff (old: ${oldLineCount} lines, new: ${newLineCount} lines). Written successfully.`,
    })
  }
  const lines = computeDiff(before ? before.split('\n') : [], after ? after.split('\n') : [])
  const added = lines.filter(line => line.type === 'added').length
  const removed = lines.filter(line => line.type === 'removed').length
  const firstChanged = lines.find(line => line.type !== 'context')?.lineNo ?? 1
  return JSON.stringify({ __diff: true, path, added, removed, firstChanged, lines, lineEndingNormalization })
}
