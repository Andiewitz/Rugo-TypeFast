import { readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The product version lives in the repository root so the app, the site, and
// release notes share one number. It is baked in at build time and shown under
// Settings, Build Version. Fall back to 0.0.0 when the root manifest is not
// available (e.g. when building inside a container whose context is client/app).
let version = '0.0.0'
try {
  const { version: v } = JSON.parse(
    readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
  ) as { version: string }
  if (v) version = v
} catch {
  // keep fallback
}

export default defineConfig({
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(version) },
})
