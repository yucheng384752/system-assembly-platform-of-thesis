// 產出系統轉接層的測試：對一個假的伺服器（只模擬用得到的幾個入口）確認
// 身分怎麼帶、欄位怎麼翻、以及「不改寫狀態碼、不補造結果」。
// 執行：node --test tools/thesis-s4/tests/generated-adapter.test.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { createGeneratedDriver } from '../adapters/generated.mjs';
import { createSourceDriver } from '../adapters/source.mjs';

const ROLE_ID = { admin: 'r-admin', manager: 'r-manager', operator: 'r-operator', audit: 'r-audit' };
const ENTRIES = ['forms.read', 'entry_permission.user_manage', 'logs.read'];

/** 假的產出系統：記下每個請求；handlers 可以覆寫個別入口的回應（回傳 [狀態碼, 內容]）。 */
async function fakeSystem(handlers = {}) {
  const requests = [];
  const users = new Map(); // username → { id, password, role_id, must_change, token }
  const roles = new Map(Object.entries(ROLE_ID).map(([name, id]) => [id, { id, name }]));
  const grants = new Map();
  let serial = 0;
  users.set('admin', { id: 'u-admin', password: 'installation-password', role_id: ROLE_ID.admin, must_change: true, token: null });
  const byToken = (request) => {
    const token = (request.headers.authorization ?? '').replace(/^Bearer /, '');
    return [...users.entries()].find(([, user]) => token && user.token === token) ?? null;
  };
  const builtin = {
    'POST /api/auth/login': (request, body) => {
      const user = users.get(body.username);
      if (!user || user.password !== body.password) return [401, { detail: 'Invalid credentials' }];
      user.token = `token-${(serial += 1)}`;
      return [200, { access_token: user.token, must_change_password: user.must_change, user: { id: user.id, role_id: user.role_id } }];
    },
    'POST /api/auth/change-password': (request, body) => {
      const found = byToken(request);
      if (!found) return [401, { detail: 'Unauthorized' }];
      const [, user] = found;
      if (user.password !== body.current_password) return [401, { detail: 'Invalid password change' }];
      user.password = body.new_password;
      user.must_change = false;
      user.token = `token-${(serial += 1)}`;
      return [200, { id: user.id, access_token: user.token }];
    },
    'GET /api/auth/me': (request) => {
      const found = byToken(request);
      return found ? [200, { id: found[1].id, username: found[0], role_id: found[1].role_id }] : [401, { detail: 'Unauthorized' }];
    },
    'GET /api/roles': () => [200, [...roles.values()]],
    'POST /api/roles': (request, body) => {
      const role = { id: `r-${body.name}`, name: body.name, all_scopes: body.all_scopes };
      roles.set(role.id, role);
      return [201, role];
    },
    'GET /api/entry-points': () => [200, { format: 'x', entryPoints: ENTRIES.map((key) => ({ key })) }],
    'POST /api/users': (request, body) => {
      const user = { id: `u-${body.username}`, password: body.password, role_id: body.role_id, must_change: true, token: null };
      users.set(body.username, user);
      return [201, { id: user.id, username: body.username, role_id: body.role_id }];
    },
    'GET /api/users': () => [200, [...users.entries()].map(([username, user]) => ({ username, role_id: user.role_id, is_active: true }))],
  };
  const server = http.createServer((request, response) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      const url = new URL(request.url, 'http://x');
      let body = null;
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null'); } catch { body = null; }
      const key = `${request.method} ${url.pathname}`;
      requests.push({ key, method: request.method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: request.headers, body });
      const grant = /^PUT \/api\/roles\/([^/]+)\/entry-points$/.exec(key);
      let answer;
      if (handlers[key]) answer = handlers[key](request, body, { users });
      else if (grant) { grants.set(grant[1], body.entries); answer = [200, roles.get(grant[1])]; }
      else if (builtin[key]) answer = builtin[key](request, body);
      else answer = [404, { detail: 'Not Found' }];
      response.writeHead(answer[0], { 'content-type': 'application/json' });
      response.end(JSON.stringify(answer[1]));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const driver = createGeneratedDriver({ baseUrl, adminPassword: 'installation-password' });
  return { driver, requests, users, roles, grants, close: () => new Promise((resolve) => server.close(resolve)) };
}

const last = (system, key) => system.requests.filter((request) => request.key === key).at(-1);
const tokenOf = (system, username) => `Bearer ${system.users.get(username).token}`;

test('提供的操作與來源系統的轉接層完全相同', () => {
  const source = createSourceDriver({ baseUrl: 'http://127.0.0.1:1', adminKey: 'stub' }).operations;
  const generated = createGeneratedDriver({ baseUrl: 'http://127.0.0.1:1', adminPassword: 'stub' }).operations;
  assert.deepEqual([...generated].sort(), [...source].sort());
});

test('沒有管理員密碼時不啟動', () => {
  assert.throws(() => createGeneratedDriver({ baseUrl: 'http://127.0.0.1:1' }), /S4_ADMIN_PASSWORD/);
});

test('setup：管理員先改掉安裝密碼，建立兩個角色與四個帳號，每個帳號都改過第一次密碼', async () => {
  const system = await fakeSystem();
  try {
    await system.driver.setup();
    assert.equal(system.users.get('admin').must_change, false);
    assert.notEqual(system.users.get('admin').password, 'installation-password');
    // 系統管理者拿到入口目錄的每一個入口、不受資料範圍限制；帳號管理者只有使用者管理。
    assert.deepEqual(system.grants.get('r-system_admin'), Object.fromEntries(ENTRIES.map((key) => [key, true])));
    assert.equal(system.roles.get('r-system_admin').all_scopes, true);
    assert.deepEqual(system.grants.get('r-account_admin'), { 'entry_permission.user_manage': true });
    assert.equal(system.roles.get('r-account_admin').all_scopes, false);
    const roleOf = (username) => system.roles.get(system.users.get(username).role_id).name;
    assert.deepEqual(
      ['s4_user', 's4_manager', 's4_sysadmin', 's4_acctadmin'].map(roleOf),
      ['operator', 'manager', 'system_admin', 'account_admin'],
    );
    for (const username of ['s4_user', 's4_manager', 's4_sysadmin', 's4_acctadmin']) {
      assert.equal(system.users.get(username).must_change, false, username);
    }
  } finally { await system.close(); }
});

test('身分的帶法：四種身分各用自己帳號的權杖，未登入不帶；指定帳號用該帳號的權杖', async () => {
  const system = await fakeSystem();
  try {
    await system.driver.setup();
    await system.driver.provision('s4_extra', 'user');
    const expected = { user: 's4_user', manager: 's4_manager', keyAndAccount: 's4_sysadmin', keyOnly: 's4_acctadmin' };
    for (const [role, username] of Object.entries(expected)) {
      await system.driver.call(role, 'whoami');
      assert.equal(last(system, 'GET /api/auth/me').headers.authorization, tokenOf(system, username), role);
    }
    await system.driver.call('anonymous', 'whoami');
    assert.equal(last(system, 'GET /api/auth/me').headers.authorization, undefined);
    await system.driver.call({ account: 's4_extra' }, 'whoami');
    assert.equal(last(system, 'GET /api/auth/me').headers.authorization, tokenOf(system, 's4_extra'));
    // 管理者金鑰的標頭只出現在「解鎖管理者頁籤」，其他請求都不帶。
    assert.equal(system.requests.some((request) => 'x-admin-api-key' in request.headers), false);
  } finally { await system.close(); }
});

test('whoami 的 isAdmin 只在內建管理員角色時為真（轉接層推得的值，待 user 核定）', async () => {
  // 假系統把每個登入者都答成內建管理員角色：isAdmin 是由角色推出來的，不是由情境的身分名稱。
  const system = await fakeSystem({ 'GET /api/auth/me': () => [200, { id: 'u-x', username: 'x', role_id: ROLE_ID.admin }] });
  try {
    await system.driver.setup();
    assert.equal((await system.driver.call('user', 'whoami')).obs.isAdmin, true);
  } finally { await system.close(); }
});

test('whoami 與使用者清單把角色識別碼翻成比對用的名稱；不是內建管理員就不是 isAdmin', async () => {
  const system = await fakeSystem();
  try {
    await system.driver.setup();
    assert.deepEqual((await system.driver.call('user', 'whoami')).obs, { status: 200, role: 'user', isAdmin: false });
    assert.deepEqual((await system.driver.call('manager', 'whoami')).obs, { status: 200, role: 'manager', isAdmin: false });
    // 自訂角色沒有來源的對應名稱：原樣回報，不假裝成來源的角色。
    assert.equal((await system.driver.call('keyAndAccount', 'whoami')).obs.role, 'system_admin');
    assert.deepEqual((await system.driver.call('anonymous', 'whoami')).obs, { status: 401, role: null, isAdmin: null });
    const listed = (await system.driver.call('manager', 'listUsers')).obs;
    assert.deepEqual(listed.users.find((user) => user.username === 's4_user'), { username: 's4_user', role: 'user', active: true });
    assert.equal(listed.users.find((user) => user.username === 'admin').role, 'admin');
  } finally { await system.close(); }
});

test('改密碼：成功是 200（不改寫成來源的 204），之後用新權杖；失敗照實回報', async () => {
  const system = await fakeSystem();
  try {
    await system.driver.setup();
    const before = system.users.get('s4_user').token;
    assert.deepEqual((await system.driver.call('user', 'changePassword', {})).obs, { status: 200 });
    assert.notEqual(system.users.get('s4_user').token, before);
    await system.driver.call('user', 'whoami');
    assert.equal(last(system, 'GET /api/auth/me').headers.authorization, tokenOf(system, 's4_user'));
    assert.deepEqual((await system.driver.call('user', 'changePassword', { oldPassword: 'wrong' })).obs, { status: 401 });
    assert.deepEqual((await system.driver.call('anonymous', 'changePassword', {})).obs, { status: 401 });
    // 改過之後登入用的是新密碼。
    assert.deepEqual((await system.driver.call('anonymous', 'login', { account: 's4_user' })).obs, { status: 200 });
  } finally { await system.close(); }
});

test('欄位的翻譯：原因代碼、修改紀錄、稽核事件、使用者', async () => {
  const system = await fakeSystem({
    'POST /api/edit/reasons': () => [201, { id: 'reason-1', code: 'S4', label: 'x' }],
    'PATCH /api/edit/reasons/reason-1': (request, body) => [200, { id: 'reason-1', code: 'S4', label: body.label }],
    'GET /api/edit/reasons': () => [200, [{ id: 'reason-1', code: 'S4_REASON' }, { id: 'reason-0', code: 'A' }]],
    'GET /api/v2/query/records': () => [200, { records: [{ id: 'record-9' }] }],
    'PATCH /api/edit/records/P1/record-9': () => [404, { detail: "Form 'P1' not found" }],
    'GET /api/audit/events': (request) => [200, { total: 1, items: request.url.includes('records.edit') ? [{ id: 'e' }] : [] }],
    'PATCH /api/users/u-s4_user': () => [200, { id: 'u-s4_user' }],
    'POST /api/users/u-s4_user/reset-password': () => [200, { id: 'u-s4_user' }],
  });
  try {
    await system.driver.setup();
    const created = await system.driver.call('manager', 'createReason', { code: 'S4', description: '說明' });
    assert.deepEqual([created.obs, created.ref], [{ status: 201 }, 'reason-1']);
    assert.deepEqual(last(system, 'POST /api/edit/reasons').body, { code: 'S4', label: '說明' });
    assert.deepEqual((await system.driver.call('manager', 'updateReason', { reason: 'reason-1', description: '改過' })).obs, { status: 200, description: '改過' });
    assert.deepEqual((await system.driver.call('user', 'listReasons')).obs, { status: 200, codes: ['A', 'S4_REASON'] });

    // 修改紀錄：原因文字當作代碼去查識別碼；系統回 404 就回報 404，不補批號與欄位。
    const edit = await system.driver.call('user', 'editRecord', { type: 'P1', lot: '9901011_01', updates: { note: 'x' }, reasonText: 'S4_REASON' });
    assert.deepEqual(edit.obs, { status: 404, lot: null, extras: {} });
    assert.deepEqual(last(system, 'PATCH /api/edit/records/P1/record-9').body, { reason_id: 'reason-1', changes: { note: 'x' } });
    // 查詢紀錄用代查的身分（預設 manager），送修改用原本的身分。
    assert.equal(last(system, 'GET /api/v2/query/records').headers.authorization, tokenOf(system, 's4_manager'));
    assert.equal(last(system, 'PATCH /api/edit/records/P1/record-9').headers.authorization, tokenOf(system, 's4_user'));

    assert.deepEqual((await system.driver.call('user', 'auditRecorded', { kind: 'recordEdit' })).obs, { status: 200, recorded: true });
    assert.equal(last(system, 'GET /api/audit/events').query.action, 'records.edit');
    assert.deepEqual((await system.driver.call('user', 'auditRecorded', { kind: 'passwordChange' })).obs, { status: 200, recorded: false });

    // 來源的「刪除」是停用：對到產出系統的停用；角色以識別碼送出。
    assert.deepEqual((await system.driver.call('manager', 'deleteUser', { username: 's4_user' })).obs, { status: 200 });
    assert.deepEqual(last(system, 'PATCH /api/users/u-s4_user').body, { is_active: false });
    await system.driver.call('manager', 'updateUser', { username: 's4_user', changes: { role: 'manager' } });
    assert.deepEqual(last(system, 'PATCH /api/users/u-s4_user').body, { role_id: ROLE_ID.manager });
    await system.driver.call('manager', 'createUser', { username: 's4_made' });
    assert.equal(last(system, 'POST /api/users').body.role_id, ROLE_ID.operator);
    // 由情境建立的帳號沒有被代改密碼：照實留在必須改密碼的狀態。
    assert.equal(system.users.get('s4_made').must_change, true);
  } finally { await system.close(); }
});

test('不改寫狀態碼：伺服器錯誤、沒有的入口、被拒絕，都照收到的回報', async () => {
  const system = await fakeSystem({
    'GET /api/v2/query/lots/suggestions': () => [500, 'Internal Server Error'],
    'GET /api/audit/events': () => [403, { detail: 'system-admin only' }],
    'GET /api/auth/bootstrap-status': () => [401, { detail: 'Machine API key authentication is unavailable' }],
    'POST /api/v2/analytics/analyze': () => [500, { detail: 'Analytics inputs not found' }],
  });
  try {
    await system.driver.setup();
    assert.deepEqual((await system.driver.call('user', 'suggestLots', { term: '99' })).obs, { status: 500, lots: [] });
    assert.deepEqual((await system.driver.call('user', 'auditRecorded', { kind: 'importCommit' })).obs, { status: 403, recorded: null });
    assert.deepEqual((await system.driver.call('user', 'analyze', { stations: ['P2'] })).obs, { status: 500, result: null });
    // 產出系統沒有的入口：回報實際收到的整數狀態碼。
    for (const key of ['valid', 'invalid']) {
      const unlock = (await system.driver.call('anonymous', 'unlockAdmin', { key })).obs;
      assert.deepEqual(unlock, { status: 401 });
    }
    assert.equal(last(system, 'GET /api/auth/bootstrap-status').headers.authorization, undefined);
    assert.deepEqual((await system.driver.call('user', 'initReasons')).obs, { status: 404, codes: [] });
    assert.deepEqual((await system.driver.call('user', 'externalEndpoints', { group: 'X2' })).obs, { statuses: [404, 404] });
    const stations = (await system.driver.call('user', 'readStations', { code: 'P1' })).obs;
    assert.deepEqual([stations.list, stations.codes, stations.schema], [404, [], 404]);
    const written = (await system.driver.call('keyAndAccount', 'writeStations', { code: 'S4F' })).obs.steps;
    assert.equal(Object.keys(written).length, 15);
    assert.deepEqual([...new Set(Object.values(written))], [404]);
  } finally { await system.close(); }
});

test('查不到要修改的紀錄時是執行錯誤，不送出編造的識別碼', async () => {
  const system = await fakeSystem({ 'GET /api/v2/query/records': () => [200, { records: [] }] });
  try {
    await system.driver.setup();
    await assert.rejects(system.driver.call('user', 'editRecord', { type: 'P1', lot: '9901011_01', updates: { a: 1 } }), /找不到 P1 批號/);
    assert.equal(system.requests.some((request) => request.key.startsWith('PATCH /api/edit/records')), false);
  } finally { await system.close(); }
});

test('連不到系統時丟錯（情境會記為執行錯誤），不回報編出來的狀態碼', async () => {
  const system = await fakeSystem();
  await system.driver.setup();
  await system.close();
  await assert.rejects(system.driver.call('anonymous', 'unlockAdmin', { key: 'valid' }), /連線失敗/);
});
