import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@shared': resolve(process.cwd(), 'src/shared'),
      '@renderer': resolve(process.cwd(), 'src/renderer/src')
    }
  },
  test: {
    include: ['tests/unit/**/*.spec.ts'],
    setupFiles: ['tests/unit/setup.ts'],
    environment: 'node',
    reporters: ['default'],
    coverage: {
      provider: 'v8',
      reportsDirectory: 'coverage',
      include: [
        'src/shared/**/*.ts',
        'src/main/services/**/*.ts',
        'src/renderer/src/stores/**/*.ts',
        'src/renderer/src/mermaid/sanitizeSvg.ts',
        'src/renderer/src/export/ExportService.ts'
      ]
    }
  }
})
