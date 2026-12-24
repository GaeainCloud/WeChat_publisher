import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { existsSync, writeFileSync } from 'node:fs';
import { readConfig } from '../src/config.js';
import { hashPassword } from '../src/security.js';

const config = readConfig();
if (existsSync(config.passwordFile)) {
  console.error('管理员密码已设置。请在网页工作台中修改密码。');
  process.exit(1);
}
let hidden = false;
const output = new Writable({ write(chunk, _encoding, callback) { if (!hidden) process.stdout.write(chunk); callback(); } });
const input = createInterface({ input: process.stdin, output, terminal: Boolean(process.stdin.isTTY) });
async function secret(prompt) {
  process.stdout.write(prompt); hidden = true;
  const value = await input.question(''); hidden = false; process.stdout.write('\n'); return value;
}
try {
  const password = await secret('设置管理员密码（至少 12 个字符）：');
  const confirm = await secret('再次输入密码：');
  if (password.length < 12 || password.length > 256 || password !== confirm) throw new Error('密码长度不符合要求或两次输入不一致');
  writeFileSync(config.passwordFile, JSON.stringify({ passwordHash: await hashPassword(password) }), { mode: 0o600, flag: 'wx' });
  console.log('管理员密码已设置。');
} catch (error) { console.error(error.message); process.exitCode = 1; }
finally { input.close(); }
