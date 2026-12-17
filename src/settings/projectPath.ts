import { lstat } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import { escapesRoot } from '../utils/pathContainment.js'

/** Keep project configuration and diagnostics inside the selected project's .deepseek directory. */
export async function assertProjectConfigPath(cwd: string, file: string): Promise<void> {
  const root = resolve(cwd)
  const name = relative(root, resolve(file))
  const parts = name.split(sep)
  if (escapesRoot(name) || parts[0] !== '.deepseek') throw new Error('Invalid project settings path')
  let current = root
  for (const part of parts) {
    current = join(current, part)
    try {
      const stat = await lstat(current)
      if (stat.isSymbolicLink()) throw new Error(`Refusing symbolic link in project settings: ${current}`)
      if (!stat.isDirectory() && !stat.isFile()) throw new Error(`Invalid project settings path: ${current}`)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      throw error
    }
  }
}
