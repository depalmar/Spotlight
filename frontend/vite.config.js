import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// The UI must never be framed by another site (clickjacking of actions that
// change data or spend AI credits).
export const SECURITY_HEADERS = {
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "frame-ancestors 'none'",
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { headers: SECURITY_HEADERS },
  preview: { headers: SECURITY_HEADERS },
  build: {
    rollupOptions: {
      output: {
        // Split the heavy vendor libs out of the main app chunk so the initial
        // bundle is smaller and the big charting lib caches separately.
        // (Rolldown/Vite 8 uses advancedChunks, not Rollup's manualChunks.)
        advancedChunks: {
          groups: [
            { name: 'recharts', test: /node_modules[\\/]recharts/ },
            { name: 'react-vendor', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
          ],
        },
      },
    },
  },
})
