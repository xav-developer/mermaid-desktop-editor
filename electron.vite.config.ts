import { relative, resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import vue from '@vitejs/plugin-vue'
import type { Plugin } from 'vite'
import { DEV_CSP, PROD_CSP } from './src/shared/csp'

const root = process.cwd()

// Включая динамические chunks и вложенные версии пакетов, но не весь dev/production lockfile.
function licenseInputs(): Plugin {
  return {
    name: 'mde-license-inputs',
    apply: 'build',
    generateBundle(_, bundle) {
      const inputs = new Set<string>()
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue
        for (const id of chunk.moduleIds) {
          const file = relative(root, id).replaceAll('\\', '/')
          if (file.startsWith('node_modules/')) inputs.add(file)
        }
      }
      this.emitFile({
        type: 'asset',
        fileName: 'license-inputs.json',
        source: JSON.stringify([...inputs].sort())
      })
    }
  }
}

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
    plugins: [externalizeDepsPlugin({ exclude: ['chokidar'] }), licenseInputs()],
    resolve: { alias: { '@shared': resolve(root, 'src/shared') } },
    build: {
      rollupOptions: { input: { index: resolve(root, 'src/main/index.ts') } },
      sourcemap: false,
      minify: false
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin(), licenseInputs()],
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
    plugins: [vue(), cspPlugin(), licenseInputs()],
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
