import { readConfig } from './config.js';
import { createApp } from './app.js';

const config = readConfig();
const service = createApp(config);
const server = service.app.listen(config.port, config.host, () => {
  console.log(`WeChat_publisher 已启动：${config.publicUrl}`);
});
server.requestTimeout = 180_000;
server.headersTimeout = 30_000;
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
  server.close(() => { service.close(); process.exit(0); });
  setTimeout(() => process.exit(1), 30_000).unref();
});
