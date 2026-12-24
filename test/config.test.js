import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request as httpRequest } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readConfig } from '../src/config.js';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/security.js';
import { mockWechat } from './fixtures.js';

function request(url, options = {}) {
  return new Promise((resolve, reject) => {
    const req = httpRequest(url, { method: options.method, headers: options.headers }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, headers: new Headers(res.headers), json: async () => JSON.parse(Buffer.concat(chunks)) }));
    });
    req.on('error', reject);
    req.end(options.body);
  });
}

test('production rejects missing or non-public deployment settings before creating data', () => {
  const root = mkdtempSync(join(tmpdir(), 'wechat-publisher-config-'));
  const valid = { PUBLIC_BASE_URL: 'https://publish.example.com', EGRESS_IPS: '8.8.4.4' };
  const cases = [
    ...['', 'http://publish.example.com', 'http://127.0.0.1:4210', 'https://127.0.0.1', 'https://127.1',
      'https://localhost', 'https://localhost.', 'https://app.localhost', 'https://server.local',
      'https://server.internal', 'https://server.home.arpa', 'https://192.168.1.10', 'https://10.1.2.3',
      'https://[::1]', 'https://[fd00::1]', 'https://0.0.0.0', 'https://203.0.113.10',
      'https://publish.example.com/path', 'https://publish.example.com?x=1', 'https://user:pass@publish.example.com']
      .map(PUBLIC_BASE_URL => ({ PUBLIC_BASE_URL })),
    ...['', '127.0.0.1', '192.168.1.10', '10.0.0.1', '203.0.113.10', '8.8.4.4,127.0.0.1',
      '2001:4860:4860::8888', 'example.com'].map(EGRESS_IPS => ({ EGRESS_IPS }))
  ];
  for (const [index, values] of cases.entries()) {
    const dataDir = join(root, String(index));
    assert.throws(() => readConfig({ ...valid, ...values, DATA_DIR: dataDir }), /PUBLIC_BASE_URL|EGRESS_IPS/);
    assert.equal(existsSync(dataDir), false);
  }
});

test('production keeps the internal loopback listener separate from public HTTPS and IPv4 egress', () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'wechat-publisher-public-config-'));
  const config = readConfig({ DATA_DIR: dataDir, PUBLIC_BASE_URL: 'https://publish.example.com', EGRESS_IPS: '8.8.4.4, 1.1.1.1', TRUST_PROXY: '1' });
  assert.equal(config.host, '127.0.0.1');
  assert.equal(config.publicUrl, 'https://publish.example.com');
  assert.equal(config.local, false);
  assert.equal(config.trustProxy, 'loopback');
  assert.deepEqual(config.egressIps, ['8.8.4.4', '1.1.1.1']);
  assert.ok(existsSync(join(dataDir, 'master.key')));
});

test('production HTTP entry enforces HTTPS and returns public MCP and whitelist configuration behind a simulated local proxy', async t => {
  const config = readConfig({ DATA_DIR: mkdtempSync(join(tmpdir(), 'wechat-publisher-public-http-')), PUBLIC_BASE_URL: 'https://publish.example.com', EGRESS_IPS: '8.8.4.4', TRUST_PROXY: '1' });
  writeFileSync(config.passwordFile, JSON.stringify({ passwordHash: await hashPassword('deployment-test-password') }));
  const upstream = mockWechat();
  const service = createApp(config, { request: upstream.request });
  const listener = service.app.listen(0, '127.0.0.1');
  await new Promise(resolve => listener.once('listening', resolve));
  t.after(async () => { await new Promise(resolve => listener.close(resolve)); service.close(); });
  const base = `http://127.0.0.1:${listener.address().port}`;
  const headers = { Host: 'publish.example.com', 'X-Forwarded-Proto': 'https', 'Content-Type': 'application/json' };
  assert.equal((await request(`${base}/api/session`)).status, 403);
  assert.equal((await request(`${base}/api/session`, { headers: { Host: headers.Host } })).status, 400);
  assert.equal((await request(`${base}/healthz`, { headers: { Host: headers.Host } })).status, 200);
  const healthCommand = JSON.parse(readFileSync(new URL('../compose.yaml', import.meta.url), 'utf8').match(/^\s+test: (\[.+\])$/m)[1]);
  await promisify(execFile)(process.execPath, healthCommand.slice(2), { env: { ...process.env, PORT: String(listener.address().port), PUBLIC_BASE_URL: config.publicUrl } });
  const session = await request(`${base}/api/session`, { headers });
  assert.equal((await session.json()).setupRequired, false);
  const login = await request(`${base}/api/login`, { method: 'POST', headers, body: JSON.stringify({ password: 'deployment-test-password' }) });
  assert.equal(login.status, 200);
  assert.match(login.headers.get('set-cookie'), /; Secure/);
  headers.Cookie = login.headers.get('set-cookie').split(';')[0];
  headers['X-CSRF-Token'] = (await login.json()).csrf;
  const added = await request(`${base}/api/accounts`, { method: 'POST', headers, body: JSON.stringify({ name: '测试公众号', appId: 'wx1111111111111111', appSecret: 'a'.repeat(32) }) });
  assert.equal(added.status, 201);
  const { account } = await added.json();
  const response = await request(`${base}/api/accounts/${account.id}/connection`, { headers });
  assert.equal(response.status, 200);
  const connection = await response.json();
  assert.equal(connection.url, `https://publish.example.com/mcp/${account.id}`);
  assert.deepEqual(connection.egress.ips, ['8.8.4.4']);
  assert.ok(connection.agentInstruction.includes(connection.url));
  assert.equal(connection.agentInstruction.includes('127.0.0.1'), false);
  assert.equal((await request(`${base}/api/setup`, { method: 'POST', headers, body: '{}' })).status, 403);
});

test('first-run administrator setup requires its one-time link, persists across restarts, and supports password changes', async t => {
  const config = readConfig({ DATA_DIR: mkdtempSync(join(tmpdir(), 'wechat-publisher-admin-')), PUBLIC_BASE_URL: 'https://publish.example.com', EGRESS_IPS: '8.8.4.4', TRUST_PROXY: '1' });
  async function start() {
    const service = createApp(config, { request: mockWechat().request });
    const listener = service.app.listen(0, '127.0.0.1');
    await new Promise(resolve => listener.once('listening', resolve));
    let closed = false;
    const stop = async () => { if (closed) return; closed = true; await new Promise(resolve => listener.close(resolve)); service.close(); };
    t.after(stop);
    const base = `http://127.0.0.1:${listener.address().port}`;
    const call = (path, options = {}) => request(base + path, { ...options, headers: { Host: 'publish.example.com', 'X-Forwarded-Proto': 'https', 'Content-Type': 'application/json', ...options.headers } });
    return { service, stop, call };
  }
  let f = await start();
  const setupUrl = new URL(f.service.getSetupUrl());
  assert.equal(setupUrl.origin, config.publicUrl);
  const setupToken = new URLSearchParams(setupUrl.hash.slice(1)).get('setup');
  let session = await (await f.call('/api/session')).json();
  assert.equal(session.setupRequired, true);
  assert.equal(session.setupAllowed, false);
  assert.equal(JSON.stringify(session).includes(setupToken), false);
  const headers = { 'X-Setup-Token': setupToken };
  session = await (await f.call('/api/session', { headers })).json();
  assert.equal(session.setupAllowed, true);
  const body = JSON.stringify({ password: 'my-administrator-password', confirmPassword: 'my-administrator-password' });
  assert.equal((await f.call('/api/setup', { method: 'POST', body })).status, 403);
  assert.equal((await f.call('/api/setup', { method: 'POST', headers: { 'X-Setup-Token': 'invalid' }, body })).status, 403);
  assert.equal((await f.call('/api/setup', { method: 'POST', headers, body: JSON.stringify({ password: 'short', confirmPassword: 'short' }) })).status, 400);
  assert.equal((await f.call('/api/setup', { method: 'POST', headers, body: JSON.stringify({ password: 'my-administrator-password', confirmPassword: 'different' }) })).status, 400);
  assert.equal(existsSync(config.passwordFile), false);
  const setup = await f.call('/api/setup', { method: 'POST', headers, body });
  assert.equal(setup.status, 200);
  assert.match(setup.headers.get('set-cookie'), /; Secure/);
  assert.equal(f.service.getSetupUrl(), null);
  assert.ok(existsSync(config.passwordFile));
  await f.stop();
  f = await start();
  assert.equal(f.service.getSetupUrl(), null);
  session = await (await f.call('/api/session', { headers })).json();
  assert.equal(session.setupRequired, false);
  assert.equal(session.setupAllowed, false);
  assert.equal((await f.call('/api/setup', { method: 'POST', headers, body })).status, 403);
  const login = await f.call('/api/login', { method: 'POST', body: JSON.stringify({ password: 'my-administrator-password' }) });
  assert.equal(login.status, 200);
  const oldSession = { Cookie: login.headers.get('set-cookie').split(';')[0], 'X-CSRF-Token': (await login.json()).csrf };
  const changed = await f.call('/api/password', { method: 'POST', headers: oldSession, body: JSON.stringify({ currentPassword: 'my-administrator-password', password: 'my-new-administrator-password' }) });
  assert.equal(changed.status, 200);
  assert.equal((await f.call('/api/accounts', { headers: oldSession })).status, 401);
  assert.equal((await f.call('/api/login', { method: 'POST', body: JSON.stringify({ password: 'my-administrator-password' }) })).status, 401);
  assert.equal((await f.call('/api/login', { method: 'POST', body: JSON.stringify({ password: 'my-new-administrator-password' }) })).status, 200);
});
