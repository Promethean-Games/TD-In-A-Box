import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import { validateStaging } from './scripts/staging-config.mjs'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  if (env.VITE_APP_ENV === 'staging') {
    const staging = validateStaging(process.env)
    if (env.VITE_SUPABASE_URL !== staging.url || env.VITE_SUPABASE_ANON_KEY !== staging.key ||
        env.VITE_TDTV_PUBLIC_ORIGIN !== staging.viewer) {
      throw new Error('Staging build configuration does not match explicit staging inputs.')
    }
    if (Object.keys(env).some((name) => name.startsWith('VITE_TURN_') && env[name])) {
      throw new Error('Static TURN settings are not permitted in staging builds.')
    }
  }

  return {
    plugins: [react()],
    base: env.VITE_BASE_PATH || '/',
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    server: {
      port: 5173,
    },
    build: {
      outDir: 'dist',
      sourcemap: false,
      minify: 'terser',
    },
  }
})
