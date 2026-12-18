import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'

const rootDir = import.meta.dirname

// Single JS + CSS bundle for embedding into the vanilla MyBias shell.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    cssCodeSplit: false,
    lib: {
      entry: resolve(rootDir, 'src/main.tsx'),
      name: 'MyBiasLiquidIsland',
      formats: ['iife'],
      fileName: () => 'liquid-island.js',
    },
    rollupOptions: {
      output: {
        assetFileNames: 'liquid-island.[ext]',
      },
    },
    target: 'es2020',
    sourcemap: false,
  },
})
