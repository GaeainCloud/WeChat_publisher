import { readConfig } from './config.js';
import { createApp } from './app.js';

const config = readConfig();
const service = createApp(config);
const server = service.app.listen(config.port, config.host, () => {
  console.log(`WeChat_publisher 已启动：${config.publicUrl}`);
  const setupUrl = service.getSetupUrl();
  if (setupUrl) console.log(`首次使用，请打开此一次性链接创建管理员密码：\n${setupUrl}`);
});
server.requestTimeout = 180_000;
server.headersTimeout = 30_000;
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
  server.close(() => { service.close(); process.exit(0); });
  setTimeout(() => process.exit(1), 30_000).unref();
});
