import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { baseURL } from './src/lib/config.js'
import { offlineServiceWorker } from '../../scripts/vite/offline-service-worker.js'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = dirname(fileURLToPath(import.meta.url))
const nativeBuild = process.env.CAPACITOR_BUILD === '1'

export default defineConfig({
  plugins: [svelte(), offlineServiceWorker()],
  define: {
    __LIANKE_ASSET_BASE_URL__: JSON.stringify(
      process.env.LIANKE_E2E === '1'
        ? 'http://127.0.0.1:18765/'
        : 'https://fanghaoming.github.io/lian-ke/app-assets/',
    ),
  },
  base: nativeBuild ? './' : baseURL,
  build: {
    rollupOptions: {
      input: {
        main: resolve(projectRoot, 'index.html'),
        challenges: resolve(projectRoot, 'challenges/index.html'),
        share: resolve(projectRoot, 'share/index.html'),
        source: resolve(projectRoot, 'source/index.html'),
      },
    },
  },
})
