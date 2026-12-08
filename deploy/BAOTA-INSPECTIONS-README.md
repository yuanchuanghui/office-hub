# 只同步 OfficeHub 表格巡检规则

此包仅包含本地 2 条表格巡检规则、它们引用的表格副本和群机器人连接，以及私密迁移密钥。**不包含网站前后端代码、自动化任务或聊天查询规则。**服务器中已有的关联表格和机器人会复用；缺失的关联连接才会新增。服务器账号、历史记录和原加密密钥保持不变。

不要直接解压到网站目录。先在宝塔「文件」把 ZIP 上传到 `/www/backup/office-hub/`，解压到独立文件夹，确保里面直接看到 `migration-manifest.json` 和 `scripts/`。终端进入该文件夹，运行：

```bash
export PATH=/www/server/nodejs/v24.16.0/bin:$PATH
cd /www/backup/office-hub/OfficeHub-inspections-<实际时间>
node scripts/apply-baota-update.cjs --source "$PWD" --target /www/wwwroot/office-hub --dry-run
```

预检查显示 `ok:true`，并确认只列出 `channels`、`channelGroups`、`tables`、`wpsAuthorizations`、`inspections`。然后在宝塔停止 `office-hub` Node 项目，确认 `curl http://127.0.0.1:8788/api/health` 无法连接，再在同一文件夹运行：

```bash
node scripts/apply-baota-update.cjs --source "$PWD" --target /www/wwwroot/office-hub --apply
```

导入器会先把服务器数据和密钥备份到输出中的 `backup` 路径；**只更新巡检和必要的缺失关联项**，不会替换代码、其他配置或账号。完成后在宝塔启动原 Node 项目，并打开 `http://110.42.231.120:8082/api/health` 核对 `ready:true`。随后到网站查看巡检规则。

本地这两条巡检规则目前分别为：一条启用、一条暂停；触发方式均为手动。迁入后会保持这些状态，不会因为导入而立即发送群消息。压缩包含敏感连接凭据，始终保存在非公开目录。
