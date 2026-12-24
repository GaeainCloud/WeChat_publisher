import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { AppError, hashPassword, checkPassword, isPublicIp, opaque } from './security.js';
import { createStore } from './store.js';
import { Wechat } from './wechat.js';
import { createDraftService } from './drafts.js';
import { mountMcp } from './mcp.js';
import { serviceRequest } from './network.js';

const passwordSchema = z.string().min(12, '管理员密码至少 12 个字符').max(256);
const credentialSchema = z.object({ name: z.string().trim().max(60).optional(), appId: z.string().regex(/^wx[a-zA-Z0-9]{16}$/), appSecret: z.string().regex(/^[a-zA-Z0-9]{32}$/) }).strict();
const redactAccount = row => ({ id: row.id, name: row.name, appId: row.app_id, enabled: Boolean(row.enabled), status: row.status, statusMessage: row.status_message, observedIp: row.observed_ip, checkedAt: row.checked_at, createdAt: row.created_at });

export function createApp(config, dependencies = {}) {
  const requireHttps = !config.local && new URL(config.publicUrl).protocol === 'https:';
  const cookieOptions = { httpOnly: true, sameSite: 'strict', secure: requireHttps, path: '/' };
  const store = dependencies.store || createStore(config);
  const wechat = dependencies.wechat || new Wechat(store, dependencies.request);
  const drafts = createDraftService(store, wechat);
  let passwordHash = existsSync(config.passwordFile) ? JSON.parse(readFileSync(config.passwordFile, 'utf8')).passwordHash : null;
  let setupToken = passwordHash ? null : opaque();
  const setupAllowed = req => {
    const supplied = req.headers['x-setup-token'];
    return !passwordHash && setupToken && typeof supplied === 'string' && Buffer.byteLength(supplied) === Buffer.byteLength(setupToken)
      && timingSafeEqual(Buffer.from(supplied), Buffer.from(setupToken));
  };
  let detectedIp = null, detectedAt = null;
  const egress = () => ({ ips: config.egressIps.length ? config.egressIps : detectedIp ? [detectedIp] : [], source: config.egressIps.length ? 'configured' : 'observed', detectedIp, detectedAt });
  const savePassword = async password => {
    const nextHash = await hashPassword(password);
    const temp = `${config.passwordFile}.tmp`;
    writeFileSync(temp, JSON.stringify({ passwordHash: nextHash }), { mode: 0o600 });
    renameSync(temp, config.passwordFile); passwordHash = nextHash;
  };
  const app = express();
  app.disable('x-powered-by'); app.set('trust proxy', config.trustProxy);
  const validOrigins = new Set([config.publicUrl]);
  if (config.local) { validOrigins.add(`http://localhost:${config.port}`); validOrigins.add(`http://127.0.0.1:${config.port}`); }
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    const host = req.headers.host;
    if (![...validOrigins].some(value => new URL(value).host === host) || origin && !validOrigins.has(origin)) return res.status(403).json({ error: '来源或访问地址不允许' });
    if (requireHttps && !req.secure && req.path !== '/healthz') return res.status(400).json({ error: '此服务配置为 HTTPS，请使用配置的访问地址' });
    res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" });
    if (requireHttps && req.secure) res.set('Strict-Transport-Security', 'max-age=31536000');
    if (req.path.startsWith('/api') || req.path.startsWith('/mcp')) res.set('Cache-Control', 'no-store');
    next();
  });
  const limit = (max, windowMs) => rateLimit({ windowMs, limit: max, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: '请求过于频繁，请稍后再试' } });
  app.use('/api', limit(200, 60_000));
  app.use('/mcp', limit(100, 60_000));
  app.use(express.json({ limit: '16mb' }));
  app.get('/healthz', (_req, res) => res.json({ status: 'ok', version: '0.1.1' }));
  const getSessionToken = req => req.headers.cookie?.split(';').map(v => v.trim()).find(v => v.startsWith('draft_session='))?.slice('draft_session='.length);
  const establish = res => {
    const session = store.newSession();
    res.cookie('draft_session', session.token, { ...cookieOptions, maxAge: 12 * 60 * 60 * 1000 });
    return session;
  };
  app.get('/api/session', (req, res) => {
    const session = store.session(getSessionToken(req));
    res.json({ authenticated: Boolean(session), setupRequired: !passwordHash, setupAllowed: Boolean(setupAllowed(req)), csrf: session?.csrf || null });
  });
  app.post('/api/setup', limit(5, 60_000), async (req, res) => {
    if (!setupAllowed(req)) throw new AppError('请使用首次启动日志中的初始化链接；已有管理员密码时不能重复初始化', 403);
    const password = passwordSchema.parse(req.body.password);
    if (req.body.confirmPassword !== password) throw new AppError('两次输入的管理员密码不一致');
    // Reserve the one-time setup slot before the asynchronous password derivation.
    passwordHash = 'setup-in-progress';
    try { await savePassword(password); } catch (error) { passwordHash = null; throw error; }
    setupToken = null;
    const session = establish(res); res.json({ ok: true, csrf: session.csrf });
  });
  app.post('/api/login', limit(6, 60_000), async (req, res) => {
    const password = z.string().max(256).parse(req.body.password);
    if (!passwordHash || passwordHash === 'setup-in-progress' || !await checkPassword(password, passwordHash)) throw new AppError('管理员密码不正确', 401);
    const session = establish(res); res.json({ ok: true, csrf: session.csrf });
  });
  app.use('/api', (req, res, next) => {
    const session = store.session(getSessionToken(req));
    if (!session) return res.status(401).json({ error: '请先登录' });
    if (!['GET', 'HEAD'].includes(req.method) && req.headers['x-csrf-token'] !== session.csrf) return res.status(403).json({ error: '页面会话已失效，请刷新后重试' });
    next();
  });
  app.post('/api/logout', (req, res) => { store.logout(getSessionToken(req)); res.clearCookie('draft_session', cookieOptions); res.json({ ok: true }); });
  app.post('/api/password', async (req, res) => {
    if (!await checkPassword(z.string().max(256).parse(req.body.currentPassword), passwordHash)) throw new AppError('当前管理员密码不正确');
    await savePassword(passwordSchema.parse(req.body.password));
    store.db.prepare('DELETE FROM sessions').run();
    res.json({ ok: true, csrf: establish(res).csrf });
  });
  app.get('/api/system', (_req, res) => res.json({ publicUrl: config.publicUrl, local: config.local, egress: egress(), version: '0.1.1' }));
  app.post('/api/egress/check', limit(6, 60_000), async (_req, res) => {
    let ip;
    for (const url of ['https://api.ipify.org?format=json', 'https://myip.ipip.net']) {
      try {
        const response = await (dependencies.egressRequest || serviceRequest)(url, { maxBytes: 1024, timeoutMs: 5000 });
        if (response.status !== 200) continue;
        const body = response.body.toString();
        const candidate = url.includes('ipify.org') ? JSON.parse(body).ip : /当前 IP[：:]\s*(\d{1,3}(?:\.\d{1,3}){3})/.exec(body)?.[1];
        if (isPublicIp(candidate)) { ip = candidate; break; }
      } catch {}
    }
    if (!ip) throw new AppError('暂时无法检测出口 IP，请重试', 502);
    detectedIp = ip; detectedAt = new Date().toISOString();
    res.json(egress());
  });
  app.get('/api/accounts', (_req, res) => res.json({ accounts: store.listAccounts().map(redactAccount) }));
  app.post('/api/accounts', (req, res) => {
    const data = credentialSchema.parse(req.body);
    if (store.listAccounts().some(a => a.app_id === data.appId)) throw new AppError('这个 AppID 已经添加，请在已有服务中更新密钥', 409);
    res.status(201).json({ account: redactAccount(store.addAccount(data)) });
  });
  app.param('accountId', (req, _res, next, id) => {
    req.account = store.account(id);
    if (!req.account) return next(new AppError('公众号接入不存在', 404));
    next();
  });
  app.patch('/api/accounts/:accountId', (req, res) => {
    const data = z.object({ name: z.string().trim().min(1).max(60).optional(), appSecret: z.string().regex(/^[a-zA-Z0-9]{32}$/).optional(), enabled: z.boolean().optional() }).strict().parse(req.body);
    const account = store.editAccount(req.account.id, data);
    if (data.appSecret) wechat.invalidate(account.id);
    res.json({ account: redactAccount(account) });
  });
  app.post('/api/accounts/:accountId/check', async (req, res) => res.json(await wechat.check(req.account)));
  const connection = row => {
    const entry = { type: 'http', url: `${config.publicUrl}/mcp/${row.id}`, headers: { Authorization: `Bearer ${store.token(row)}` } };
    const name = `wechat-${row.app_id.slice(2)}`;
    const agentInstruction = `请将以下远程 MCP 服务加入你的工具配置并启用：名称 ${name}，接入方式 Streamable HTTP，地址 ${entry.url}，请求头 Authorization: ${entry.headers.Authorization}；保存后连接并核对工具列表，告诉我配置结果。`;
    return { url: entry.url, token: store.token(row), config: { mcpServers: { [name]: entry } }, agentInstruction, egress: egress() };
  };
  app.get('/api/accounts/:accountId/connection', (req, res) => res.json(connection(req.account)));
  app.post('/api/accounts/:accountId/rotate', (req, res) => { store.rotateToken(req.account.id); res.json(connection(store.account(req.account.id))); });
  app.get('/api/deliveries', (_req, res) => res.json({ deliveries: store.deliveries().map(({ result_json, payload_hash, ...row }) => row) }));
  mountMcp(app, { store, wechat, drafts, egress, limiter: limit(100, 60_000) });
  app.use(express.static(fileURLToPath(new URL('../public/', import.meta.url)), { index: 'index.html' }));
  app.use((error, _req, res, _next) => {
    if (res.headersSent) return;
    const status = error instanceof AppError ? error.status : error instanceof z.ZodError ? 400 : error.type === 'entity.too.large' ? 413 : error instanceof SyntaxError ? 400 : 500;
    res.status(status).json({ error: error instanceof AppError ? error.message : error instanceof z.ZodError ? '请检查输入格式和长度' : status === 413 ? '提交内容过大' : status === 400 ? '请求格式不正确' : '服务暂时无法处理请求', code: error.code || 'request_error', ...(error.details || {}) });
  });
  return { app, store, wechat, drafts, getSetupUrl: () => setupToken && !passwordHash ? `${config.publicUrl}/#setup=${setupToken}` : null, close: () => store.close() };
}
