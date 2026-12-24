# WeChat_publisher

写好的公众号文章直接推送到公众号草稿箱里。

[这个工具能做什么](#这个工具能做什么) · [怎么使用](#怎么使用) · [怎么安装](#怎么安装)

## 这个工具能做什么

把写好的文章、封面和配图交给 Agent，Agent 通过 MCP 调用 WeChat_publisher，完成排版、图片上传和草稿创建。服务会读回草稿核对内容，你再到微信后台预览，并决定何时发布。

- 管理多个公众号，每个公众号有独立的 MCP 地址和接入令牌。
- 支持 Markdown 和 HTML 图文，处理封面及正文配图。
- 查看连接状态、服务器白名单 IP 和每篇文章的入库记录。
- 按提交 ID 处理重复请求，区分已核对、待核对和结果不确定的草稿。

![WeChat_publisher 工作流程：部署到具有公网 IP 的云服务器，通过 IP 加端口访问，文章与图片经 Agent 进入公众号草稿箱，并读回核对](docs/images/workflow.png)

## 怎么使用

### 使用前提

**正常使用需要一台具有固定公网 IPv4 的云服务器。** 默认通过 `http://公网IP:4210` 直接访问，不需要域名、HTTPS 证书或 Nginx。Agent 连接这个地址，由服务器访问微信接口。端口可以自行修改。

如果要在本地电脑实际运行，电脑也必须具备固定公网 IPv4，并能让 Agent 从公网访问服务端口。普通局域网电脑只启动一个本地端口，不能完成这里的远程接入。

公众号 API IP 白名单填写的是**服务访问微信时的公网出口 IPv4**。`127.0.0.1`、`192.168.x.x` 等回环或内网地址不能填写；访问 IP 与出口 IP 不一致时，以实际出口为准。

准备好有权管理的公众号 AppID、AppSecret，并确认公众号具备草稿和素材接口权限。Agent 需要支持 HTTP 地址的 Streamable HTTP MCP 和自定义 `Authorization` 请求头。尚未部署时，先按[怎么安装](#怎么安装)完成安装。

### 1. 首次创建管理员密码

安装后首次启动，打开服务日志中给出的初始化链接，在网页创建一个至少 12 个字符的管理员密码，再输入一次确认。这个密码统一管理整个后台和所有公众号，只需创建一次。

以后直接打开 `http://公网IP:端口`，用自己设置的管理员密码登录。需要修改时，点击侧边栏的齿轮按钮（“修改管理员密码”）。

以下截图来自项目实际运行界面，账号、IP、令牌和入库记录为演示数据。

![首次运行：创建统一的管理员密码并确认](docs/images/usage-admin-setup.png)

### 2. 添加公众号

登录后点击“添加公众号”，填写名称、AppID 和 AppSecret，保存。

![添加公众号：填写名称、AppID 和 AppSecret](docs/images/usage-add-account.png)

### 3. 配置白名单并检测连接

在公众号列表中复制“白名单 IP”，到**对应公众号后台的 API IP 白名单**中添加。保留原有业务需要的 IP，再回到这里点击“检测连接”。

显示“读取可用”，表示凭据和草稿读取接口可用；成功创建并读回草稿后，会显示“已验证入库”。每篇文章的具体结果可在入库记录中查看。需要复核服务器出口时，点击“检测出口 IP”。

![公众号接入列表：查看白名单 IP、检测连接及 MCP 接入操作](docs/images/usage-accounts.png)

### 4. 把 MCP 配置交给 Agent

点击该公众号的“复制给 Agent”，把整段指令发送给 Agent。让它添加并启用服务、连接后检查工具列表，再调用 `get_account_status` 确认绑定的公众号。

需要手动配置时，点击“查看配置”，复制 MCP 地址和 `Authorization` 请求头，或直接复制 JSON。

![查看 MCP 配置：复制给 Agent 的指令、HTTP 公网 IP 加端口地址和授权信息](docs/images/usage-mcp.png)

每个公众号的配置结构如下；具体值应直接从工作台复制：

```json
{
  "mcpServers": {
    "wechat-example": {
      "type": "http",
      "url": "http://203.0.113.10:4210/mcp/ACCOUNT_ID",
      "headers": {
        "Authorization": "Bearer YOUR_MCP_TOKEN"
      }
    }
  }
}
```

`203.0.113.10` 是文档示例 IP。实际使用时直接复制工作台生成的配置，默认地址为 `http://公网IP:端口/mcp/ACCOUNT_ID`，与部署时的 `PUBLIC_BASE_URL` 一致。

不同 Agent 的配置文件结构可能不同，必需的内容是 Streamable HTTP 地址及请求头。令牌只授权对应公众号。更新 AppSecret 不改变 MCP 配置；重置 MCP 令牌后，需要重新配置使用该公众号的 Agent。

### 5. 让 Agent 提交文章

把文章、封面和正文配图交给 Agent，并明确要保存到哪个公众号。可以这样说：

```text
请把这篇定稿文章连同封面和配图保存到【公众号名称】的草稿箱。
先调用 get_account_status 确认公众号，再调用 create_draft。
本地图片请读取后转换成 data URL，通过 image_sources 对应正文引用。
同一次提交重试保持相同 request_id 和内容，修改文章后使用新的 ID。
完成后告诉我草稿 ID、读回核对结果，以及是否还有缺失的图片。
```

### 6. 查看结果并预览

在“入库记录”中查看文章的处理结果。“已核对”表示已创建草稿并读回核对；如果是“待核对”或“结果不确定”，先按已有草稿 ID 或到微信后台查找，不要直接重复提交。

![入库记录：查看文章、所属公众号、核对状态和草稿 ID](docs/images/usage-deliveries.png)

最后到公众号后台的草稿箱打开文章，检查封面、配图和排版，再决定是否发布。工具保存草稿，不自动发布或群发。

### MCP 工具

| 工具 | 作用 |
| --- | --- |
| `get_account_status` | 返回绑定公众号、出口 IP，检查凭据和草稿读取权限 |
| `upload_image` | 上传正文图片或永久封面素材 |
| `create_draft` | 排版、上传图片、创建草稿并读回核对；按 `request_id` 去重 |
| `get_draft` | 读取指定草稿 |
| `list_drafts` | 分页读取该公众号的草稿列表 |

支持 Markdown 或 HTML；以 Markdown 为例：

```json
{
  "request_id": "article-example-revision-1",
  "title": "文章标题",
  "format": "markdown",
  "content": "## 正文标题\n\n文章正文。\n\n![配图](article.png)",
  "cover": "https://images.example.com/cover.png",
  "image_sources": {
    "article.png": "https://images.example.com/article.png"
  }
}
```

- 图片支持 HTTPS 公网地址，或 PNG / JPEG 的 `data:image/...;base64,...`。本地图片由 Agent 读取并转换成 data URL，通过 `image_sources` 映射；服务不会读取 Agent 电脑上的路径。
- 正文图片不超过 1 MB，封面不超过 2 MB，单篇最多 30 张正文图片。也可传当前公众号已有的永久 `cover_media_id` 替代 `cover`。
- Markdown 自动排版，HTML 使用允许的内联样式。当前只支持图文；包含音视频、iframe 等内容会明确报错。
- 同一次提交重试必须复用相同 `request_id` 和内容；修改文章后使用新的 ID。
- `saved` 且 `verified: true`：已创建，并读回核对标题、封面、正文文本与图片地址；视觉排版仍以微信预览为准。
- `created_unverified`：已得到草稿 ID，但读回失败或内容不一致，请检查已有草稿。
- `uncertain`：微信提交结果不确定。先用 `list_drafts` 或微信后台查找，避免直接换 ID 重投。

## 怎么安装

两种部署方式都通过 **`http://公网IP:4210`** 访问。推荐使用 Docker Compose；已有 Node.js 环境时也可以使用 systemd。无需准备域名、证书或 Nginx。

| 项目 | 要求 |
| --- | --- |
| 服务器 | Linux 云服务器，具有固定公网 IPv4，能访问微信接口 |
| 运行环境 | 推荐 Docker Engine + Compose 插件；无需在宿主机安装 Node.js |
| 端口 | 在云安全组和主机防火墙放行所选 TCP 端口，默认 4210 |

### 用 Agent 部署到云服务器

让能通过终端或 SSH 操作服务器的 Agent 执行下面这段话，替换两处方括号即可。SSH 密钥放在 Agent 的连接配置中。

```text
请按仓库 README，将 WeChat_publisher 部署到我的 Linux 云服务器。

仓库：https://github.com/GaeainCloud/WeChat_publisher.git
服务器：[已配置的 SSH 主机别名或登录方式]
固定公网 IPv4：[服务器的公网 IP]

使用 Docker Compose，部署到 /opt/WeChat_publisher，复用已有环境并保留其他服务和数据。
默认端口为 4210；如已占用，选择空闲端口并同步修改以下配置。
设置 HOST=0.0.0.0、PORT=4210、PUBLIC_BASE_URL=http://上面的公网IP:4210、TRUST_PROXY=0。
核实服务器访问微信时的公网出口 IPv4，填入 EGRESS_IPS，并放行服务端口的云安全组和主机防火墙。
启动后检查公网 /healthz 和首次设置页面，将访问地址、部署版本、出口 IP 和服务管理命令交给我。
把日志中的一次性初始化链接单独交给我，由我在网页创建管理员密码；公众号配置和草稿提交由我随后完成。
```

部署完成后，按[怎么使用](#怎么使用)添加公众号、配置白名单，再把工作台中的“复制给 Agent”指令交给 Agent。

### 手动部署

以下在 Linux 云服务器上操作，默认使用 Docker Compose。使用 Node.js + systemd 时，完成第 1 步后按后面的[替代方式](#使用-nodejs--systemd替代方式)启动，再继续第 3 步。两种方式二选一。

#### 1. 准备服务器和代码

准备 Git，以及 Docker Engine + Compose 插件；选择 systemd 时，改为准备下文要求的 Node.js 和 pnpm。优先复用已有安装。确认 4210 端口空闲，并在云安全组和主机防火墙放行 TCP 4210。换端口时，同时修改下文的 `PORT` 和 `PUBLIC_BASE_URL`。

下载源码并编辑配置；已有部署请直接看[备份与更新](#备份与更新)：

```sh
sudo git clone https://github.com/GaeainCloud/WeChat_publisher.git /opt/WeChat_publisher
cd /opt/WeChat_publisher
sudo cp .env.example .env
sudo chmod 600 .env
sudoedit .env
```

将 `.env` 设置为：

```dotenv
HOST=0.0.0.0
PORT=4210
PUBLIC_BASE_URL=http://你的公网IP:4210
DATA_DIR=./data
EGRESS_IPS=你的公网出口IPv4
TRUST_PROXY=0
```

把中文占位文字替换为实际 IP。`PUBLIC_BASE_URL` 是浏览器和 Agent 的访问地址，必须带上服务端口。`HOST=0.0.0.0` 是监听设置，不是访问地址或白名单 IP。

`EGRESS_IPS` 填访问微信时的公网出口 IPv4，普通单公网 IP 服务器通常与访问 IP 相同。可用 `curl -4 https://api.ipify.org` 辅助确认；使用 NAT 或分流路由时，以访问微信的实际出口为准。多个固定出口用英文逗号分隔。

#### 2. 启动服务

创建数据目录并启动：

```sh
cd /opt/WeChat_publisher
sudo install -d -m 700 -o 1000 -g 1000 data
sudo docker compose up -d --build
sudo docker compose logs --tail=50 wechat_publisher
```

Compose 使用 Linux `host` 网络，直接监听 `.env` 中的端口。宿主机的 `./data` 挂载到容器 `/app/data`，保存数据库、管理员密码和主密钥；目录属主 UID 1000 与容器用户一致。

#### 3. 创建密码并打开后台

打开日志中的 `http://公网IP:4210/#setup=...` 一次性链接，输入并确认至少 12 个字符的管理员密码。以后直接访问 `http://公网IP:4210` 登录。使用其他端口时，以日志中的实际地址为准。

密码只需创建一次，重启或升级后继续使用。已设置密码后初始化链接失效；尚未设置就重启时，使用最新日志中的链接。

在自己电脑上检查公网访问，把 IP 和端口换成实际值：

```sh
curl --fail http://你的公网IP:4210/healthz
```

预期返回 `{"status":"ok","version":"0.1.1"}`。确认网页能登录后，按[怎么使用](#怎么使用)添加公众号并提交文章。健康检查通过只代表服务可用，草稿入库结果以实际提交和读回核对为准。

#### 使用 Node.js + systemd（替代方式）

使用 Node.js **24.12 或以上**（包含 `node:sqlite`）和 pnpm **10.32.1**，优先复用服务用户可访问的已有运行时。完成第 1 步的代码和 `.env` 配置后，用以下命令替代 Docker 启动步骤；不要同时运行两个实例。

先用 `node --version`、`pnpm --version` 确认版本，用 `command -v node` 确认 Node.js 的绝对路径。`wechat_publisher` 用户已存在时跳过 `useradd`。

```sh
cd /opt/WeChat_publisher
sudo useradd --system --user-group --home-dir /opt/WeChat_publisher --shell /usr/sbin/nologin wechat_publisher
sudo chown -R wechat_publisher:wechat_publisher /opt/WeChat_publisher
sudo -u wechat_publisher -H bash -c 'cd /opt/WeChat_publisher && pnpm install --prod --frozen-lockfile'
sudo cp deploy/wechat_publisher.service /etc/systemd/system/wechat_publisher.service
sudoedit /etc/systemd/system/wechat_publisher.service
```

将服务文件 `ExecStart` 中的 `/usr/bin/node` 改为实际 Node.js 路径，确认服务用户可以执行它。自定义部署目录时，同步修改 `WorkingDirectory`、`.env` 和入口文件路径。然后启动并查看初始化链接：

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now wechat_publisher
sudo journalctl -u wechat_publisher -n 50 --no-pager
```

继续[第 3 步](#3-创建密码并打开后台)，通过同一个 `http://公网IP:4210` 创建密码、登录和验证。

### 常用管理命令

Docker 命令在 `/opt/WeChat_publisher` 下执行。

| 操作 | Docker Compose | Node.js + systemd |
| --- | --- | --- |
| 查看日志 | `sudo docker compose logs --tail=50 wechat_publisher` | `sudo journalctl -u wechat_publisher -n 50 --no-pager` |
| 重启 | `sudo docker compose restart wechat_publisher` | `sudo systemctl restart wechat_publisher` |
| 停止 | `sudo docker compose stop wechat_publisher` | `sudo systemctl stop wechat_publisher` |

<details>
<summary>可选：HTTPS 访问</summary>

HTTP 直连不加密传输。需要加密访问，或 Agent 只接受 HTTPS MCP 地址时，可使用同机 HTTPS 反向代理；[Nginx 示例模板](deploy/nginx.conf.example)供选配时参考。

为实际 HTTPS 访问地址配置匹配的证书、代理入口和证书续期，再调整 `.env`：

```dotenv
HOST=127.0.0.1
PUBLIC_BASE_URL=https://你的HTTPS访问地址
TRUST_PROXY=1
```

保留原 `PORT`、`DATA_DIR` 和 `EGRESS_IPS`。代理目标端口须与 `PORT` 一致，并保留模板中的原始 `Host`（含端口）、`Authorization` 和转发头设置。模板的站点地址和证书路径要换成实际值；使用 IP 证书时，对应默认 TLS 站点须返回包含该 IP 的证书。

`TRUST_PROXY=1` 只信任同机回环代理。验证代理配置后重载代理并重启本服务，再通过 HTTPS 地址检查登录，将工作台生成的新 MCP 地址更新到 Agent。原有数据和管理员密码继续保留。

</details>

## 配置

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `HOST` | HTTP 为 `0.0.0.0`；HTTPS 为 `127.0.0.1` | HTTP 直连监听各网卡；HTTPS 反代时使用回环地址。`.env` 中的显式设置优先 |
| `PORT` | `4210` | 应用端口 |
| `PUBLIC_BASE_URL` | 无，必填 | 默认填写 `http://公网IP:端口`；选用 HTTPS 时填写对应地址。供网页和远程 MCP 共用，不带路径、查询参数或账号密码 |
| `DATA_DIR` | `./data` | 数据目录；Compose 中固定为 `/app/data` 并挂载宿主机 `./data` |
| `EGRESS_IPS` | 无，必填 | 服务器核实后的固定公网 IPv4 出口，多个用英文逗号分隔 |
| `TRUST_PROXY` | `0` | HTTP 直连保持 `0`；可选 HTTPS 反代使用 `1`，仅信任同机回环代理 |
| `MASTER_KEY` | 自动生成 | 可选的 64 位十六进制主密钥；不设置时首次运行生成 `data/master.key` |

微信接口和图片下载使用 HTTPS IPv4，不读取 `HTTP_PROXY` / `HTTPS_PROXY` 环境变量。网络路由会影响出口 IP，应在服务器实际运行环境中核实。

## 备份与更新

持久化文件包括 `data/service.sqlite`（及其 WAL/SHM 文件）、`data/master.key` 和 `data/admin.json`，配置位于 `.env`。如果使用外部 `MASTER_KEY`，同样需要保留该密钥。丢失原主密钥后，已有公众号凭据无法解密。

最简单的一致性备份方式是先停止本服务，再把**整个数据目录和 `.env` 一起**复制到受保护的备份目录。不要只复制正在写入的 SQLite 主文件。

Docker 示例：

```sh
cd /opt/WeChat_publisher
sudo docker compose stop wechat_publisher
sudo install -d -m 700 /var/backups/WeChat_publisher
sudo sh -c 'umask 077; tar -czf "/var/backups/WeChat_publisher/backup-$(date +%Y%m%d-%H%M%S).tar.gz" -C /opt/WeChat_publisher .env data'
sudo docker compose start wechat_publisher
```

systemd 方式把停止和启动命令替换为 `sudo systemctl stop wechat_publisher` / `sudo systemctl start wechat_publisher`。自定义 `DATA_DIR` 时备份真实目录。恢复时先停止服务，再恢复 `.env`、数据库和与其配套的主密钥；还原正确属主与权限后启动。

升级前记录当前提交 ID，并完成备份。确认 `.env` 中已填写公网 `PUBLIC_BASE_URL` 和 `EGRESS_IPS`，否则服务会拒绝启动。更新源码时保留 `.env` 和 `data/`：Docker 重新执行 `sudo docker compose up -d --build`；systemd 重新安装锁定依赖，再重启服务。升级后复核健康检查、登录和公众号列表。需要回退时还原原代码；如数据格式变化，连同升级前配套数据备份一起恢复。

## 常见问题

| 现象 | 处理 |
| --- | --- |
| 启动提示 `PUBLIC_BASE_URL` 或 `EGRESS_IPS` 未配置 | 按安装说明填写 `http://公网IP:端口` 和服务器公网出口 IPv4 |
| 公网 IP 加端口无法访问 | 核对 `HOST=0.0.0.0`、`PORT`、服务状态，以及云安全组和主机防火墙是否放行该 TCP 端口 |
| 微信 `40164` | 按返回的实际出口 IP 核对该公众号 API IP 白名单 |
| 微信 `40125` / `40013` | 核对 AppSecret / AppID 是否有效且属于同一个公众号 |
| 微信 `48001` / `48002` | 核对公众号的接口权限 |
| HTTP `412` | 此版本已包含请求体 `Content-Length` 修复；确认部署的是本版本，并检查代理链是否改写请求 |
| “此服务配置为 HTTPS” | 默认直连时，将 `PUBLIC_BASE_URL` 改为 `http://公网IP:端口`，保持 `HOST=0.0.0.0`、`TRUST_PROXY=0`；选用 HTTPS 时参考上面的选配说明 |
| “来源或访问地址不允许” | 实际访问地址须与 `PUBLIC_BASE_URL` 的协议、主机和端口一致；使用可选代理时需保留完整 `Host` |
| MCP 返回 `401` | 令牌缺失、已重置或接入已停用；重新复制配置 |
| 直接用浏览器打开 MCP 地址失败 | MCP 端点要求带令牌的协议 POST 请求，应使用 MCP 客户端验证 |
| 容器无法写入数据库 | 核对宿主机 `data/` 的属主是否为 UID 1000、挂载路径及写权限 |

## 开发与仓库结构

```text
src/                 HTTP API、MCP、微信接口、草稿处理、存储
public/              管理网页，无构建步骤
scripts/             初始化管理员密码、语法检查
test/                HTTP / MCP 集成测试与受控微信响应
deploy/              Nginx 与 systemd 模板
.github/             CI、Issue 和 PR 模板
```

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm test
```

本地只用于开发和模拟测试。自动测试通过实际 HTTP 服务和官方 MCP 客户端调用程序，微信接口使用受控响应，不会写入真实公众号。测试入口与正式启动配置分开，不能把测试地址或模拟 IP 用于实际接入。GitHub CI 还检查 Compose 配置并构建 Docker 镜像。贡献说明见 [CONTRIBUTING.md](CONTRIBUTING.md)，安全问题反馈见 [SECURITY.md](SECURITY.md)。

## 许可证

本项目采用 [MIT + NO CLAUDE License（MITNC-1.0）](LICENSE)，自定义 SPDX 标识为 `LicenseRef-MITNC-1.0`。

这是一份源码可用许可，允许符合条款的使用、修改、分发和商用，并排除协议定义的 Anthropic 及相关主体。完整条款以 [LICENSE](LICENSE) 为准。
