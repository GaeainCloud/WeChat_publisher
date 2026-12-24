import { randomBytes } from 'node:crypto';
import { serviceRequest, imageBytes } from './network.js';
import { AppError, isPublicIp } from './security.js';

const descriptions = {
  40001: '公众号凭据无效，请检查 AppID 和 AppSecret', 40013: 'AppID 无效',
  40125: 'AppSecret 无效，请在网页更新密钥', 40164: '请把服务出口 IP 添加到公众号 API IP 白名单',
  40007: '素材 ID 无效或不属于当前公众号', 40014: '微信访问凭据已失效，请重新检测连接',
  42001: '微信访问凭据已过期，请重新检测连接', 48001: '该公众号没有此接口权限',
  45009: '微信接口调用额度已用完，请稍后重试', 45002: '文章内容超过微信接口限制',
  45003: '文章标题超过微信接口限制', 45004: '摘要超过微信接口限制',
  45005: '链接超过微信接口限制', 45008: '文章数量超过微信接口限制',
  45007: '正文超过微信接口限制', '-1': '微信服务暂时繁忙，请稍后重试'
};

export class Wechat {
  constructor(store, request = serviceRequest) { this.store = store; this.request = request; this.tokens = new Map(); this.pending = new Map(); }
  invalidate(id) { this.tokens.delete(id); }
  assertCurrent(account) {
    const current = this.store.account(account.id);
    if (!current?.enabled || current.secret !== account.secret || current.token_hash !== account.token_hash) throw new AppError('公众号接入已停用或配置已更新，请重新连接', 409, 'connection_changed');
  }
  parse(response) {
    if (response.status !== 200) throw new AppError(`微信接口暂不可用（HTTP ${response.status}）`, 502, 'wechat_http');
    let data;
    try { data = JSON.parse(response.body.toString('utf8')); } catch { throw new AppError('微信接口返回了无法识别的数据', 502, 'wechat_response'); }
    if (data.errcode) {
      const ip = String(data.errmsg || '').match(/invalid ip\s+([\d.]+)/)?.[1];
      throw new AppError(descriptions[data.errcode] || `微信接口拒绝请求（错误码 ${data.errcode}）`, 400, 'wechat_error', {
        wechatCode: data.errcode, ...(ip && isPublicIp(ip) ? { observedIp: ip } : {})
      });
    }
    return data;
  }
  async token(account) {
    this.assertCurrent(account);
    const cached = this.tokens.get(account.id);
    if (cached?.expires > Date.now() && cached.secret === account.secret) return cached.value;
    const key = `${account.id}:${account.secret}`;
    if (this.pending.has(key)) return this.pending.get(key);
    const promise = (async () => {
      const { appId, appSecret } = this.store.credentials(account);
      const data = this.parse(await this.request('https://api.weixin.qq.com/cgi-bin/stable_token', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: Buffer.from(JSON.stringify({ grant_type: 'client_credential', appid: appId, secret: appSecret, force_refresh: false }))
      }));
      if (!data.access_token || !Number.isFinite(data.expires_in)) throw new AppError('微信未返回有效的访问凭据', 502, 'wechat_response');
      this.tokens.set(account.id, { value: data.access_token, secret: account.secret, expires: Date.now() + Math.max(60, data.expires_in - 180) * 1000 });
      return data.access_token;
    })();
    this.pending.set(key, promise);
    try { return await promise; } finally { this.pending.delete(key); }
  }
  async api(account, path, body, method = 'POST') {
    const token = await this.token(account);
    this.assertCurrent(account);
    const separator = path.includes('?') ? '&' : '?';
    try {
      return this.parse(await this.request(`https://api.weixin.qq.com${path}${separator}access_token=${encodeURIComponent(token)}`, {
        method, maxBytes: 6 * 1024 * 1024,
        headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : Buffer.from(JSON.stringify(body))
      }));
    } catch (error) {
      if ([40001, 40014, 42001].includes(error.details?.wechatCode)) this.invalidate(account.id);
      throw error;
    }
  }
  async upload(account, source, kind) {
    const { bytes, mime, extension } = await imageBytes(source, kind === 'body' ? 1024 * 1024 : 2 * 1024 * 1024);
    const boundary = `----draft${randomBytes(16).toString('hex')}`;
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="media"; filename="image.${extension}"\r\nContent-Type: ${mime}\r\n\r\n`),
      bytes, Buffer.from(`\r\n--${boundary}--\r\n`)
    ]);
    const token = await this.token(account);
    this.assertCurrent(account);
    const path = kind === 'cover' ? '/cgi-bin/material/add_material?type=image&' : '/cgi-bin/media/uploadimg?';
    const result = this.parse(await this.request(`https://api.weixin.qq.com${path}access_token=${encodeURIComponent(token)}`, {
      method: 'POST', headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, 'content-length': String(body.length) }, body
    }));
    if (kind === 'cover' && !result.media_id || kind === 'body' && !result.url) throw new AppError('微信未返回有效的图片上传结果', 502, 'wechat_response');
    return result;
  }
  async check(account) {
    try {
      const result = await this.api(account, '/cgi-bin/draft/count', undefined, 'GET');
      if (!Number.isInteger(result.total_count)) throw new AppError('微信未返回草稿数量', 502, 'wechat_response');
      this.store.setStatus(account.id, account.status === 'ready' ? 'ready' : 'checked', '凭据和草稿读取可用；实际写入需以创建并读回草稿为准');
      return { ok: true, draftCount: result.total_count, writeVerified: account.status === 'ready' };
    } catch (error) {
      const code = error.details?.wechatCode;
      const status = code === 40164 ? 'whitelist_required' : code === 48001 ? 'permissions_missing' : [40001,40013,40125].includes(code) ? 'invalid_credentials' : 'error';
      this.store.setStatus(account.id, status, error.message, error.details?.observedIp);
      throw error;
    }
  }
}
