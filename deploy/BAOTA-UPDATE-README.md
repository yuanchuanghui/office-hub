# OfficeHub 宝塔更新包（现有 JSON 站点）

适用现有 `/www/wwwroot/office-hub`、宝塔 Node 项目、Nginx 8082 → Node 8788、JSON 存储。此包携带打包时的本地配置：机器人、表格副本、自动化、巡检和聊天查询规则。它不会覆盖宝塔的账号、历史运行记录、会话、原加密密钥、`.env` 或 `deploy/baota-runtime.json`。导入器会将本地连接凭据重新加密到服务器原密钥。

## 上传及检查

1. 在宝塔「文件」中把 ZIP 上传到 `/www/backup/office-hub/`，不要上传到 Nginx 网站根目录 `frontend/dist`。压缩包包含密钥，请勿公开分享。
2. 解压到 `/www/backup/office-hub/OfficeHub-update-<时间>/`，保证该文件夹内直接包含 `migration-manifest.json` 和 `scripts/`。
3. 宝塔终端运行（将包目录替换为实际目录）：

```bash
export PATH=/www/server/nodejs/v24.16.0/bin:$PATH
cd /www/backup/office-hub/OfficeHub-update-<时间>
node scripts/apply-baota-update.cjs --source "$PWD" --target /www/wwwroot/office-hub --dry-run
```

看到 `ok:true`、配置数量和跳过项后，再进行切换。若账号邮箱不匹配，WPS 授权会跳过；应先核对服务器账号，不要强行替换账号。

只同步部分功能时，在预检查和正式导入命令后都加相同的 `--only` 参数。例如只同步聊天查询规则和相关表格、机器人：`--only chat`；只同步自动化：`--only automation`；只同步表格巡检：`--only inspections`；多个功能写成 `--only chat,inspections`。也可选 `customers`。不写 `--only` 才会导入全部本地配置。未选功能的服务器规则不会改变；选中功能依赖的连接会一并导入，预检查会列出具体数量。

## 一次切换

1. 在宝塔 Node 项目页面停止 `office-hub`。若终端 PM2 中另有同目录的 OfficeHub 进程，也必须先确认并停止那一份；其他网站不要动。确保 `curl http://127.0.0.1:8788/api/health` 已无法连接。
2. 在同一个解压目录运行：

```bash
node scripts/apply-baota-update.cjs --source "$PWD" --target /www/wwwroot/office-hub --apply
```

导入器会检查服务锁、校验包文件、备份服务器原数据与待替换代码到 `/www/backup/office-hub/before-update-...`，合并本地配置并保留服务器账号、历史和密钥。**不要直接把压缩包解压到网站项目根目录；必须运行导入器。**

3. 若本包依赖与服务器不一致，在项目目录运行 `npm ci --omit=dev`；然后在宝塔启动原 `office-hub` 项目。不要新建第二个 Node 项目。
4. 核验 `http://127.0.0.1:8788/api/health` 和 `http://110.42.231.120:8082/api/health` 均返回 `ready:true`。登录核对机器人、表格、自动化与聊天查询规则。

原服务器数据与代码在输出的 `backup` 目录中。更新包是一次快照；打包后在本地新增或修改的规则不会自动传到服务器，需要重新打包。导入会按 ID 更新相同配置，新增缺失配置；服务器运行记录和账号保持原状。本地已关闭的自动化仍按关闭状态迁入。当前本地聊天规则尚未开启回填，上传后如需使用，须在网站编辑该规则第 4 步开启并保存。
