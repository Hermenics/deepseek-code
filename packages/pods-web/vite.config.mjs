import { defineConfig } from 'vite'
import solid from '@solidjs/vite-plugin'
import tailwind from '@tailwindcss/vite'
import { bloubParts } from './bloub-parts.mjs'
import { lazyLanguageCatalogs } from '../packages/i18n/src/vite-plugin.ts'

export default defineConfig({
  root: import.meta.dirname,
  base: '/pods-web/',
  resolve: { dedupe: ['solid-js', '@solidjs/web', '@solidjs/signals'] },
  plugins: [bloubParts(), lazyLanguageCatalogs(), solid(), tailwind({ optimize: false })],
  build: { license: { fileName: 'THIRD-PARTY-LICENSES.md' }, reportCompressedSize: false, chunkSizeWarningLimit: 4000 },
})
