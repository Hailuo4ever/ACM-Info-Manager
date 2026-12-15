import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { cp } from 'node:fs/promises'
import { join } from 'node:path'

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'pdfjs-assets',
      async writeBundle({ dir }) {
        if (!dir) return
        for (const folder of ['cmaps', 'standard_fonts', 'wasm']) {
          const source = join(import.meta.dirname, 'node_modules/pdfjs-dist', folder)
          await cp(source, join(dir, 'pdfjs', folder), { recursive: true })
        }
      },
    },
  ],
  server: { proxy: { '/api': 'http://127.0.0.1:3000' } },
})
