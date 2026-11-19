# 宝塔部署与恢复补充

本配置针对同一台服务器上的宝塔 Nginx → Node.js，不适用于未调整的 Docker 跨容器地址。

## 构建与启动

在项目根目录执行 `npm ci --omit=dev`、`npm run build`。宝塔 Node 项目工作目录选择项目根目录，启动文件选择 `backend/server.js`，只运行一个实例。网站根目录选择 `/www/wwwroot/OfficeHub/frontend/dist`，不要选择项目根目录。前端不依赖 Node 运行，Nginx 直接返回构建文件；只有 `/api/` 转发到后端。完整片段见 `deploy/nginx-baota.conf`。

本地使用 `npm run dev`，前端地址 `http://localhost:5173`。数据目录及 `.encryption-key` 不变。部署时必须上传根目录、backend、shared、scripts 和 frontend/dist。

## 应用环境变量

可参考 `deploy/baota.env.example`。在宝塔 Node 项目的环境配置中设置（或通过 Node 的 --env-file 加载文件），普通 node backend/server.js 不会自动读取 .env：

```ini
NODE_ENV=production
HOST=127.0.0.1
PORT=8787
OFFICEHUB_TRUSTED_PROXIES=127.0.0.1,::1
OFFICEHUB_ALLOWED_ORIGINS=https://你的实际域名
DB_DRIVER=mysql
```

同时配置 MYSQL_HOST、MYSQL_PORT、MYSQL_DATABASE、MYSQL_USER、MYSQL_PASSWORD 和 DATA_DIR。DATA_DIR 必须是持久目录，保留原 `.encryption-key`。

如果希望首次启动自动带入本地配置，可额外设置：

```ini
OFFICEHUB_AUTO_MIGRATE_JSON=true
```

启动时会把 `DATA_DIR/officehub.json` 导入空 MySQL。也可以用 `OFFICEHUB_MIGRATION_SOURCE` 指定 JSON 的绝对路径。自动迁移只在目标库没有业务数据时执行；目标库已有任务、账号、连接或运行记录时会停止并拒绝覆盖，避免误删线上数据。迁移成功后重复重启不会再次导入。

部署前仍应备份 `officehub.json` 和 `.encryption-key`。如果不启用自动迁移，也可以使用 `scripts/migrate-json-to-mysql.js` 手动迁移。

## Nginx 反向代理

在已配置 HTTPS 的站点内配置以下 location，避免与宝塔生成的重复 location 冲突：

```nginx
root /www/wwwroot/OfficeHub/frontend/dist;
index index.html;
client_max_body_size 3m;
location /api/ {
    proxy_pass http://127.0.0.1:8787;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 60s;
}
location / { try_files $uri $uri/ =404; }
```

单层代理覆盖转发头，应用只信任明确配置的代理 IP。不要将信任列表配置为所有来源。存在 CDN、多层代理时须单独配置可信链，不可直接相信客户端传入的转发头。默认信任列表为空，直接访问应用时转发头不影响限流和审计 IP。配置依据：https://nginx.org/en/docs/http/ngx_http_proxy_module.html

## 数据库故障恢复

应用每10秒检查 MySQL 实例锁连接。临时断线、连接拒绝、超时、死锁等故障会暂停业务操作和调度，健康接口返回503。等待进行中的请求和发送结束后，关闭旧连接、重新取得单实例锁、从 MySQL 重新加载数据，处理遗留执行记录并落库，完成后恢复服务。

恢复失败按30、60、120、240、300秒退避重试。权限不足、SQL结构错误等非临时故障不会无限自动恢复，应修正配置后重启。JSON 模式不自动恢复写入故障。结果不明的发送仍需管理员确认，绝不自动重发。

## 超级管理员忘记密码

1. 在宝塔停止 OfficeHub Node 项目，保留数据库运行。
2. 进入项目目录，使用与应用相同的数据库环境和 DATA_DIR。若使用 .env：

```sh
node --env-file=.env scripts/reset-superadmin.cjs 管理员邮箱
```

3. 按提示输入两次新密码，输入不显示，密码6—128位。不要把密码作为命令行参数或写入 shell 历史。
4. 成功后启动 Node 项目，用原邮箱和新密码登录。

工具只重置已有超级管理员，不创建账号、不升级普通成员。操作会撤销该账号所有会话并写入审计；服务仍占用数据库或数据目录时拒绝执行。恢复命令不会发送机器人消息。自动化可显式使用 --password-stdin，从安全输入源传入两行一致的新密码；不要通过可记录的 echo 命令传入真实密码。
