# chat v2 —— 前端构建 + Node 24 运行时（node:sqlite 内置，无需原生编译）
FROM node:24-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY index.html vite.config.mjs ./
COPY src ./src
RUN npm run build

FROM node:24-alpine AS runner
ENV NODE_ENV=production \
    CHAT_DATA_DIR=/usr/src/app/data
ARG APP_VERSION=dev
ENV APP_VERSION=${APP_VERSION}
WORKDIR /usr/src/app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

COPY server ./server
COPY --from=builder /app/dist ./dist

# 数据目录（房间/设备元数据 + 临时附件字节）——部署时挂载到宿主机
RUN mkdir -p /usr/src/app/data && chown -R node:node /usr/src/app
USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=4s --start-period=8s --retries=3 \
    CMD wget -qO- http://127.0.0.1:3000/api/health >/dev/null 2>&1 || exit 1

CMD ["node", "server/index.js"]
