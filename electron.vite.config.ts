import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import vue from '@vitejs/plugin-vue'
import type { Plugin } from 'vite'
import { DEV_CSP, PROD_CSP } from './src/shared/csp'

const root = process.cwd()

function cspPlugin(): Plugin {
  return {
    name: 'mde-csp',
    transformIndexHtml(html, ctx) {
      const csp = ctx.server ? DEV_CSP : PROD_CSP
      return html.replace(
        '<!-- MDE_CSP -->',
        `<meta http-equiv="Content-Security-Policy" content="${csp}" />`
      )
    }
  }
}

export default defineConfig({
  main: {
    // chokidar — ESM-only; бандлим его в Main, иначе require() не найдёт пакет
    // в упакованном приложении (node_modules в поставку не входят).
    plugins: [externalizeDepsPlugin({ exclude: ['chokidar'] })],
    resolve: { alias: { '@shared': resolve(root, 'src/shared') } },
    build: {
      rollupOptions: { input: { index: resolve(root, 'src/main/index.ts') } },
      sourcemap: false,
      minify: false
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: { '@shared': resolve(root, 'src/shared') } },
    build: {
      rollupOptions: {
        input: {
          index: resolve(root, 'src/preload/index.ts'),
          render: resolve(root, 'src/preload/render.ts')
        }
      },
      sourcemap: false,
      minify: false
    }
  },
  renderer: {
    root: resolve(root, 'src/renderer'),
    base: './',
    plugins: [vue(), cspPlugin()],
    resolve: {
      alias: {
        '@renderer': resolve(root, 'src/renderer/src'),
        '@shared': resolve(root, 'src/shared')
      }
    },
    build: {
      rollupOptions: {
        input: {
          index: resolve(root, 'src/renderer/index.html'),
          render: resolve(root, 'src/renderer/render.html')
        }
      },
      sourcemap: false,
      chunkSizeWarningLimit: 8000
    }
  }
})
