import { defineConfig } from 'vitest/config';

export default defineConfig({
  root: 'apps/composer-gui',
  server: { proxy: {
    '/preview-api': {
      target: `http://127.0.0.1:${process.env.PREVIEW_API_PORT ?? 18000}`,
      rewrite: path => path.replace(/^\/preview-api/, ''),
    },
    // D180: the case store service stays loopback-only; the screen reaches it same-origin through this path.
    '/case-store-api': {
      target: `http://127.0.0.1:${process.env.CASE_STORE_PORT ?? 18788}`,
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
