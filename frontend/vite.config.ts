import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { resolveApiBaseUrl } from './src/services/api-base-url.js'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  if (mode === 'production') {
    const env = loadEnv(mode, process.cwd(), '')
    resolveApiBaseUrl(env.VITE_API_BASE_URL, true)
  }

  return {
    plugins: [react()],
  }
})
