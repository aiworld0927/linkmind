import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { cpSync, createReadStream, existsSync, statSync } from 'node:fs'
import { extname, resolve } from 'path'

/**
 * Vditor 运行时资源（Lute/Mermaid/图标/高亮等）按 `cdn: '/vditor'` 从
 * `/vditor/dist/**` 加载，但 npm 包内资源不会自动进入 Vite 产物。
 * - 开发：直接从 node_modules/vditor/dist 提供 /vditor/dist/**
 * - 构建：复制到 dist/vditor/dist，随 nginx 静态托管
 * 缺 lute.min.js 会导致预览报「文档渲染失败」。
 */
const VEDITOR_DIST = resolve(__dirname, 'node_modules/vditor/dist')

const MIME: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

function vditorAssets(): Plugin {
  return {
    name: 'linkmind-vditor-assets',
    configureServer(server) {
      server.middlewares.use('/vditor/dist', (req, res, next) => {
        const rel = decodeURIComponent((req.url || '/').split('?')[0])
        const file = resolve(VEDITOR_DIST, `.${rel}`)
        if (!file.startsWith(VEDITOR_DIST + '/') || !existsSync(file) || !statSync(file).isFile()) {
          next()
          return
        }
        res.setHeader('Content-Type', MIME[extname(file)] || 'application/octet-stream')
        createReadStream(file).pipe(res)
      })
    },
    closeBundle() {
      cpSync(VEDITOR_DIST, resolve(__dirname, 'dist/vditor/dist'), { recursive: true })
    },
  }
}

export default defineConfig({
  plugins: [react(), vditorAssets()],
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src')
    }
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:8000',
        changeOrigin: true
      }
    }
  }
})
