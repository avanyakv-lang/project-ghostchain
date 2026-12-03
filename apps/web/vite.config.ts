import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { assist } from './assist'

export default defineConfig({
  optimizeDeps: { exclude: ['kzg-wasm'] },
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: './',
  server: {
    proxy: { '^/api/(health|simulate|sample-shards|upload-block|recovered-file)(?:[/?]|$)': 'http://127.0.0.1:8000' },
  },
  plugins: [{
    name: 'ghostchain-ai',
    configureServer(server) { server.middlewares.use('/api/assist', (req, res) => void assist(req, res)) },
    configurePreviewServer(server) { server.middlewares.use('/api/assist', (req, res) => void assist(req, res)) },
  }],
  build: {
    outDir: '../../dist',
    emptyOutDir: true,
    rollupOptions: { output: { manualChunks: {
      react: ['react', 'react-dom', 'react-dom/client'],
      charts: ['recharts'],
    } } },
  },
  worker: { format: 'es' },
})
