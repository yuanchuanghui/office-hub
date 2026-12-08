# OfficeHub 宝塔部署：携带本地配置

本包是生成时刻的数据快照。包含账号（密码哈希）、角色、机器人密文、原加密密钥、自动化任务及计数、回收站、客户群连接与计划、运行记录、会议、文档和表格。登录会话已清空，使用原账号密码重新登录。完整数量见 migration-manifest.json。请私密保存压缩包，勿放进公开网站目录或发给无关人员。

## 1. 准备宝塔环境

安装 Nginx、MySQL 8、Node.js 22 或 24。创建一个专用的空数据库与数据库用户（utf8mb4），记下数据库名、用户名和密码。MySQL 仅本机访问。

## 2. 上传与解压

将 ZIP 上传到服务器非公开存储目录，解压文件到 `/www/wwwroot/OfficeHub`。最终应能看到：

```text
/www/wwwroot/OfficeHub/backend/server.js
/www/wwwroot/OfficeHub/frontend/dist/index.html
/www/wwwroot/OfficeHub/data/officehub.json
/www/wwwroot/OfficeHub/data/.encryption-key
/www/wwwroot/OfficeHub/.env
```

不要出现两层 OfficeHub 文件夹。解压后检查隐藏文件 `.env` 和 `.encryption-key`，不要创建新的替换原密钥。ZIP、data 和 .env 不可位于 Nginx 公开站点根目录。

## 3. 编辑环境配置与安装依赖

编辑包中 `.env`，替换以下值：

```ini
NODE_ENV=production
HOST=127.0.0.1
PORT=8787
DB_DRIVER=mysql
MYSQL_HOST=127.0.0.1
MYSQL_PORT=3306
MYSQL_DATABASE=你创建的数据库名
MYSQL_USER=你创建的数据库用户名
MYSQL_PASSWORD="你创建的数据库密码"
DATA_DIR=/www/wwwroot/OfficeHub/data
OFFICEHUB_ALLOWED_ORIGINS=https://你的实际域名
OFFICEHUB_TRUSTED_PROXIES=127.0.0.1,::1
OFFICEHUB_AUTO_MIGRATE_JSON=true
OFFICEHUB_SERVE_FRONTEND=false
```

密码包含 # 等字符时必须使用引号包裹。运行：

```bash
cd /www/wwwroot/OfficeHub
npm ci --omit=dev
```

已携带 frontend/dist，不必重新构建。修改了前端源码再运行 npm run build。可执行 `chmod 600 .env data/.encryption-key data/officehub.json`；文件所属用户必须是后续 Node 进程运行用户，否则会无法读取。

## 4. 先迁移、核验，再启动

迁移期间保持服务器 OfficeHub 未启动，执行：

```bash
node --env-file=.env scripts/migrate-check.cjs
```

此命令检查数据与密钥文件哈希，导入空 MySQL，并逐项核对记录数量。成功输出 `ok:true`，不会启动调度器，也不会发送消息。失败时先修复问题，不要绕过检查；非空数据库不会被覆盖。再次执行不会重复导入。

然后将 .env 中 `OFFICEHUB_AUTO_MIGRATE_JSON` 改为 false。数据已进入 MySQL，后续重启继续使用数据库；JSON 是原始快照，不会与 MySQL 双向同步。

## 5. 正式切换

停止本地 OfficeHub，避免本地与服务器重复发送。如果打包后又修改了任务、数字或配置，应先停止本地，再重新打包并在空库重新迁移最终快照，不要覆盖已投入使用的线上数据库。

在宝塔添加 Node 项目：工作目录 `/www/wwwroot/OfficeHub`，启动文件 `backend/server.js`，端口8787，实例数1，开启进程守护与开机启动。将 .env 的变量填入宝塔环境变量配置；或在启动参数配置 `--env-file=/www/wwwroot/OfficeHub/.env`。普通 node backend/server.js 不会自动加载 .env。

不要同时用宝塔和终端各启动一份进程。上线后浏览器访问域名，不使用5173，也不对公网开放8787或3306。

## 6. Nginx与HTTPS

创建域名站点，网站根目录设置 `/www/wwwroot/OfficeHub/frontend/dist`，配置HTTPS。将 deploy/nginx-baota.conf 中的 root 和 location 片段合并到该站点 HTTPS server 中，替换重复 location /。不要整站反代到8787，也不要把根目录设为整个项目目录。

HTTP访问应重定向HTTPS，生产登录Cookie要求HTTPS。Node项目和静态站不要同时创建同域名的两个Nginx站点。

## 7. 核验上线

浏览器打开 `https://你的域名/api/health`，应显示 ready:true 和 storage:mysql。再登录网站，核对机器人、自动化、动态数字、回收站和记录。启动调度器后，逾期任务可能按既有恢复策略补发；应提前核对日程。

事件触发地址的域名变化了，需在WPS等来源系统重新复制线上接收地址。企业微信客户联系API需要配置服务器出口公网IP，域名验证仍需在企业微信后台完成。内部群机器人原Webhook保留，但平台端的安全限制仍需满足。

验证通过后将当前 MySQL 和原密钥纳入宝塔备份。当前快照不包含上传后新增的线上记录；线上备份必须备份MySQL。压缩包含私密数据与密钥，导入后将其移至受控备份位置。

参考：

- 宝塔官方Node部署：https://docs.bt.cn/practical-tutorials/nodejs-pm2-deployment/
- Node环境文件：https://nodejs.org/download/release/v22.x/docs/api/cli.html#--env-filefile
