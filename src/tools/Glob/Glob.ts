import { Tool } from '../types.js'
import fg from 'fast-glob'
import { realpath } from 'node:fs/promises'
import * as path from 'node:path'
import { GLOB_MAX_FILES } from '../../constants.js'
import { assertSafeDir, isProtectedPath } from '../shared/pathSafety.js'
import { ignoreDirNames, isPathIgnored } from '../shared/deepseekignore.js'
import { formatToolError } from '../result.js'
import { escapesRoot } from '../../utils/pathContainment.js'

const VERIFY_BATCH_SIZE = 32

// Directory ignores come from .deepseekignore (or its defaults). What stays
// here is search-tuning only: files that clutter results but remain readable
// by ReadFile — putting these in .deepseekignore would block access entirely.

/** Lockfiles, binaries, media, and other non-source files */
export const GLOB_IGNORE_FILES: string[] = [
  '**/*.map',
  '**/*.min.*',
  '**/package-lock.json',
  '**/yarn.lock',
  '**/pnpm-lock.yaml',
  '**/bun.lock',
  '**/*.{mp4,mov,avi,flv}',
  '**/*.{png,jpg,jpeg,gif,webp,ico,pdf}',
  '**/*.svg',
  '**/*.{zip,gz,tar,7z}',
  '**/*.log',
  '**/.env*',
  '**/.DS_Store',
]

/** Tool that lists files matching a glob. Symlinks are not followed, and results that resolve outside the workspace or are excluded by .deepseekignore are dropped. Output is capped at GLOB_MAX_FILES. */
export const Glob: Tool = {
  name: 'glob',
  description: 'Find files matching a glob pattern.',
  parameters: {
    type: 'object',
    properties: {
      pattern: { type: 'string', description: 'Glob pattern' },
      cwd: { type: 'string', default: '.', description: 'Working directory (default: .)' },
    },
    required: ['pattern'],
  },
  async execute(args, context) {
    const cwd = await assertSafeDir((args.cwd as string) || '.', context)
    const workspaceRoot = path.resolve(context?.workspacePath ?? process.cwd())
    const relativeScope = path.relative(workspaceRoot, cwd)
    const scope = escapesRoot(relativeScope) ? cwd : relativeScope || '.'
    const canonicalWorkspaceRoot = await realpath(workspaceRoot)

    // Fast path: simple dir names from .deepseekignore as glob excludes;
    // the post-filter below covers complex patterns.
    const dirIgnores = ignoreDirNames(workspaceRoot).map((d) => `**/${d}/**`)
    const matches = await fg(args.pattern as string, {
      cwd,
      ignore: [...dirIgnores, ...GLOB_IGNORE_FILES],
      dot: true,
      followSymbolicLinks: false,
    })
    let verificationFailures = 0
    const verify = async (file: string) => {
      const absolute = path.resolve(cwd, file)
      try {
        if (await isProtectedPath(absolute, context)) return false
        const canonical = await realpath(absolute)
        return !escapesRoot(path.relative(canonicalWorkspaceRoot, canonical)) && !isPathIgnored(absolute, workspaceRoot)
      } catch {
        verificationFailures++
        return false
      }
    }
    const files: string[] = []
    let total = 0
    for (let i = 0; i < matches.length; i += VERIFY_BATCH_SIZE) {
      context?.signal?.throwIfAborted()
      const batch = matches.slice(i, i + VERIFY_BATCH_SIZE)
      const visible = await Promise.all(batch.map(verify))
      for (const [index, file] of batch.entries()) {
        if (!visible[index]) continue
        total++
        if (files.length < GLOB_MAX_FILES) files.push(file)
      }
    }
    const result = files.join('\n')
    const listing = total > files.length
      ? `${result}\n\n(truncated — ${total} files, showing first ${GLOB_MAX_FILES})`
      : result
    if (verificationFailures) {
      const message = `Could not verify ${verificationFailures} of ${matches.length} glob matches; results may be incomplete.`
      return files.length
        ? formatToolError('tool', 'GLOB_PARTIAL', message, false, { output: `Search scope: ${scope}\n${listing}` })
        : formatToolError('tool', 'GLOB_FAILED', message)
    }
    return files.length ? `Search scope: ${scope}\n${listing}` : `Search scope: ${scope}\nNo matches`
  },
}
