import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import { isPublicIp } from './security.js';

export function readConfig(env = process.env) {
  const port = Number(env.PORT || 4210);
  if (!env.PUBLIC_BASE_URL?.trim()) throw new Error('请配置 PUBLIC_BASE_URL，例如 http://你的公网IP:4210');
  const publicUrl = new URL(env.PUBLIC_BASE_URL.trim());
  if (publicUrl.pathname !== '/' || publicUrl.search || publicUrl.hash || publicUrl.username || publicUrl.password) {
    throw new Error('PUBLIC_BASE_URL 只能包含协议、主机及端口');
  }
  if (!['http:', 'https:'].includes(publicUrl.protocol)) throw new Error('PUBLIC_BASE_URL 必须使用 HTTP 或 HTTPS');
  const hostname = publicUrl.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (isIP(hostname) ? !isPublicIp(hostname) : !hostname.includes('.') || /\.(localhost|local|internal|lan|home|invalid|test)$/.test(hostname) || hostname.endsWith('.home.arpa')) {
    throw new Error('PUBLIC_BASE_URL 必须是公网域名或公网 IP，不能使用本机、内网或保留地址');
  }
  const egressIps = (env.EGRESS_IPS || '').split(',').map(v => v.trim()).filter(Boolean);
  if (!egressIps.length || egressIps.some(ip => isIP(ip) !== 4 || !isPublicIp(ip))) {
    throw new Error('EGRESS_IPS 必须填写服务器核实后的固定公网 IPv4，多个地址用逗号分隔');
  }
  const dataDir = resolve(env.DATA_DIR || 'data');
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const keyPath = resolve(dataDir, 'master.key');
  if (!env.MASTER_KEY && !existsSync(keyPath)) writeFileSync(keyPath, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' });
  const masterKey = env.MASTER_KEY || readFileSync(keyPath, 'utf8').trim();
  return {
    port, host: env.HOST || (publicUrl.protocol === 'https:' ? '127.0.0.1' : '0.0.0.0'), publicUrl: publicUrl.origin, local: false, dataDir, masterKey,
    egressIps, trustProxy: env.TRUST_PROXY === '1' ? 'loopback' : false,
    passwordFile: resolve(dataDir, 'admin.json'),
    databaseFile: resolve(dataDir, 'service.sqlite')
  };
}
