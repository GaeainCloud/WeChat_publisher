# 参与开发

需要 Node.js 24.12 以上和 pnpm 10.32.1。使用仓库中的锁文件：

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm test
```

本地开发只使用受控微信响应。预览页面时，给测试入口指定单独的数据目录：

```sh
DATA_DIR=./test-results/ui-data node test/ui-fixture.js
```

首次打开终端打印的初始化链接，创建测试用管理员密码；以后访问 `http://127.0.0.1:4211` 登录。此入口只绑定本机，公众号、出口 IP 和草稿接口返回模拟数据，不能用于实际公众号接入。测试配置在 `test/` 内；`pnpm start` 和 `pnpm dev` 均要求 README 中的公网部署条件。

`src/` 为服务端，`public/` 为无构建步骤的网页，`test/` 为 HTTP 与 MCP 集成测试，`deploy/` 为部署模板。修改接口或配置时同步更新 README；涉及草稿提交时保留账号隔离、稳定 `request_id` 去重和提交结果不确定时的处理。

测试使用受控微信响应。功能验证需要真实公众号时，应使用自己获准使用的测试账号，并在 PR 中区分自动测试与真实接口验证。不要提交 `.env`、数据库、主密钥、AppSecret、令牌或真实账号截图。

提交 PR 时说明问题、最终行为和验证结果。贡献按本仓库的 [MIT + NO CLAUDE License（MITNC-1.0）](LICENSE) 提供。
