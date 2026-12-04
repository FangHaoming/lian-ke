import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'

export default defineConfig({
  plugins: [svelte()],
  base: process.env.VITE_LOG_MANAGEMENT_BASE_PATH || '/',
  server: {
    port: 5174,
    strictPort: true,
  },
})
