# chat.mcloc.cn 重构设计（v2）

## 定位

两台（或多台）**自己的设备**之间互传文字、图片、文件的自用站。
不是公开聊天室 → 数据要留、要有门槛、要能找回来。

## 三条默认决策（2026-12-06，阿尼亚定，可随时回退）

1. **消息绝不落盘**（主人 2026-12-06 明确要求）：消息只存在进程内存
   （每房间环形缓冲，默认 300 条，`CHAT_MEMORY_MESSAGES` 可调），进程重启即清空。
   附件字节临时落盘，按房间 TTL（默认 24h）自动删除。
   **唯一持久化的是元数据**：房间（名字/PIN 摘要/加密开关/TTL）与设备名，
   用 `node:sqlite`（Node ≥22.5 内置，零原生编译）存 `data/meta.db` —— 这样部署重启后不用重新建房。
2. **访问控制**：房间名 + 4 位 PIN。创建房间后拿到一个带 roomId 的链接，
   在另一台设备上打开、输 PIN 即可加入。会话用 HttpOnly cookie（HMAC 签名，服务端无状态存 session）。
3. **加密可选**：房间创建时勾选；开启后客户端 AES-GCM 加密文本与附件字节，服务端只见密文
   （此时服务端搜索关闭，改为本地搜索）。

## 相对旧版的结构性变化

| | 旧版 1.1.x | v2 |
|---|---|---|
| 消息 | 只转发，不落库，刷新即失 | 仍不落盘（内存环形缓冲 300 条），但**多设备同房间共享**、可删除、可本地搜索 |
| 可见范围 | 全局广播，谁打开都能看 | 房间隔离 + PIN |
| 附件 | 24h 自动删，无管理 | 保留 30 天（可配），消息里可重下/删除 |
| 设备 | 无感知 | 设备列表、在线状态、未读计数 |
| 前端 | Element Plus + FontAwesome + 661 行 CSS | 自定义设计系统（CSS 变量 + 内联 SVG），无 UI 库 |

## 数据模型

**落盘（`data/meta.db`，SQLite，仅元数据）**
- `rooms(id, name, pin_salt, pin_hash, enc, attachment_ttl_hours, created_at, last_activity)`
- `devices(id, room_id, name, ua, created_at, last_seen)`

**只在内存（`server/store.js`）**
- 消息：`{id, kind, body, meta, deviceId, deviceName, clientId, createdAt, deletedAt}`，每房间最多 300 条
- 附件索引：`{id, roomId, filename, mime, size, enc, createdAt, deletedAt}`（字节在 `data/attachments/`，TTL 后删除）
- 每设备已读位

`kind`: `text` | `image` | `file` | `system`。
`client_id` 用于幂等重发去重（离线队列重放不会产生重复消息）。

## HTTP API

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/rooms` | 建房 `{name, pin, enc}` → `{roomId, token}` |
| POST | `/api/rooms/:id/join` | 加入 `{pin, deviceName}` → `{token, deviceId, room}` |
| GET | `/api/session` | 当前会话：房间信息 + 设备 + 未读数 |
| GET | `/api/messages?before=&limit=&q=` | 历史（倒序分页） |
| POST | `/api/messages` | 兜底发送（实时优先走 socket） |
| DELETE | `/api/messages/:id` | 软删除（自己发的可删） |
| PATCH | `/api/room` | 改房间名 / 改 PIN / 开关加密 |
| POST | `/api/attachments` | 上传原始字节（header 带 `x-filename/x-mime/x-enc`） |
| GET | `/api/attachments/:id` | 下载（带 cookie 鉴权） |
| GET | `/api/devices` | 设备列表 |
| POST | `/api/read` | 上报已读时间 |
| GET | `/api/health` | 健康检查 + 版本 |

Socket.IO（同一 cookie 鉴权，按 room 分房）：
`message:new` / `message:delete` / `presence` / `typing` / `error`。

## 部署

- 镜像：`node:24-alpine`，非 root 运行，`HEALTHCHECK /api/health`。
- 端口：容器 3000，服务器 `-p 3001:3000`（沿用现网 nginx 反代）。
- **数据卷必须挂载**：`/opt/1panel/www/sites/chat.mcloc.cn/index/data` → `/usr/src/app/data`
  （`chat.db` + 附件都在这里，否则重建容器即丢历史）。
- 发布链沿用：Release vX.Y.Z → GitHub Actions → Docker Hub `androidmumo/chat`。
