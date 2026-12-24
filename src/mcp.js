import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { draftSchema, sourceSchema } from './drafts.js';
import { AppError, fingerprint } from './security.js';

const result = value => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });
export function mountMcp(app, { store, wechat, drafts, egress, limiter, basePath = '/mcp' }) {
  app.all(`${basePath}/:accountId`, limiter, async (req, res) => {
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization || '')?.[1];
    const account = store.account(req.params.accountId);
    if (!token || !account || !account.enabled || fingerprint(token) !== account.token_hash) {
      return res.status(401).set('WWW-Authenticate', 'Bearer realm="WeChat_publisher"').json({ error: 'MCP 令牌无效或接入已停用' });
    }
    if (req.method !== 'POST') return res.status(405).set('Allow', 'POST').json({ error: '此端点使用无状态 Streamable HTTP，请发送 POST 请求' });
    const server = new McpServer({ name: `WeChat_publisher-${account.id}`, title: 'WeChat Publisher', version: '0.1.1' }, {
      instructions: `此接入仅操作公众号「${account.name}」，不提供正式发布或群发。先使用 get_account_status 检查连接。提交文章用 create_draft，必须提供稳定 request_id 和封面；重试复用同一 request_id。只有 verified=true 表示创建并读回核对完成。`
    });
    const safe = handler => async args => {
      try {
        const current = store.account(account.id);
        if (!current?.enabled || current.token_hash !== account.token_hash) throw new AppError('接入已停用或令牌已更新', 401);
        return result(await handler(current, args));
      } catch (error) {
        return { ...result({ error: error instanceof AppError ? error.message : error instanceof z.ZodError ? '参数不符合要求' : '处理失败，请在管理页面查看状态', code: error.code || 'tool_error', ...(error.details || {}) }), isError: true };
      }
    };
    server.registerTool('get_account_status', {
      description: '检查此 MCP 绑定的公众号、出口 IP、凭据和草稿读取权限。不会创建、发布或群发文章。',
      inputSchema: {}, annotations: { readOnlyHint: true, destructiveHint: false }
    }, safe(async current => ({ account: current.name, app_id: current.app_id, egress: egress(), ...(await wechat.check(current)) })));
    server.registerTool('upload_image', {
      description: '把图片上传到此公众号。正文图片返回 url，封面返回永久 media_id。支持 HTTPS 或 PNG/JPEG data URL。',
      inputSchema: { source: sourceSchema, kind: z.enum(['body', 'cover']) }, annotations: { destructiveHint: false }
    }, safe((current, { source, kind }) => wechat.upload(current, source, kind)));
    server.registerTool('create_draft', {
      description: '将已定稿的 Markdown/HTML 连同封面和配图保存到当前公众号草稿箱，并读回核验。HTML 使用内联样式，当前只支持图文。不会发布或群发。传入稳定 request_id 防止重试产生重复草稿。本地图片用 image_sources 映射为 data URL 或 HTTPS 地址。',
      inputSchema: draftSchema.shape, annotations: { destructiveHint: false, idempotentHint: true }
    }, safe((current, args) => drafts.create(current, args)));
    server.registerTool('get_draft', {
      description: '读取当前公众号中指定草稿的实际内容，核对标题、正文和图片。',
      inputSchema: { media_id: z.string().min(1).max(256) }, annotations: { readOnlyHint: true, destructiveHint: false }
    }, safe((current, args) => wechat.api(current, '/cgi-bin/draft/get', args)));
    server.registerTool('list_drafts', {
      description: '分页读取当前公众号草稿箱，用于查看已有草稿或核对提交结果不确定的文章。',
      inputSchema: { offset: z.number().int().min(0).max(100000).default(0), count: z.number().int().min(1).max(20).default(10) },
      annotations: { readOnlyHint: true, destructiveHint: false }
    }, safe((current, args) => wechat.api(current, '/cgi-bin/draft/batchget', { ...args, no_content: 1 })));
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    let closed = false;
    const close = () => { if (!closed) { closed = true; void transport.close(); void server.close(); } };
    res.once('close', close);
    try { await server.connect(transport); await transport.handleRequest(req, res, req.body); }
    catch { if (!res.headersSent) res.status(500).json({ error: 'MCP 请求处理失败' }); }
  });
}
