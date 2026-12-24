# 参与开发

需要 Node.js 24.12 以上和 pnpm 10.32.1。使用仓库中的锁文件：

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm test
```

本地预览执行 `cp .env.example .env` 和 `pnpm dev`，打开 `http://127.0.0.1:4210`。只有首次创建工作台时需要设置管理密码。

`src/` 为服务端，`public/` 为无构建步骤的网页，`test/` 为 HTTP 与 MCP 集成测试，`deploy/` 为部署模板。修改接口或配置时同步更新 README；涉及草稿提交时保留账号隔离、稳定 `request_id` 去重和提交结果不确定时的处理。

测试使用受控微信响应。功能验证需要真实公众号时，应使用自己获准使用的测试账号，并在 PR 中区分自动测试与真实接口验证。不要提交 `.env`、数据库、主密钥、AppSecret、令牌或真实账号截图。

提交 PR 时说明问题、最终行为和验证结果。贡献按本仓库 AGPL-3.0-only 许可证提供。
