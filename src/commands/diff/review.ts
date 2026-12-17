import { GitCaptureIncompleteError, runGitInspection } from '../../utils/gitInspection.js'
import { safeDisplayText } from '../../utils/terminalPreview.js'

/** Review only. No patch or untracked file contents enter the conversation. */
export async function readGitChanges(cwd: string): Promise<string> {
  const inspect = (args: string[]) => runGitInspection(args, cwd, {
    reject: false, disableHooks: true, timeout: 5000, maxBuffer: 2_000_000,
  })
  try {
    const repo = await inspect(['rev-parse', '--is-inside-work-tree'])
    if (repo.stdout !== 'true') throw new Error('Open a folder inside a Git repository to use /diff.')
    const [staged, unstaged, untracked] = await Promise.all([
      inspect(['diff', '--no-color', '--cached', '--']),
      inspect(['diff', '--no-color', '--']),
      inspect(['ls-files', '--others', '--exclude-standard', '--full-name', '-z']),
    ])
    if ([staged, unstaged, untracked].some(result => result.failed || result.exitCode !== 0)) {
      throw new Error('Could not read all changes. Run git status in this folder to check the repository.')
    }
    const names = untracked.stdout.split('\0').filter(Boolean).map(name => name.replace(/\n/g, '\\n'))
    const sections = [
      staged.stdout && 'Staged\n' + staged.stdout,
      unstaged.stdout && 'Unstaged\n' + unstaged.stdout,
      names.length ? 'Untracked · names only\n' + names.join('\n') : '',
    ].filter(Boolean)
    return sections.length ? safeDisplayText(sections.join('\n\n')) : 'No changes in this Git repository.'
  } catch (error) {
    if (error instanceof GitCaptureIncompleteError) {
      throw new Error('Git output was too large or slow. Run git diff and git diff --cached in your terminal.')
    }
    throw error
  }
}
