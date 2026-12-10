// Rebuild the release archive from the pinned OpenBot renderer and the local transport.
import { cpSync, mkdtempSync, copyFileSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'

const source = resolve('packages/pods-web')
const stage = mkdtempSync(join(tmpdir(), 'deepseek-pods-renderer-'))
try {
  execFileSync('tar', ['-xzf', join(source, 'vendor/openbot-frontend.tar.gz'), '-C', stage])
  execFileSync('git', ['apply', join(source, 'vendor/pods-runtime.patch')], { cwd: stage })
  execFileSync('git', ['apply', join(source, 'vendor/workspace.patch')], { cwd: stage })
  for (const name of readdirSync(source).filter(name => /\.(mjs|js|jsx|html|css)$/.test(name))) {
    cpSync(join(source, name), join(stage, 'pods-web', name))
  }
  cpSync(join(source, 'loading'), join(stage, 'packages/ui/src/features/account'), { recursive: true })
  const avatar = join(source, 'avatar')
  for (const name of readdirSync(avatar)) {
    const target = name === 'pod-avatar-parts.ts' ? 'packages/brand/src' : 'packages/ui/src/features/agents'
    copyFileSync(join(avatar, name), join(stage, target, name))
  }
  copyFileSync(resolve('website/public/dsc-logo.png'), join(stage, 'pods-web/dsc-logo.png'))
  execFileSync(process.execPath, ['install', '--frozen-lockfile', '--ignore-scripts', '--filter', 'openbot', '--filter', '@openbot/auth-api'], { cwd: stage, stdio: 'inherit' })
  execFileSync('node', ['node_modules/vite/bin/vite.js', 'build', '--config', 'pods-web/vite.config.mjs'], { cwd: stage, stdio: 'inherit' })
  const dist = join(stage, 'pods-web/dist')
  copyFileSync(join(source, 'vendor/LICENSE-OpenBot'), join(dist, 'LICENSE-OpenBot.txt'))
  copyFileSync(join(source, 'vendor/NOTICE-OpenBot'), join(dist, 'NOTICE-OpenBot.txt'))
  copyFileSync(join(stage, 'packages/ui/src/assets/fonts/noto-greeting-emoji-OFL.txt'), join(dist, 'OFL-Noto.txt'))
  const output = resolve('src/pods/pods-web.tar.gz')
  execFileSync('tar', ['-czf', output + '.tmp', '-C', dist, ...readdirSync(dist)])
  renameSync(output + '.tmp', output)
} finally { rmSync(stage, { recursive: true, force: true }) }
