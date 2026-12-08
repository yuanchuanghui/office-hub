# OfficeHub 功能与选定配置更新

本包更新前后端代码，并合并本地的表格巡检、智能机器人、聊天查表规则、机器人分组和自动化分组。关联表格及群机器人一并带入。服务器已有的同 ID 表格、群机器人及 WPS 授权保留，不覆盖其线上数据和凭据。服务器账号、会话、自动化任务、客户功能和运行历史保持原状。

此包包含本地配置和加密密钥，必须放在 `/www/backup/office-hub/` 等非公开目录，不要解压到网站根目录或公开分享。

1. 将 ZIP 上传至 `/www/backup/office-hub/`，解压到一个新目录。该目录下应直接看到 `migration-manifest.json`、`scripts/` 和 `frontend/`。
2. 在解压目录执行预检查：`node scripts/apply-baota-update.cjs --source "$PWD" --target /www/wwwroot/office-hub --dry-run`。确认报告包含 `tableBots:1`、`tableChatRules:1`、`inspections:2`，且无异常跳过。
3. 停止**唯一**的 OfficeHub Node/PM2 进程，确认 `curl http://127.0.0.1:8788/api/health` 已无法连接；其他网站的进程不要动。
4. 在解压目录执行正式更新：`node scripts/apply-baota-update.cjs --source "$PWD" --target /www/wwwroot/office-hub --apply`。程序会先备份服务器现有数据和代码，再复制新版代码并合并选定配置；输出 `backup` 路径。
5. 若包内 `package-lock.json` 与服务器原版不同，在项目目录执行 `npm ci --omit=dev`。使用原有 PM2/宝塔项目启动 OfficeHub，不要创建第二个实例。
6. 验证 `curl http://127.0.0.1:8788/api/health` 返回 `ready:true`；检查 `curl -I http://127.0.0.1:8082/inspection-ui.js` 的 Content-Type 为 JavaScript；浏览器强制刷新后，进入「自动化 → 表格巡检」和「办公资料 → 聊天查表回复」。

如果正式更新失败，原服务器备份在输出的 `backup` 目录；不要反复执行解压覆盖数据。把错误与备份路径发回，以便恢复。此包是打包时的快照，本地后续修改不会自动同步。
