import { dirname, join, resolve } from 'path'
import { chmodSync, copyFileSync, writeFileSync } from 'fs'
import { createRequire } from 'node:module'
import { BUN_RUNNER_SOURCE, LAUNCHER_SOURCE } from './scripts/launcher.js'

const result = await Bun.build({
  entrypoints: ['src/index.tsx'],
  outdir: 'dist',
  naming: 'cli.mjs',
  target: 'bun',
  minify: true,
  // Resolve bundled CommonJS paths at the installation, without baking the build checkout into npm.
  banner: 'const __dscDir = import.meta.dir, __dscFile = import.meta.path;',
  // Without this Bun inlines NODE_ENV as "development": the shipped bundle ran
  // the dev-only block in cli.tsx (dev.log, swallowed exceptions) and React's
  // development build.
  define: { 'process.env.NODE_ENV': '"production"', __dirname: '__dscDir', __filename: '__dscFile' },
  external: [],
  alias: {
    'react-devtools-core': resolve('./src/stubs/react-devtools-core.ts'),
  },
} as Parameters<typeof Bun.build>[0])

if (!result.success) {
  for (const log of result.logs) {
    console.error(log)
  }
  process.exit(1)
}

copyFileSync('src/pods/pods-web.tar.gz', 'dist/pods-web.tar.gz')
copyFileSync('packages/pods-web/vendor/LICENSE-OpenBot', 'dist/LICENSE-OpenBot')
copyFileSync('packages/pods-web/vendor/NOTICE-OpenBot', 'dist/NOTICE-OpenBot')
chmodSync('dist/cli.mjs', 0o755)

const shellSupervisor = await Bun.build({ entrypoints: ['src/tools/Shell/supervisorEntrypoint.ts'], outdir: 'dist', naming: 'shell-supervisor.mjs', target: 'bun', minify: true })
if (!shellSupervisor.success) { for (const log of shellSupervisor.logs) console.error(log); process.exit(1) }

const egress = await Bun.build({ entrypoints: ['src/browser/egressWorker.ts'], outdir: 'dist', naming: 'browser-egress-worker.mjs', target: 'node', minify: true })
if (!egress.success) { for (const log of egress.logs) console.error(log); process.exit(1) }

const fromQuickJS = createRequire(require.resolve('quickjs-emscripten/package.json'))
const quickJSVariant = '@jitl/quickjs-wasmfile-release-sync'
// The bundled QuickJS loader resolves the binary relative to cli.mjs.
copyFileSync(fromQuickJS.resolve(`${quickJSVariant}/wasm`), 'dist/emscripten-module.wasm')
copyFileSync(join(dirname(fromQuickJS.resolve(`${quickJSVariant}/package.json`)), 'LICENSE'), 'dist/quickjs-LICENSE')

writeFileSync('dist/deepseek.mjs', LAUNCHER_SOURCE)
chmodSync('dist/deepseek.mjs', 0o755)
writeFileSync('dist/runtime.mjs', BUN_RUNNER_SOURCE)
writeFileSync('dist/runtime.bunfig.toml', '# Empty Bun config and env file for the published CLI.\n')

console.log('Build completed successfully!')
