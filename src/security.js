import { randomBytes, createHash, createCipheriv, createDecipheriv, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import ipaddr from 'ipaddr.js';

const derive = promisify(scrypt);
export const opaque = () => randomBytes(32).toString('base64url');
export const fingerprint = value => createHash('sha256').update(value).digest('hex');
export function isPublicIp(value) {
  try { return ipaddr.process(value).range() === 'unicast'; } catch { return false; }
}
export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = await derive(password, salt, 64);
  return `${salt}:${hash.toString('hex')}`;
}
export async function checkPassword(password, encoded) {
  const [salt, hash] = encoded.split(':');
  const actual = await derive(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
export function secretBox(key) {
  if (!/^[a-f0-9]{64}$/i.test(key)) throw new Error('MASTER_KEY 必须是 64 位十六进制字符串');
  const master = Buffer.from(key, 'hex');
  if (master.length !== 32) throw new Error('MASTER_KEY 必须是 64 位十六进制字符串');
  return {
    seal(value, context) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', master, iv);
      cipher.setAAD(Buffer.from(context));
      const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
      return [iv, cipher.getAuthTag(), ciphertext].map(v => v.toString('base64')).join('.');
    },
    open(value, context) {
      const [iv, tag, ciphertext] = value.split('.').map(v => Buffer.from(v, 'base64'));
      const cipher = createDecipheriv('aes-256-gcm', master, iv);
      cipher.setAAD(Buffer.from(context)); cipher.setAuthTag(tag);
      return Buffer.concat([cipher.update(ciphertext), cipher.final()]).toString('utf8');
    }
  };
}
export class AppError extends Error {
  constructor(message, status = 400, code = 'invalid_request', details = {}) {
    super(message); Object.assign(this, { status, code, details });
  }
}
