import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  main: {
    // db-worker 是 worker_threads 入口，必须作为独立产物输出（db-client 按文件名加载）
    build: {
      // electron-kit 是 TS 源码包：打进主进程 bundle（rollup 可消化 TS），
      // 否则打包后 node_modules 下的 .ts 被 Node 拒绝类型剥离，运行即崩
      externalizeDeps: { exclude: ['@holdwell/electron-kit'] },
      rollupOptions: {
        input: {
          index: resolve('src/main/index.ts'),
          'db-worker': resolve('src/main/db-worker.ts')
        }
      }
    }
  },
  preload: {},
  renderer: {
    resolve: {
      alias: {
        '@': resolve('src/renderer/src')
      }
    },
    // 多窗口：每个窗口一个 html 入口（主窗口 index.html、设置窗口 settings.html）
    build: {
      rollupOptions: {
        input: {
          index: resolve('src/renderer/index.html'),
          settings: resolve('src/renderer/settings.html')
        }
      }
    },
    plugins: [react(), tailwindcss()]
  }
})
