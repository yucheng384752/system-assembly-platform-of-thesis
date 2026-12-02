import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// The checkout this dev server runs from. scripts/start.ps1 reads it from /__composer-instance and reuses a running
// server only when it is the same checkout, so a second worktree never silently opens the first one's code.
const workspace = path.dirname(fileURLToPath(import.meta.url));
// /case-store-api 代理指向的案例庫連接埠，dev server 啟動時就固定。/__composer-instance 一併回報，
// start.ps1 沿用這個 dev server 時才能把缺少的案例庫啟動在代理實際指向的埠上。
const caseStorePort = Number(process.env.CASE_STORE_PORT ?? 18788);

export default defineConfig({
  root: 'apps/composer-gui',
  plugins: [{
    name: 'composer-instance',
    configureServer(server) {
      server.middlewares.use('/__composer-instance', (_req, res) => {
        res.setHeader('content-type', 'application/json; charset=utf-8');
        res.setHeader('cache-control', 'no-store');
        res.end(JSON.stringify({ workspace, caseStorePort }));
      });
    },
  }],
  server: { proxy: {
    '/preview-api': {
      target: `http://127.0.0.1:${process.env.PREVIEW_API_PORT ?? 18000}`,
      rewrite: path => path.replace(/^\/preview-api/, ''),
    },
    // D180: the case store service stays loopback-only; the screen reaches it same-origin through this path.
    '/case-store-api': {
      target: `http://127.0.0.1:${caseStorePort}`,
      rewrite: path => path.replace(/^\/case-store-api/, ''),
    },
  } },
  // The default number of workers (close to one per processor) makes the screen tests wait for each other: measured
  // on 20 processors, the slowest tests ran four times longer than alone and passed the 5 second limit, and the
  // whole run took longer than with 8.
  test: { setupFiles: ['./src/testCanvas.ts'], maxWorkers: '40%' },
  build: { outDir: '../../dist', emptyOutDir: true, rollupOptions: { input: {
    main: 'apps/composer-gui/index.html',
    aovCanvas: 'apps/composer-gui/aov-canvas.html',
  } } },
});
