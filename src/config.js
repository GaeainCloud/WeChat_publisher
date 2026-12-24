import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { isPublicIp } from './security.js';

export function readConfig(env = process.env) {
  const port = Number(env.PORT || 4210);
  const publicUrl = new URL(env.PUBLIC_BASE_URL || `http://127.0.0.1:${port}`);
  if (publicUrl.pathname !== '/' || publicUrl.search || publicUrl.hash || publicUrl.username || publicUrl.password) {
    throw new Error('PUBLIC_BASE_URL 只能包含协议、主机及端口');
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(publicUrl.hostname);
  if (!local && publicUrl.protocol !== 'https:') throw new Error('公网服务的 PUBLIC_BASE_URL 必须使用 HTTPS');
  const dataDir = resolve(env.DATA_DIR || 'data');
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const keyPath = resolve(dataDir, 'master.key');
  if (!env.MASTER_KEY && !existsSync(keyPath)) writeFileSync(keyPath, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' });
  const masterKey = env.MASTER_KEY || readFileSync(keyPath, 'utf8').trim();
  const egressIps = (env.EGRESS_IPS || '').split(',').map(v => v.trim()).filter(Boolean);
  if (egressIps.some(ip => !isPublicIp(ip))) throw new Error('EGRESS_IPS 必须填写真实公网 IP，多个地址用逗号分隔');
  return {
    port, host: env.HOST || '127.0.0.1', publicUrl: publicUrl.origin, local, dataDir, masterKey,
    egressIps, trustProxy: env.TRUST_PROXY === '1' ? 'loopback' : false,
    passwordFile: resolve(dataDir, 'admin.json'),
    databaseFile: resolve(dataDir, 'service.sqlite')
  };
}
