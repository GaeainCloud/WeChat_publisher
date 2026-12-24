import { marked } from 'marked';
import sanitizeHtml from 'sanitize-html';
import { parseDocument } from 'htmlparser2';
import { render } from 'dom-serializer';
import { removeElement } from 'domutils';
import { z } from 'zod';
import { AppError, fingerprint } from './security.js';

export const sourceSchema = z.string().min(1).max(3_000_000).describe('HTTPS 公网图片 URL 或 data:image/png;base64,... / data:image/jpeg;base64,...；不能传员工机器的文件路径');
export const draftSchema = z.object({
  request_id: z.string().min(1).max(128).describe('本次定稿的稳定唯一 ID；同一次请求重试必须复用，内容修改后使用新的 ID'),
  title: z.string().trim().min(1).max(32),
  content: z.string().min(1).max(200_000).describe('完整 Markdown 或 HTML 正文；图片会上传到微信并替换地址'),
  format: z.enum(['markdown', 'html']).default('markdown'),
  author: z.string().max(16).default(''), digest: z.string().max(120).default(''),
  cover: sourceSchema.optional().describe('封面图片；cover 与 cover_media_id 至少提供一个'),
  cover_media_id: z.string().min(1).max(256).optional().describe('当前公众号已有的永久封面素材 ID'),
  image_sources: z.record(z.string().max(500), sourceSchema).default({}).describe('正文中本地或相对图片引用到 HTTPS URL / data URL 的映射'),
  source_url: z.union([z.literal(''), z.url().max(1024)]).default('')
}).strict();

function nodes(root) {
  const found = [], pending = [{ node: root, depth: 0 }];
  while (pending.length) {
    const { node, depth } = pending.pop();
    if (depth > 50 || found.length > 12000) throw new AppError('正文结构过于复杂，请简化嵌套层级');
    found.push(node);
    for (const child of [...(node.children || [])].reverse()) pending.push({ node: child, depth: depth + 1 });
  }
  return found;
}
const documentOf = html => parseDocument(html, { decodeEntities: true });
const textOf = html => nodes(documentOf(html)).filter(n => n.type === 'text').map(n => n.data).join('').replace(/\s+/g, ' ').trim();
const defaultStyles = {
  h1:'font-size:24px;font-weight:700;margin:28px 0 18px;color:#172c27',
  h2:'font-size:21px;font-weight:700;margin:26px 0 14px;color:#172c27',
  h3:'font-size:18px;font-weight:700;margin:22px 0 12px;color:#172c27',
  p:'font-size:16px;line-height:1.8;margin:16px 0;color:#333333',
  blockquote:'border-left:3px solid #24785d;padding:8px 18px;margin:20px 0;color:#52605a;background-color:#f5f7f5',
  img:'max-width:100%;height:auto;display:block;margin:20px auto',
  table:'border-collapse:collapse;width:100%;font-size:14px',
  td:'border:1px solid #d8dfdc;padding:10px',th:'border:1px solid #d8dfdc;padding:10px;background-color:#f1f5f2',
  pre:'white-space:pre-wrap;word-break:break-all;padding:16px;background-color:#f5f7f5;font-size:13px',
  li:'font-size:16px;line-height:1.8;margin:8px 0'
};
export function renderContent(input) {
  const html = input.format === 'html' ? input.content : marked.parse(input.content, { async: false, breaks: true });
  const root = documentOf(html);
  if (nodes(root).some(node => ['iframe','video','audio','object','embed'].includes(node.name))) throw new AppError('正文含有音视频或嵌入内容，当前工具仅支持图文；请先处理这些内容后再提交');
  const removed = new Set(['script','style','iframe','object','embed','form','input','button','video','audio']);
  for (const node of nodes(root)) {
    if (removed.has(node.name)) removeElement(node);
    else if (input.format === 'markdown' && defaultStyles[node.name]) {
      node.attribs ||= {};
      node.attribs.style ||= defaultStyles[node.name];
    }
  }
  return root;
}
export function cleanHtml(html) {
  return sanitizeHtml(html, {
    allowedTags: [...sanitizeHtml.defaults.allowedTags, 'img', 'section'],
    allowedAttributes: { '*': ['style'], a: ['href', 'title'], img: ['src', 'alt', 'width', 'height'], td: ['colspan','rowspan'], th: ['colspan','rowspan'] },
    allowedSchemes: ['https', 'http', 'mailto'],
    allowedStyles: { '*': {
      color: [/^(#[0-9a-f]{3,8}|rgba?\([\d.,%\s]+\)|[a-z]+)$/i],
      'background-color': [/^(#[0-9a-f]{3,8}|rgba?\([\d.,%\s]+\)|[a-z]+)$/i],
      'font-size': [/^[\d.]+(px|em|rem|%)$/], 'font-weight': [/^(normal|bold|[1-9]00)$/],
      'font-style': [/^(normal|italic)$/], 'line-height': [/^[\d.]+(px|em|%)?$/],
      'text-align': [/^(left|right|center|justify)$/], 'text-decoration': [/^(none|underline|line-through)$/],
      'letter-spacing': [/^[\d.-]+(px|em)$/],
      'margin': [/^(?:-?[\d.]+(?:px|em|rem|%)?|auto)(?:\s+(?:-?[\d.]+(?:px|em|rem|%)?|auto)){0,3}$/],
      'padding': [/^[\d.]+(?:px|em|rem|%)?(?:\s+[\d.]+(?:px|em|rem|%)?){0,3}$/],
      'border': [/^[\d.]+px (solid|dashed) #[a-f0-9]{3,8}$/i],
      'border-left': [/^[\d.]+px (solid|dashed) #[a-f0-9]{3,8}$/i],
      'border-collapse': [/^(collapse|separate)$/], 'border-radius': [/^[\d.]+(px|%)$/],
      'width': [/^[\d.]+(px|%)$/], 'max-width': [/^[\d.]+(px|%)$/], 'height': [/^(auto|[\d.]+(px|%))$/],
      'display': [/^(block|inline|inline-block)$/], 'white-space': [/^(normal|pre|pre-wrap)$/], 'word-break': [/^(normal|break-all|keep-all)$/]
    } }
  });
}

export function createDraftService(store, wechat) {
  const active = new Map();
  return {
    async create(account, rawInput) {
      const input = draftSchema.parse(rawInput);
      if (!input.cover && !input.cover_media_id) throw new AppError('请提供封面图片或当前公众号的封面素材 ID');
      if (input.source_url && !/^https?:\/\//.test(input.source_url)) throw new AppError('原文链接必须是 HTTP 或 HTTPS');
      const payloadHash = fingerprint(JSON.stringify(input));
      const key = `${account.id}:${input.request_id}`;
      const old = store.delivery(account.id, input.request_id);
      if (old && old.payload_hash !== payloadHash) throw new AppError('此 request_id 已用于另一份内容，请为修改后的文章换一个 ID', 409, 'idempotency_conflict');
      if (old?.result_json) return { ...JSON.parse(old.result_json), reused: true };
      if (active.has(key)) return active.get(key);
      if (old && old.status !== 'failed') throw new AppError('上次提交结果尚不确定，请先用 list_drafts 核对草稿箱，勿重新提交', 409, 'delivery_uncertain');
      if ([...active.keys()].some(k => k.startsWith(`${account.id}:`))) throw new AppError('此公众号有文章正在入库，请等待该请求结束', 409, 'account_busy');
      const id = old?.id || store.beginDelivery(account.id, input.request_id, payloadHash, input.title);
      if (old) store.finishDelivery(id, 'processing', null, '');
      const promise = this.execute(account, input, id);
      active.set(key, promise);
      try { return await promise; } finally { active.delete(key); }
    },
    async execute(account, input, deliveryId) {
      let submitted = false, mediaId;
      try {
        const document = renderContent(input), uploaded = new Map(), expectedImages = [];
        const imgs = nodes(document).filter(node => node.name === 'img');
        if (imgs.length > 30) throw new AppError('单篇文章最多支持 30 张正文图片');
        for (const el of imgs) {
          const source = el.attribs?.src;
          if (!source) throw new AppError('正文存在没有地址的图片');
          const resolved = input.image_sources[source] || source;
          if (!/^(https:\/\/|data:image\/)/.test(resolved)) throw new AppError(`图片引用 ${source.slice(0,100)} 无法访问，请通过 image_sources 提供图片内容或 HTTPS 地址`);
          if (!uploaded.has(resolved)) uploaded.set(resolved, (await wechat.upload(account, resolved, 'body')).url);
          const url = uploaded.get(resolved);
          el.attribs.src = url; expectedImages.push(url);
        }
        const content = cleanHtml(render(document, { encodeEntities: 'utf8' }));
        if (!textOf(content) && !expectedImages.length) throw new AppError('正文清理后为空');
        if (content.length >= 20000 || Buffer.byteLength(content) >= 1024 * 1024) throw new AppError('排版后的正文超过微信草稿接口大小限制（少于 2 万字符）');
        const coverId = input.cover_media_id || (await wechat.upload(account, input.cover, 'cover')).media_id;
        // Fetch the access token before marking the externally ambiguous submission boundary.
        await wechat.token(account);
        submitted = true;
        const added = await wechat.api(account, '/cgi-bin/draft/add', { articles: [{
          title: input.title, author: input.author, digest: input.digest, content,
          thumb_media_id: coverId, content_source_url: input.source_url
        }] });
        mediaId = added.media_id;
        if (!mediaId) throw new AppError('微信未返回草稿 ID', 502, 'wechat_response');
        const read = await wechat.api(account, '/cgi-bin/draft/get', { media_id: mediaId });
        const article = read.news_item?.[0];
        const actualImages = nodes(documentOf(article?.content || '')).filter(node => node.name === 'img').map(node => node.attribs?.src);
        const verified = article?.title === input.title && article?.thumb_media_id === coverId && textOf(article.content || '') === textOf(content)
          && expectedImages.length === actualImages.length && expectedImages.every((url, i) => actualImages[i] === url);
        const result = { media_id: mediaId, title: input.title, account: account.name, image_count: expectedImages.length, status: verified ? 'saved' : 'created_unverified',
          verified, message: verified ? '草稿已创建并读回核对，未发布或群发' : '已创建草稿，但读回内容与提交内容不一致，请打开公众号草稿箱检查' };
        store.finishDelivery(deliveryId, result.status, mediaId, result.message, result);
        if (verified) store.setStatus(account.id, 'ready', '已成功创建草稿并读回核对');
        return result;
      } catch (error) {
        if (mediaId) {
          const result = { media_id: mediaId, title: input.title, account: account.name, status: 'created_unverified', verified: false, message: `草稿已创建，读回核验未完成：${error.message}` };
          store.finishDelivery(deliveryId, 'created_unverified', mediaId, result.message, result);
          return result;
        }
        const uncertain = submitted && error.code !== 'wechat_error';
        store.finishDelivery(deliveryId, uncertain ? 'uncertain' : 'failed', null, error.message);
        if (uncertain) throw new AppError('微信提交结果不确定，请先核对草稿箱；系统不会自动重复提交', 502, 'delivery_uncertain');
        throw error;
      }
    }
  };
}
