import { readConfig } from '../src/config.js';
import { createApp } from '../src/app.js';
import { mockWechat } from './fixtures.js';

if (!process.env.DATA_DIR) throw new Error('UI fixture requires an explicit DATA_DIR');
const config = readConfig({ ...process.env, PORT: process.env.PORT || '4211' });
const upstream = mockWechat();
upstream.failCheck = true;
const service = createApp(config, {
  request: upstream.request,
  egressRequest: async () => {
    upstream.failCheck = false;
    return { status: 200, headers: {}, body: Buffer.from(JSON.stringify({ ip: '8.8.4.4' })) };
  }
});
service.app.listen(config.port, config.host, () => console.log(`UI 测试服务：${config.publicUrl}（受控微信响应）`));
