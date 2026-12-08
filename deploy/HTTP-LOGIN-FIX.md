# OfficeHub HTTP/IP 临时登录修复

适用于当前网站 http://110.42.231.120:8082，后端127.0.0.1:8788，工作目录/www/wwwroot/office-hub。

HTTP不会加密登录密码与会话，当前选项仅供临时部署测试。长期使用应配置HTTPS，并关闭该选项。

1. 在宝塔文件管理中，先复制备份 `/www/wwwroot/office-hub/backend/accounts.js`。
2. 解压本更新包到 `/www/wwwroot/office-hub`，仅覆盖 `backend/accounts.js`。不包含数据、密钥、.env或MySQL配置，不会覆盖任务和账号。
3. 在宝塔的 office-hub 项目环境变量中追加以下两行，保留已有PORT、HOST、DATA_DIR、NODE_ENV等变量：

```ini
OFFICEHUB_ALLOWED_ORIGINS=http://110.42.231.120:8082
OFFICEHUB_ALLOW_HTTP_LOGIN=true
```

已有实际允许域名时，用英文逗号分隔追加当前地址；不要填写通配符或结尾斜杠。HTTP选项仅对精确匹配白名单的HTTP Origin生效，HTTPS仍发送Secure Cookie。

4. 根据当前日志，实际运行的是 root 的 PM2 office-hub（ID21），宝塔还有一个启动失败的重复实例。当前先在终端对已运行的 office-hub 应用这两个变量：

```bash
export PATH=/www/server/nodejs/v24.16.0/bin:$PATH
export OFFICEHUB_ALLOWED_ORIGINS='http://110.42.231.120:8082'
export OFFICEHUB_ALLOW_HTTP_LOGIN=true
pm2 restart office-hub --update-env
pm2 save
```

这只重启office-hub，不需要再次pm2 start，也不重启其他项目。实例正在发送消息时等待发送结束后再重启。不要同时从宝塔再次启动副本。

5. 浏览器刷新 http://110.42.231.120:8082，用原邮箱和密码登录。若浏览器仍保留错误缓存，使用Ctrl+F5。成功后登录有效期30天，退出或改密仍撤销会话。

6. 验证：

```bash
curl -i -X POST http://127.0.0.1:8788/api/auth/login -H 'Host: 110.42.231.120:8082' -H 'Origin: http://110.42.231.120:8082' -H 'Content-Type: application/json' --data '{}'
```

这里故意提交空对象，不发送真实密码。正常应返回400及邮箱密码校验提示，而不是403“请求来源不允许”。如果仍为403，实际运行进程未收到新的白名单；如果登录后反复返回登录页，检查更新文件与HTTP选项是否生效。不要把真实密码放入终端命令或发送给他人。

绑定HTTPS后，把白名单更新为实际https域名，并设置OFFICEHUB_ALLOW_HTTP_LOGIN=false，重启同一进程，再重新登录。此包不配置证书或迁移MySQL。
