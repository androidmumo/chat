# chat v2 · 两台设备互传

在自己两台（或多台）设备之间传文字、图片、文件的自用站。整套重写：交互、UI、后端都换掉了，
不再依赖 Element Plus / FontAwesome / crypto-js / multer。

线上：<https://chat.mcloc.cn>

## 三个核心事实

1. **消息不落盘**：只存在服务进程内存里（每房间最近 300 条），重启即清空。
   附件字节临时写盘，按房间 TTL（默认 24 小时）自动删除。
2. **只有元数据持久化**：房间（名字 / PIN 摘要 / 加密开关）与设备名存在 `data/meta.db`，
   所以部署重启后不用重新建房、重输 PIN。
3. **房间隔离 + 4 位 PIN**：建房后拿到一个 `?room=<id>` 链接，在另一台设备上打开、输 PIN 加入。
   可选开启端到端加密（AES-GCM，口令只在设备本地，服务端只见密文）。

## 功能

- 文本 / 图片 / 任意文件互传，**粘贴（Ctrl+V）与拖拽**直接发送，图片自动出缩略图、点击放大
- 多设备在线状态、已读、新消息浏览器通知
- 消息删除（只能删自己的）、一键复制、内存内搜索（`/` 快捷键）
- 深/浅色跟随系统、手机/平板/桌面三档布局、Enter 发送 · Shift+Enter 换行
- 按「发送设备 + 时间」合并时间戳，长时间连续消息不重复显示时间

## 本地开发

```bash
npm install
npm run dev          # 前端 Vite http://localhost:5173，后端另开一个
npm start            # 后端 http://localhost:3000（需先 npm run build 才有页面）
```

后端零平台依赖，只要求 **Node ≥ 22.5**（用内置 `node:sqlite`）。

```bash
CHAT_DATA_DIR=/tmp/chat-data PORT=3100 CHAT_COOKIE_SECURE=0 node server/index.js
BASE=http://127.0.0.1:3100 node scripts/smoke.mjs     # 28 项后端冒烟测试
```

冒烟测试里包含一条硬约束：**发送的消息正文不得出现在 `meta.db` 里**（守住"不持久化"）。

## 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `PORT` | `3000` | 监听端口 |
| `CHAT_DATA_DIR` | `<repo>/data` | 元数据库 + 临时附件目录 |
| `CHAT_MEMORY_MESSAGES` | `300` | 每房间内存中保留的消息条数 |
| `CHAT_MAX_UPLOAD_MB` | `64` | 单附件上限 |
| `CHAT_COOKIE_SECURE` | `1` | 置 `0` 时 cookie 不带 Secure（本地 http 调试用） |
| `CHAT_SECRET` | 自动生成 | 会话签名密钥，默认写入 `data/secret.key` |
| `APP_VERSION` | `dev` | 展现在 `/api/health` |

## API 速览

`POST /api/rooms`（建房）· `POST /api/rooms/:id/join`（加入）· `GET /api/session`（软鉴权）
· `GET|POST /api/messages` · `DELETE /api/messages/:id` · `PATCH /api/room`
· `POST /api/attachments`（原始字节，header 带 `x-filename/x-mime/x-enc`）
· `GET /api/attachments/:id` · `GET /api/devices` · `POST /api/read` · `GET /api/health`

实时：Socket.IO（同一 cookie 鉴权，按房间分房）`message:new` / `message:delete` / `presence` / `typing` / `room:update`。

## 部署

```bash
docker run -d --name chat --restart on-failure \
  -p 3001:3000 \
  -v /opt/1panel/www/sites/chat.mcloc.cn/index/data:/usr/src/app/data \
  androidmumo/chat:vX.Y.Z
```

**必须挂 data 卷**，否则容器重建后房间元数据丢失（消息本来就不持久化，丢的只是房间与设备名）。

发布链：GitHub Release（tag `vX.Y.Z`）→ Actions 构建并推 Docker Hub `androidmumo/chat`；
alpha tag（含 `-`）只推完整版本号，不覆盖 `latest`。

## 数据与隐私

- 服务端数据库里只有：房间名、PIN 的 scrypt 摘要、加密开关、设备名 + UA、时间戳
- 没有消息正文、没有图片字节（附件只在 `data/attachments/` 短暂存在并按时过期）
- 加密房间：文本与附件在浏览器内 AES-GCM 加密，服务端拿到的是密文
