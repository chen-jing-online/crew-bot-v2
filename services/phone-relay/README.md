# crew bot 手机/网页远程访问零知识盲中继服务（`crewbot-phone-relay`）

本服务用于在手机或外部浏览器与桌面端 `crew bot` 不在同一局域网时，通过 `wss://relay.zzyxiangnian.xyz` 建立**端到端加密（Noise IKpsk2 + Yamux）**的远程访问隧道，并可选同域托管 Web / PWA 前端静态产物。

## 安全模型（零知识盲转发）

- **不持有任何私钥**：桌面端 P-256 静态私钥仅保存在桌面端本地目录（`userData/phone-remote/`），中继服务器无法解密任何业务数据、聊天记录或模型密钥。
- **不暴露配对凭证**：扫码/链接配对的敏感信息仅放在 `#pair=...` URL Fragment 中，不会出现在 HTTP 请求行、Nginx/Caddy 日志或 Referer 头里；6 位短码查询接口 `POST /api/phone-remote/pair-lookup` 仅按 `SHA-256(shortCode)` 返回公开的 `{ hostId, hostName, remoteStatic, expiresAt }`，绝不存储或返回 `credential` / `deviceToken`，且强制单 IP 每分钟最多 5 次请求（超限返回 `429`）。
- **最小化元数据**：中继仅验证桌面端预共享密钥（`RELAY_AUTH_SECRET`）、手机端准入哈希集合（`SHA-256(adm)`）及通知流只读令牌哈希（`SHA-256(notifyToken)`），不保存设备令牌明文；通知流 `push-stream` 仅转发 AES-256-GCM 密文信封。
- **静态托管安全头**：启用 `WEB_CLIENT_DIR` 时，所有静态响应统一附带严格 `Content-Security-Policy`（禁止内联脚本、禁止 `frame-ancestors`、禁止 `object-src`）、`Referrer-Policy: no-referrer`、`X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`；入口文件（`index.html`、`sw.js`、`manifest.webmanifest`、`theme-init.js`）返回 `Cache-Control: no-cache`，`/assets/*` 哈希资源返回 `Cache-Control: public, max-age=31536000, immutable`。

## 接口一览

| 路径 | 协议 | 说明 |
|---|---|---|
| `GET /healthz` | HTTP | 健康检查，返回 `{ ok, service, version, node, hosts, tunnels, connections }` |
| `POST /api/phone-remote/pair-lookup` | HTTP | 6 位短码盲查询（输入 `{ codeHash }`，返回公开 `{ hostId, hostName, remoteStatic, expiresAt }`，单 IP 5 次/分钟限流） |
| `GET /api/phone-remote/push-stream` | HTTP SSE | 零知识加密通知流（仅接受 `Authorization: Bearer cbnt_...`，禁用查询参数传 token） |
| `WSS /v1/host` | WebSocket (`crewbot-relay.v1`) | 桌面端主动外连的长连接控制通道，上报 `hostId`、`admissionSet`、`notify-*` 及 `pair-lookup-*` |
| `WSS /v1/host/data` | WebSocket (`crewbot-relay.v1`) | 桌面端按需建立的单次加密数据隧道 |
| `WSS /v1/phone` | WebSocket (`crewbot-relay.v1`) | 手机/网页端接入通道；准入校验通过后与桌面端数据隧道盲拼二进制帧 |
| `GET /*` | HTTP（可选） | 当配置 `WEB_CLIENT_DIR`（兼容 `MOBILE_PWA_DIR`）时，同域托管 Web 客户端静态资源与 SPA 回退（排除 `/v1/*` 与 `/api/*`） |

## 环境变量

| 变量名 | 必填 | 默认值 | 说明 |
|---|---|---|---|
| `RELAY_AUTH_SECRET` | **是** | 无 | 桌面端注册鉴权密钥，请使用强随机值（建议 `openssl rand -base64 32`） |
| `HOST` | 否 | `0.0.0.0` | 监听地址 |
| `PORT` | 否 | `8787` | 监听端口 |
| `RELAY_NODE_NAME` | 否 | `relay.zzyxiangnian.xyz` | 节点标识，会展示在桌面端「测试连接」结果中 |
| `WEB_CLIENT_DIR` | 否 | 空 | 可选的 Web 客户端静态构建产物目录（如 `../../out/mobile-pwa` 或容器内 `/app/mobile-pwa`）；未设置时自动回退读取 `MOBILE_PWA_DIR` |
| `MOBILE_PWA_DIR` | 否 | 空 | `WEB_CLIENT_DIR` 的向后兼容别名 |
| `RELAY_MAX_CONNECTIONS` | 否 | `20000` | 全局最大 WebSocket 连接数 |
| `RELAY_MAX_HOSTS` | 否 | `2000` | 最大在线桌面端数量 |
| `RELAY_MAX_TUNNELS` | 否 | `10000` | 全局最大并发数据隧道数 |
| `RELAY_MAX_TUNNELS_PER_HOST` | 否 | `16` | 单台桌面端最大并发数据隧道数 |
| `RELAY_UNCLAIMED_TIMEOUT_MS` | 否 | `10000` | 桌面端认领数据隧道的超时毫秒数（超时返回 `4408`） |
| `RELAY_RATE_LIMIT_PER_MIN` | 否 | `120` | 单 IP 每分钟新建 WebSocket 连接上限（超限返回 `4429`） |
| `RELAY_MAX_SOCKETS_PER_IP` | 否 | `128` | 单 IP 最大同时活跃 WebSocket 连接数 |
| `RELAY_PING_INTERVAL_MS` | 否 | `20000` | WebSocket 心跳探测间隔（毫秒） |

## `zzyxiangnian.xyz` 手动三步上线指南

> **合规提示**：**若 `zzyxiangnian.xyz` 解析至中国大陆服务器，上线前须确认所用子域名已在 ICP 备案范围内**。

### 第 1 步：构建 Web 客户端静态产物并准备环境配置

在仓库根目录执行构建，产物将输出至 `out/mobile-pwa/`：

```bash
bun run build:mobile-pwa
```

生成强随机鉴权密钥，配置 `WEB_CLIENT_DIR` 指向 `out/mobile-pwa/`（或将其上传到目标服务器的对应目录）：

```bash
cat <<'EOF' > services/phone-relay/.env
RELAY_AUTH_SECRET=$(openssl rand -base64 32)
RELAY_NODE_NAME=relay.zzyxiangnian.xyz
WEB_CLIENT_DIR=/opt/crewbot/out/mobile-pwa
EOF
```

### 第 2 步：启动中继与静态托管服务

**方式 A：直接通过 Bun 运行（指向本地 `out/mobile-pwa/`）**

```bash
export HOST=127.0.0.1
export PORT=8787
export RELAY_AUTH_SECRET="替换为强随机密钥"
export RELAY_NODE_NAME="relay.zzyxiangnian.xyz"
export WEB_CLIENT_DIR="$(pwd)/out/mobile-pwa"

bun run --cwd services/phone-relay start
curl -fsS http://127.0.0.1:8787/healthz
```

**方式 B：通过 Docker Compose 运行**

确保宿主机 `out/mobile-pwa/` 已构建并挂载至容器内的 `/app/mobile-pwa`（将 `WEB_CLIENT_DIR` 设为 `/app/mobile-pwa`）：

```bash
cd services/phone-relay
docker compose up -d --build
curl -fsS http://127.0.0.1:8787/healthz
```

### 第 3 步：配置 `zzyxiangnian.xyz` HTTPS / WSS 反向代理（二选一）

#### 方案 A：Caddy（推荐，自动签发并续期 TLS 证书）

将以下配置写入 `/etc/caddy/Caddyfile` 并执行 `sudo systemctl reload caddy`：

```caddyfile
relay.zzyxiangnian.xyz {
    encode zstd gzip

    header {
        Strict-Transport-Security "max-age=31536000; includeSubDomains"
    }

    reverse_proxy 127.0.0.1:8787 {
        flush_interval -1
        header_up X-Real-IP {remote_host}
        header_up X-Forwarded-For {remote_host}
    }
}
```

#### 方案 B：Nginx（手动配置 TLS 证书）

将以下配置保存为 `/etc/nginx/sites-available/crewbot-relay.conf`，替换证书路径后执行 `sudo nginx -t && sudo systemctl reload nginx`：

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    listen 80;
    listen [::]:80;
    server_name relay.zzyxiangnian.xyz;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name relay.zzyxiangnian.xyz;

    ssl_certificate     /etc/letsencrypt/live/relay.zzyxiangnian.xyz/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/relay.zzyxiangnian.xyz/privkey.pem;
    ssl_protocols       TLSv1.2 TLSv1.3;
    ssl_prefer_server_ciphers on;

    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;

    # WebSocket 盲中继端点（桌面端 /v1/host、/v1/host/data 与客户端 /v1/phone）
    location /v1/ {
        proxy_pass http://127.0.0.1:8787;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
        proxy_buffering off;
    }

    # SSE 零知识通知流与 6 位码盲查询（关闭缓冲以保证实时推送，透传真实 IP 供 5 req/min 限流）
    location /api/phone-remote/ {
        proxy_pass http://127.0.0.1:8787;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 3600s;
        proxy_buffering off;
    }

    # 健康检查
    location = /healthz {
        proxy_pass http://127.0.0.1:8787/healthz;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
    }

    # 同域托管 Web 客户端静态产物（CSP、Referrer-Policy 与 Cache-Control 由中继服务统一输出）
    location / {
        proxy_pass http://127.0.0.1:8787;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

### 桌面端接入配置

在桌面端 **设置 → 账号与偏好 → 手机远程访问** 中填入：

- **中继地址**：`wss://relay.zzyxiangnian.xyz`
- **中继鉴权密钥**：第 1 步生成的 `RELAY_AUTH_SECRET`
- **Web / PWA 地址（可选）**：`https://relay.zzyxiangnian.xyz`（由中继同域托管 `out/mobile-pwa/`）

点击 **测试连接** 确认延迟与节点名正常，然后点击 **开始配对** 即可通过 6 位配对码或扫码/配对链接连接。
