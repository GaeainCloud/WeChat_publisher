import https from 'node:https';
import { lookup } from 'node:dns/promises';
import { isPublicIp, AppError } from './security.js';

const serviceHosts = new Set(['api.weixin.qq.com', 'api.ipify.org', 'myip.ipip.net']);
const isProxyDnsAddress = address => /^198\.(18|19)\.\d{1,3}\.\d{1,3}$/.test(address);
export function serviceRequest(urlInput, options = {}) {
  if (!serviceHosts.has(new URL(urlInput).hostname)) throw new AppError('服务地址不允许');
  return publicRequest(urlInput, { ...options, serviceEndpoint: true });
}

export async function publicRequest(urlInput, options = {}) {
  const url = new URL(urlInput);
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) {
    throw new AppError('图片地址必须是 HTTPS 公网地址，且不能包含用户名、密码或自定义端口');
  }
  const addresses = await lookup(url.hostname, { all: true, family: 4 });
  // Only the fixed service hosts may use a system proxy's fake-IP DNS range.
  // User-supplied image URLs retain the public-address restriction and TLS host verification.
  const proxyDnsAllowed = options.serviceEndpoint === true && serviceHosts.has(url.hostname);
  if (!addresses.length || addresses.some(({ address }) => !isPublicIp(address) && !(proxyDnsAllowed && isProxyDnsAddress(address)))) throw new AppError('不允许访问本机、内网或保留地址');
  const address = addresses[0].address;
  const maxBytes = options.maxBytes || 3 * 1024 * 1024;
  const headers = { ...options.headers };
  if (options.body != null) headers['content-length'] = String(Buffer.byteLength(options.body));
  return new Promise((resolve, reject) => {
    const req = https.request(url, {
      method: options.method || 'GET', headers, family: 4,
      lookup: (_name, opts, callback) => opts.all ? callback(null, [{ address, family: 4 }]) : callback(null, address, 4)
    }, res => {
      let size = 0; const chunks = [];
      res.on('data', chunk => {
        size += chunk.length;
        if (size > maxBytes) { res.destroy(); reject(new AppError('远端内容超过大小限制')); return; }
        chunks.push(chunk);
      });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on('error', () => reject(new AppError('远端响应中断', 502, 'network_error')));
    });
    const timeoutMs = Math.min(options.timeoutMs || 30_000, 30_000);
    const deadline = setTimeout(() => req.destroy(new Error('deadline')), timeoutMs);
    req.once('close', () => clearTimeout(deadline));
    req.setTimeout(Math.min(timeoutMs, 25_000), () => req.destroy(new Error('timeout')));
    req.on('error', () => reject(new AppError('无法连接远端服务或请求超时', 502, 'network_error')));
    if (options.body) req.write(options.body);
    req.end();
  });
}

export async function imageBytes(source, maxBytes = 2 * 1024 * 1024) {
  let bytes;
  if (source.startsWith('data:')) {
    const match = /^data:image\/(png|jpeg|jpg);base64,([a-zA-Z0-9+/=\s]+)$/.exec(source);
    if (!match) throw new AppError('图片数据只支持 PNG 或 JPEG 的 base64 data URL');
    bytes = Buffer.from(match[2], 'base64');
  } else {
    let target = source;
    for (let step = 0; step < 4; step++) {
      const response = await publicRequest(target, { maxBytes });
      if ([301, 302, 303, 307, 308].includes(response.status) && response.headers.location) {
        target = new URL(response.headers.location, target).href;
        continue;
      }
      if (response.status !== 200) throw new AppError(`图片下载失败（HTTP ${response.status}）`);
      bytes = response.body; break;
    }
  }
  if (!bytes?.length || bytes.length > maxBytes) throw new AppError(`图片为空、重定向过多或超过 ${Math.round(maxBytes / 1024 / 1024)} MB`);
  const png = bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  const jpg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (!png && !jpg) throw new AppError('图片实际内容必须是 PNG 或 JPEG');
  return { bytes, mime: png ? 'image/png' : 'image/jpeg', extension: png ? 'png' : 'jpg' };
}
