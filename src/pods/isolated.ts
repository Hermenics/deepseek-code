import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import host from './isolated-host.py' with {type:'text'}

export async function runIsolatedPods(args: string[]) {
  if (process.platform !== 'linux') throw new Error('Isolated workspaces require Linux')
  const runtime = [dirname(resolve(process.argv[1] ?? '')),resolve(import.meta.dir,'../../dist')].find(path=>existsSync(join(path,'runtime.mjs')))
  if (!runtime) throw new Error('Build the CLI before launching an isolated workspace')
  const child = Bun.spawn(['/usr/bin/python3','-I','-c',host,process.execPath,runtime,...args],{stdin:'inherit',stdout:'inherit',stderr:'inherit'})
  const stop = () => child.kill('SIGTERM')
  process.on('SIGINT',stop);process.on('SIGTERM',stop)
  try { const code=await child.exited;if(code!==0)process.exitCode=code }
  finally {process.off('SIGINT',stop);process.off('SIGTERM',stop)}
}
