# WeChat_publisher

写好的公众号文章直接推送到公众号草稿箱里。

[这个工具能做什么](#这个工具能做什么) · [怎么使用](#怎么使用) · [怎么安装](#怎么安装)

## 这个工具能做什么

把写好的文章、封面和配图交给 Agent，Agent 通过 MCP 调用 WeChat_publisher，完成排版、图片上传和草稿创建。服务会读回草稿核对内容，你再到微信后台预览，并决定何时发布。

- 管理多个公众号，每个公众号有独立的 MCP 地址和接入令牌。
- 支持 Markdown 和 HTML 图文，处理封面及正文配图。
- 查看连接状态、服务器白名单 IP 和每篇文章的入库记录。
- 按提交 ID 处理重复请求，区分已核对、待核对和结果不确定的草稿。

![WeChat_publisher 工作流程：部署到具有固定公网 IP 和 HTTPS 入口的云服务器，文章与图片经 Agent 进入公众号草稿箱，并读回核对](docs/images/workflow.png)

## 怎么使用

### 使用前提

**正常使用需要一台具有固定公网 IPv4 的云服务器，以及可从公网访问的 HTTPS 入口；域名可选。** 可以通过 `https://公网IP` 或 `https://域名` 访问，证书须与使用的 IP 或域名匹配。Agent 连接这个服务，由服务器访问微信接口。

如果要在本地电脑实际运行，电脑也必须具备固定公网 IPv4 出口，并提供 Agent 可访问的 HTTPS 入口。普通局域网电脑只启动一个本地端口，不能完成这里的远程接入。

公众号 API IP 白名单填写的是**服务访问微信时的公网出口 IPv4**。`127.0.0.1`、`192.168.x.x` 等回环或内网地址不能填写；域名解析 IP 与公网出口 IP 不一致时，以实际出口为准。

准备好有权管理的公众号 AppID、AppSecret，并确认公众号具备草稿和素材接口权限。Agent 需要支持 Streamable HTTP MCP 和自定义 `Authorization` 请求头。尚未部署时，先按[怎么安装](#怎么安装)完成安装。

### 1. 首次创建管理员密码

安装后首次启动，打开服务日志中给出的初始化链接，在网页创建一个至少 12 个字符的管理员密码，再输入一次确认。这个密码统一管理整个后台和所有公众号，只需创建一次。

以后直接打开部署后的 HTTPS 地址，用自己设置的管理员密码登录。需要修改时，点击侧边栏的齿轮按钮（“修改管理员密码”）。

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

![查看 MCP 配置：复制给 Agent 的指令、HTTPS 地址和授权信息](docs/images/usage-mcp.png)

每个公众号的配置结构如下；具体值应直接从工作台复制：

```json
{
  "mcpServers": {
    "wechat-example": {
      "type": "http",
      "url": "https://publish.example.com/mcp/ACCOUNT_ID",
      "headers": {
        "Authorization": "Bearer YOUR_MCP_TOKEN"
      }
    }
  }
}
```

上面的域名仅作示例；使用公网 IP 部署时，工作台会生成对应的 `https://公网IP/mcp/ACCOUNT_ID` 地址。使用自定义 HTTPS 端口时，地址也包含该端口。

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

源码仓库：[GaeainCloud/WeChat_publisher](https://github.com/GaeainCloud/WeChat_publisher)。也可以下载源码 ZIP 后解压。

| 项目 | 要求 |
| --- | --- |
| 服务器 | Linux 云服务器，具有固定公网 IPv4，能访问微信接口 |
| 公网入口 | 公网 IP 或解析到服务器的域名，配有与访问地址匹配的有效 HTTPS 证书 |
| 运行环境 | Node.js **24.12 或以上**、pnpm **10.32.1**；Docker 部署时无需在宿主机安装 Node.js |
| HTTPS 入口配置 | 可复用同机已有的 HTTPS 反向代理；仓库提供 Nginx 示例，不限定必须使用 Nginx |

`127.0.0.1:4210` 只是云服务器内部的监听地址；网页和 Agent 使用公网 HTTPS 地址，微信白名单使用服务器公网出口 IP。

当前应用自身只监听 HTTP，并要求网页和 MCP 从 HTTPS 入口访问，所以仍需由同机代理提供 HTTPS。有没有域名不影响这一点；仅开放应用端口、直接访问 `http://公网IP:4210` 不适用于当前版本。

### 用 Agent 部署到云服务器

适用于能够通过终端或 SSH 操作服务器的 Agent。先把源码仓库地址、目标服务器和预期访问地址交给它；访问地址可使用公网 IP 或域名。SSH 密钥通过 Agent 的连接配置提供，不放进仓库。

把下面这段发给 Agent，并替换方括号中的内容：

```text
请把 WeChat_publisher 部署到我的云服务器，按仓库 README 执行。

仓库：https://github.com/GaeainCloud/WeChat_publisher.git
版本：[指定 tag / 提交 ID；首次部署可选 main]
服务器：[具有固定公网 IPv4 的云服务器，填写已配置的 SSH 主机别名或登录方式]
公网访问地址：[https://公网IP 或 https://域名，可带 HTTPS 端口]
部署方式：[Docker Compose 或 Node.js + systemd，二选一]
部署目录：/opt/WeChat_publisher
应用监听：127.0.0.1:4210

先读取仓库 README、.env.example、compose.yaml 和 deploy/ 中的模板。
确认服务器具有固定公网 IPv4 并可从公网访问 HTTPS 入口。核实已有运行环境、端口占用和 HTTPS 代理，复用可用环境；只配置本服务，保留其他站点、服务和数据。
使用单独的数据目录。配置 PUBLIC_BASE_URL 为上面的 HTTPS 访问地址，核实实际公网 IPv4 出口后填写 EGRESS_IPS。
使用公网 IP 时配置包含该 IP 的有效证书，无需购买域名或配置 DNS；使用域名时核实解析和对应证书。配置证书自动续期，并让 HTTPS 入口在续期后加载新证书。
首次启动后把一次性初始化链接交给我，由我在网页创建统一的管理员密码；需要我配置证书、公众号白名单或域名解析时，给出具体操作位置。
复用同机已有的 HTTPS 反向代理；没有时可采用仓库 Nginx 模板。转发到 127.0.0.1:4210，保留包含端口的 Host 和 Authorization，设置 X-Forwarded-Proto；对应启用 TRUST_PROXY=1。
运行服务，核实 HTTPS healthz、网页登录和服务重启后的数据保留情况。不要把 AppSecret、管理员密码、MCP 令牌或 .env 内容写入提交、日志或交付说明。
交付访问地址、部署版本、服务管理命令、实际出口 IP、备份位置和验证结果。
如果尚未添加真实公众号，说明公众号联调尚未完成；不要将健康检查成功当作草稿写入成功。
```

部署完成后，按[怎么使用](#怎么使用)配置公众号和 Agent。Agent 具备远程 MCP 配置能力时，可以直接接收工作台中的“复制给 Agent”指令；否则手动添加地址和请求头。

### 手动部署

以下以 Linux 云服务器、同机 HTTPS 代理为例，公网 IP 和域名都适用。Docker 和 systemd **二选一**；不要让两个实例同时使用同一个数据库或端口。

#### 1. 准备公网服务器、访问地址、证书和代码

1. 确认云服务器具有固定公网 IPv4，能访问微信接口。直接使用公网 IP 时无需 DNS；选用域名时，将域名解析到服务器。云安全组和主机防火墙放行 HTTPS 入口端口，通常是 443；证书验证或 HTTP 跳转需要 80 时一并配置。应用端口 4210 仅监听回环地址。
2. 准备与访问地址匹配的 HTTPS 证书：用 IP 访问时，证书须包含该 IP；用域名访问时，证书须包含该域名。可复用已有证书或使用支持相应类型的 ACME 客户端，并配置自动续期。
3. 安装或复用 Git、同机 HTTPS 代理，以及所选方式需要的 Docker Engine + Compose 插件，或 Node.js + pnpm。已有可用代理时无需另装 Nginx。Node.js 必须包含 `node:sqlite`，满足上面的版本要求。
4. 检查 `127.0.0.1:4210` 是否空闲。如改端口，同时修改 `.env` 和代理的上游地址。

无域名时可申请公网 IP 证书。Let's Encrypt 已提供 IP 证书，Certbot 的申请方式见[官方说明](https://letsencrypt.org/2026/03/11/shorter-certs-certbot)。这类证书有效期约 6 天，需要自动续期并在续期后重新加载；已有域名证书不能直接当作 IP 证书使用。

以下命令将源码下载到 `/opt/WeChat_publisher`。已有该目录时，先确认它的用途；已有实例的升级请看[备份与更新](#备份与更新)。

```sh
sudo git clone https://github.com/GaeainCloud/WeChat_publisher.git /opt/WeChat_publisher
cd /opt/WeChat_publisher
sudo cp .env.example .env
sudo chmod 600 .env
sudoedit .env
```

将 `.env` 设置为：

```dotenv
HOST=127.0.0.1
PORT=4210
PUBLIC_BASE_URL=https://publish.example.com
DATA_DIR=./data
EGRESS_IPS=填入核实后的公网IPv4
TRUST_PROXY=1
```

使用域名时，把 `publish.example.com` 替换为自己的域名；使用 IP 时，把整个地址改为 `https://你的公网IP`。如果 HTTPS 入口使用自定义端口，则写成 `https://你的公网IP:端口` 或 `https://你的域名:端口`。这些中文占位文字和示例域名都必须替换为实际值。

`PUBLIC_BASE_URL` 只包含协议和主机，可带端口，不带路径、查询参数或账号密码。`EGRESS_IPS` 填核实后的公网出口 IPv4，多个固定出口用英文逗号分隔。

可以在服务器上用 `curl -4 https://api.ipify.org` 辅助确认出口；登录工作台后还需用“检测连接”核实微信实际看到的出口。若使用 NAT、EIP 或分流路由，以访问微信的路径为准。`EGRESS_IPS` 必须在启动前填写，不能留空或填写内网 IP。工作台中的“检测出口 IP”用于复核当前出口，不代替公网服务器和固定 IP 的部署条件。

#### 2A. Docker Compose 方式

仓库的 Compose 使用 Linux `host` 网络，应用依旧只监听 `127.0.0.1`，与同机 HTTPS 代理配合。此模板面向 Linux 云服务器，参见 [Docker host 网络说明](https://docs.docker.com/engine/network/drivers/host/)。

```sh
cd /opt/WeChat_publisher
sudo docker compose build
sudo install -d -m 700 -o 1000 -g 1000 data
sudo docker compose up -d
sudo docker compose ps
```

首次启动后的管理员密码创建方式见[创建管理员密码](#4-创建管理员密码)。已有密码和数据时，重启会继续使用。

容器内使用非 root 的 `node` 用户（UID 1000），`./data` 挂载到 `/app/data`，数据库和主密钥保存在宿主机。`DATA_DIR` 在容器内固定为 `/app/data`，不需要改 Compose 文件中的路径。

```sh
sudo docker compose logs --tail=100 wechat_publisher
sudo docker compose restart wechat_publisher
sudo docker compose stop wechat_publisher
```

#### 2B. Node.js + systemd 方式

先核实全机可用的 Node.js 和 pnpm；示例 systemd 配置默认 Node 路径为 `/usr/bin/node`。

```sh
node --version
pnpm --version
command -v node
command -v pnpm
sudo useradd --system --user-group --home-dir /opt/WeChat_publisher --shell /usr/sbin/nologin wechat_publisher
sudo chown -R wechat_publisher:wechat_publisher /opt/WeChat_publisher
sudo -u wechat_publisher -H bash -c 'cd /opt/WeChat_publisher && pnpm install --prod --frozen-lockfile'
sudo cp deploy/wechat_publisher.service /etc/systemd/system/wechat_publisher.service
sudoedit /etc/systemd/system/wechat_publisher.service
```

`wechat_publisher` 用户已存在时跳过创建。确认该用户能执行 Node.js 和 pnpm；如果它们只安装在个人的 nvm 目录中，使用对服务用户可访问的已有运行时或系统安装位置，并把 `ExecStart` 中的 `/usr/bin/node` 改为实际绝对路径。自定义部署目录时也要同步修改 `WorkingDirectory`、`.env` 路径和入口文件路径。

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now wechat_publisher
sudo systemctl status wechat_publisher --no-pager
sudo journalctl -u wechat_publisher -n 100 --no-pager
```

常用操作：`sudo systemctl restart wechat_publisher` 重启，`sudo systemctl stop wechat_publisher` 停止。

#### 3. 配置 HTTPS 入口

已有同机 HTTPS 代理时，在其中添加本服务即可，无需再安装 Nginx。代理需要转发到 `http://127.0.0.1:4210`，保留原始 `Host`（含非默认端口）和 `Authorization`，并设置 `X-Forwarded-Proto: https`。请求体上限至少为 16 MB，代理超时至少为 180 秒。

使用 Nginx 时，可以采用仓库模板：

```sh
sudo cp deploy/nginx.conf.example /etc/nginx/conf.d/wechat_publisher.conf
sudoedit /etc/nginx/conf.d/wechat_publisher.conf
sudo nginx -t
sudo systemctl reload nginx
```

将两个 `server_name` 都改为实际访问的公网 IP 或域名，并填写对应证书链和私钥路径；这些路径不要求使用模板中的示例目录。应用端口改过时同步修改 `proxy_pass`；HTTPS 端口改过时同步修改 `listen`、HTTP 跳转目标和 `PUBLIC_BASE_URL`。

用 IP 访问时，客户端通常不发送域名 SNI，443 监听地址的默认证书必须是该 IP 的证书。独立服务器只有这一个 HTTPS 站点时，它会成为默认站点；同一监听地址已有多个站点时，需要核实默认站点配置，可在本服务的 `listen 443 ssl` 后添加 `default_server`，但不能与现有默认站点重复或直接覆盖其他站点的用途。参见 [Nginx HTTPS 配置说明](https://nginx.org/en/docs/http/configuring_https_servers.html)。

保留模板中的转发头、16 MB 请求体上限和 180 秒代理超时。只有 `nginx -t` 成功后才重载。证书申请和续期使用 HTTP 验证时，按 ACME 客户端说明配置验证路径，并在续期成功后重载 HTTPS 代理。

`TRUST_PROXY=1` 只信任回环地址上的代理，适用于上述 Nginx 拓扑。使用远端负载均衡、CDN 或容器桥接代理时，需单独核实可信代理链和 HTTPS 转发方式，不要直接开放应用端口来绕过来源校验。

#### 4. 创建管理员密码

首次运行且尚未设置管理员密码时，服务日志会给出一次性初始化链接。根据安装方式查看日志：

```sh
# Docker Compose
sudo docker compose logs --tail=50 wechat_publisher

# systemd
sudo journalctl -u wechat_publisher -n 50 --no-pager
```

打开日志中带有 `/#setup=...` 的 HTTPS 链接，在网页输入并确认自己的管理员密码。设置成功后直接进入后台，以后使用普通 HTTPS 地址和这个密码登录，统一管理所有公众号。

密码保存在持久化数据目录中，重启或升级不会要求重新创建。已设置密码后初始化链接失效；如果尚未设置密码就重启，请使用最新启动日志中的链接。

如需在首次启动前通过终端预设密码，Node.js 部署可执行 `pnpm setup`，Docker 部署可执行 `sudo docker compose run --rm wechat_publisher node scripts/setup.js`。已有密码时，初始化脚本不会覆盖它。

#### 5. 验证部署

把下面的地址替换为 `.env` 中的 `PUBLIC_BASE_URL`，无域名时使用配置好的 HTTPS 公网 IP 地址：

```sh
curl --fail https://publish.example.com/healthz
```

预期返回 `{"status":"ok","version":"0.1.0"}`。再在浏览器打开同一个公网地址，用刚设置的密码登录。网页可登录与健康检查通过，表示基础部署可用；真实公众号入库需按[怎么使用](#怎么使用)完成配置和实际提交核对。

## 配置

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | 云服务器内部的应用监听地址，供同机 HTTPS 代理转发 |
| `PORT` | `4210` | 应用端口 |
| `PUBLIC_BASE_URL` | 无，必填 | 公网可访问的 HTTPS IP 或域名地址，可带端口，供网页和远程 MCP 共用 |
| `DATA_DIR` | `./data` | 数据目录；Compose 中固定为 `/app/data` 并挂载宿主机 `./data` |
| `EGRESS_IPS` | 无，必填 | 服务器核实后的固定公网 IPv4 出口，多个用英文逗号分隔 |
| `TRUST_PROXY` | `0` | `1` 只信任同机回环代理；其他值不信任转发头 |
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
| 启动提示 `PUBLIC_BASE_URL` 或 `EGRESS_IPS` 未配置 | 按安装说明填写公网 HTTPS 入口和服务器固定公网 IPv4；不能使用回环或内网地址 |
| 微信 `40164` | 按返回的实际出口 IP 核对该公众号 API IP 白名单 |
| 微信 `40125` / `40013` | 核对 AppSecret / AppID 是否有效且属于同一个公众号 |
| 微信 `48001` / `48002` | 核对公众号的接口权限 |
| HTTP `412` | 此版本已包含请求体 `Content-Length` 修复；确认部署的是本版本，并检查代理链是否改写请求 |
| “此服务仅接受 HTTPS 连接” | 检查 `PUBLIC_BASE_URL`、HTTPS 代理的 `X-Forwarded-Proto` 和同机代理的 `TRUST_PROXY=1` |
| “来源或访问地址不允许” | 实际访问的 IP、域名或端口与 `PUBLIC_BASE_URL` 不一致，或代理没有保留完整 `Host` |
| 用 IP 访问时证书不匹配 | 核对证书是否包含该 IP，以及 HTTPS 入口是否在无 SNI 时返回正确的 IP 证书 |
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

[GNU AGPL v3.0](LICENSE)，SPDX 标识为 `AGPL-3.0-only`。修改本项目并通过网络提供服务时，请按许可证要求向使用者提供对应版本的源代码；完整条款以 [LICENSE](LICENSE) 为准。
