import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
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
