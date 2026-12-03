import { defineConfig, type Connect, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { cpSync, createReadStream, existsSync, statSync } from 'node:fs'
import { extname, resolve } from 'path'
import { fileURLToPath } from 'node:url'

/**
 * Vditor 运行时资源（Lute / Mermaid / 图标 / 高亮 / 内容主题等）以
 * `cdn: '/vditor'` 从 `/vditor/dist/**` 加载，而 npm 包内资源不会自动进入 Vite 产物。
 *
 * 约定：**唯一来源是 `node_modules/vditor/dist`**（版本由 package-lock 锁定）。
 * 仓库中不保存、也不依赖 `public/vditor`，避免不同主机上出现
 * 「资源缺失 / 版本漂移」导致的前端白屏或编辑器渲染失败。
 *
 * - 开发：中间件直接从 node_modules/vditor/dist 提供 `/vditor/dist/**`
 * - 构建：复制到 `dist/vditor/dist`，随后由 nginx 静态托管
 * - 启动/构建前校验关键文件，缺失时直接报错，而不是产出白屏产物
 */
const ROOT = fileURLToPath(new URL('.', import.meta.url))
const VEDITOR_DIST = resolve(ROOT, 'node_modules/vditor/dist')
const OUT_DIR = resolve(ROOT, 'dist')

const MIME: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
}

/** 关键运行时文件：缺任意一个都会导致预览/编辑不可用或主题样式缺失 */
const REQUIRED_ASSETS = [
  'js/lute/lute.min.js',
  'js/mermaid/mermaid.min.js',
  'js/icons/ant.js',
  'index.css',
  'css/content-theme/light.css',
]

/** 校验 npm 依赖中的 Vditor 运行时资源是否完整 */
function assertVditorAssets(): void {
  if (!existsSync(VEDITOR_DIST)) {
    throw new Error(
      '[linkmind-vditor-assets] 未找到 node_modules/vditor/dist，请先执行 `npm ci` 安装前端依赖。',
    )
  }
  const missing = REQUIRED_ASSETS.filter((rel) => !existsSync(resolve(VEDITOR_DIST, rel)))
  if (missing.length > 0) {
    throw new Error(
      `[linkmind-vditor-assets] Vditor 运行时资源不完整，缺少：${missing.join('、')}。` +
        '请删除 node_modules/vditor 后重新执行 `npm ci`。',
    )
  }
}

/** 开发/预览服务器：把 /vditor/dist/** 映射到 npm 包内的运行时资源 */
function serveVditorAssets(server: { middlewares: Connect.Server }): void {
  const handler: Connect.NextHandleFunction = (req, res, next) => {
    let pathname = '/'
    try {
      pathname = decodeURIComponent((req.url || '/').split('?')[0])
    } catch {
      res.statusCode = 400
      res.end('Bad Request')
      return
    }
    const file = resolve(VEDITOR_DIST, `.${pathname}`)
    // 防目录穿越：只允许读取 VEDITOR_DIST 内的普通文件
    if (!file.startsWith(VEDITOR_DIST + '/') || !existsSync(file) || !statSync(file).isFile()) {
      next()
      return
    }
    res.setHeader('Content-Type', MIME[extname(file)] || 'application/octet-stream')
    res.setHeader('Cache-Control', 'no-cache')
    createReadStream(file).pipe(res)
  }
  server.middlewares.use('/vditor/dist', handler)
}

function vditorAssets(): Plugin {
  return {
    name: 'linkmind-vditor-assets',
    buildStart() {
      assertVditorAssets()
    },
    configureServer(server) {
      serveVditorAssets(server)
    },
    configurePreviewServer(server) {
      serveVditorAssets(server)
    },
    closeBundle() {
      assertVditorAssets()
      cpSync(VEDITOR_DIST, resolve(OUT_DIR, 'vditor/dist'), { recursive: true })
    },
  }
}

export default defineConfig({
  plugins: [react(), vditorAssets()],
  resolve: {
    alias: {
      '@': resolve(ROOT, 'src'),
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:8000',
        changeOrigin: true,
      },
    },
  },
})
