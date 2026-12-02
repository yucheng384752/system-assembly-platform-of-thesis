// @vitest-environment node
import type { IncomingMessage, ServerResponse } from 'node:http';
import { expect, test, vi } from 'vitest';

// 啟動腳本沿用已在執行的 dev server 時，要把缺少的案例庫啟動在「這個 dev server 的代理實際指向的埠」。
// 代理的埠在 dev server 啟動時就固定，所以 /__composer-instance 回報的埠必須與代理目標一致，否則腳本會把案例庫啟動在畫面連不到的埠。
type Handler = (req: IncomingMessage, res: ServerResponse) => void;

async function loadConfig(port: string | undefined) {
  vi.resetModules();
  vi.stubEnv('CASE_STORE_PORT', port);
  const config = (await import('../../../vite.config')).default as {
    plugins: { name: string; configureServer: (server: { middlewares: { use: (path: string, handler: Handler) => void } }) => void }[];
    server: { proxy: Record<string, { target: string }> };
  };
  let handler: Handler | undefined;
  let mounted = '';
  config.plugins.find(plugin => plugin.name === 'composer-instance')!.configureServer({ middlewares: { use: (path, h) => { mounted = path; handler = h; } } });
  let body = '';
  handler!({} as IncomingMessage, { setHeader() {}, end(text: string) { body = text; } } as unknown as ServerResponse);
  vi.unstubAllEnvs();
  return { mounted, reported: JSON.parse(body) as { workspace: string; caseStorePort: number }, target: config.server.proxy['/case-store-api'].target };
}

test('the instance endpoint reports the case store port that the proxy really uses', async () => {
  const custom = await loadConfig('18891');
  expect(custom.mounted).toBe('/__composer-instance');
  expect(custom.reported.caseStorePort).toBe(18891);
  expect(custom.target).toBe('http://127.0.0.1:18891');
  expect(custom.reported.workspace).toBeTruthy();

  const fallback = await loadConfig(undefined);
  expect(fallback.reported.caseStorePort).toBe(18788);
  expect(fallback.target).toBe('http://127.0.0.1:18788');
});
