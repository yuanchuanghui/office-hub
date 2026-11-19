# OfficeHub

项目已拆分为独立前端和后端：

```text
frontend/public/    页面、前端 JS 和样式
frontend/dist/      npm run build 生成，可交给 Nginx 单独部署
frontend/dev-server.js  本地前端服务器，代理 /api 到后端
backend/            Node.js API、调度器、存储和业务模块
shared/             前后端共用的消息模板规则
scripts/            开发启动、构建、迁移、管理员恢复工具
tests/              隔离回归测试
deploy/             Nginx 和前端容器配置
data/               原有数据及加密密钥，位置保持不变
```

开发运行 `npm run dev`，访问 `http://localhost:5173`；API 为 `http://127.0.0.1:8787/api`。前端始终使用同域 `/api`，开发代理和生产 Nginx 负责转发，登录 Cookie 不需要跨域。

生产执行 `npm ci --omit=dev`、`npm run build`、`npm start`。宝塔静态站根目录设为 `frontend/dist`，仅 `/api/` 反代到8787，详见 BAOTA.md。`npm start` 默认只提供API；根目录 `server.js` 保留旧版页面托管兼容入口。



## 三种触发方式

- 定时：按工作空间时区、所选日期和时间启动，保存后等待下一次计划时间。
- 手动：保存后等待用户点击运行，没有自动日程。
- 事件：外部系统向流程专属地址 POST JSON 后执行；创建时不发送，也不会自动监听已保存的表格链接。保存后弹出接入指引，可复制接收地址和按模板生成的请求示例。带密钥地址只向有操作权限的用户显示。云端来源无法访问本机 localhost，需要可达的 HTTPS 部署地址。当前为通用 HTTP 接口，不直接支持厂商验证挑战、签名回调。编辑器的测试发送只测试消息，不代表来源系统已接通。

账户密码为6—128位。首次注册会自动登录并成为超级管理员；已有旧版首个管理员在启动时升级为超级管理员。超级管理员可在「设置 → 超级管理员后台」任命或撤销管理员。普通管理员只能管理编辑者和只读成员，不能调整管理员或超级管理员；超级管理员本身不能被禁用或降级。

## 动态数字

动态数字区域默认折叠，展开可配置周期重置：不重置、每天、每月指定日（1—28）、从指定日期起每隔 N 天（1—3650）。可设置重置时刻，按工作空间时区划分周期。新周期首次正式发送使用起始值，成功后按步长推进；无发送时无需后台写入，预览和下次发送会自动按当前周期计算。测试、失败不推进实际计数。更改周期规则会立即重新起算；仅修改步长不会清空进度。

自动化编辑器的「配置发送动作 → 动态数字」支持起始值、递增/递减、步长（最多4位小数）和重置。将 `{{数字}}` 或 `{{counter}}` 插入消息，正式手动/定时/事件发送成功后推进一次；测试和失败不推进。同任务多个发送时间共享一个计数。递减可选择0下限，绝对值限制10亿；普通编辑保留进度，更改起始数字或勾选重置会重新开始。回收站恢复保留计数。计数保存兼容 JSON 和 MySQL，运行仍限单实例；网络超时或发送后落库失败应人工核对，不能保证外部接口恰好发送一次。

## 账户与表格更新

当前版本通过邮箱和密码注册/登录，不发送邮箱验证码。首次管理员须在本机 http://localhost:8787 注册，之后的注册用户为待开通状态，由管理员在「设置 → 成员权限」中启用并分配管理员、编辑者或只读成员。首次管理员应在迁移上云前创建。邮箱未验证，不能用邮箱直接重置密码。会话使用 HttpOnly、SameSite=Strict Cookie，有效期8小时，会话记录在数据库中持久化，服务重启后有效登录保留；生产必须 HTTPS。旧 API_TOKEN 不能替代账户登录。

「表格与工具」可保存飞书/WPS/Excel 在线文档 HTTPS 链接，以及导入、预览、编辑和导出 .xlsx/.csv 的本地表格副本。最多2MB、1000行、100列；导入第一工作表的值，不保留公式、样式或宏。修改副本不会自动写回云文档；WPS/飞书云数据同步需要另行配置官方应用和数据访问授权。本版本提供链接及文件支持，尚不提供云端双向同步。

沟通渠道支持企业微信与飞书自定义机器人，飞书可配置签名密钥并测试发送；不接受用企业微信 userID/手机号提醒飞书成员。事件流程的调用地址仅管理员或编辑者可获取。会议支持编辑、完成状态和纪要，资料支持正文编辑。

OfficeHub 是一个面向办公自动化的 Node.js 全栈工作台，当前通过企业微信官方群机器人 Webhook 发送文本或 Markdown 消息，支持手动、定时、事件 Webhook、多时间点、@成员、变量和 30 天回收站。

## 本地开发

需要 Node.js 20 或更高版本：

```powershell
npm install
.\start-local.ps1
```

打开 <http://localhost:5173>。本地默认使用 `data/officehub.json`，使用邮箱和密码登录；Webhook 密钥仍会使用 `data/.encryption-key` 加密保存。不要删除或提交这个密钥文件。

## MySQL 生产部署（推荐）

MySQL 是上线后的推荐存储。OfficeHub 启动时会自动创建 `officehub_channels`、`officehub_flows`、`officehub_runs`、`officehub_jobs`、`officehub_alerts` 等 InnoDB 表，任务和运行记录不再依赖单个 JSON 文件。Compose 将 `./data` 绑定到 `/data`，这样迁移旧数据时会继续使用原来的 `.encryption-key`；这个文件必须单独备份并严格限制权限。

1. 复制 `.env.example` 为 `.env`，替换数据库密码，将允许来源设为实际 HTTPS 域名。
2. 首次从旧 JSON 迁移时，先保留原 `data/.encryption-key`。可以在 `.env` 中开启安全的自动迁移：

   ```ini
   OFFICEHUB_AUTO_MIGRATE_JSON=true
   ```

   首次启动会从 `DATA_DIR/officehub.json` 导入空 MySQL；目标库已有业务数据时会拒绝覆盖，成功后重启不会重复迁移。也可以指定 `OFFICEHUB_MIGRATION_SOURCE`，或使用下面的手动命令：

   ```powershell
   docker compose up -d db
   Get-Content .env | Where-Object { $_ -match '^[A-Za-z_][A-Za-z0-9_]*=' } | ForEach-Object { $pair=$_.Split('=',2); Set-Item ("Env:"+$pair[0]) $pair[1] }
   $env:DB_DRIVER='mysql'; $env:MYSQL_HOST='127.0.0.1'; $env:MYSQL_PORT='13306'; $env:DATA_DIR=(Join-Path $PWD 'data')
   node scripts/migrate-json-to-mysql.js .\data\officehub.json
   ```

3. 启动：

   ```powershell
   docker compose up -d --build
   ```

4. 配置 HTTPS 反向代理后，浏览器访问你的 HTTPS 域名，用迁移前创建的邮箱账户登录。生产 Cookie 只通过 HTTPS 发送，不能用公网 HTTP 地址登录。迁移数据库时必须同时保留原加密密钥。

生产环境要把 OfficeHub 放在 HTTPS 反向代理后面，并将 `OFFICEHUB_ALLOWED_ORIGINS` 改为实际域名。不要把 MySQL 端口暴露到公网。

## 可靠性和安全策略

- 统一时区由“设置”管理，默认 `Asia/Shanghai`；数据库保存 UTC 时间点，计划任务按工作区时区计算。
- 每次定时执行先写入幂等任务记录；相同任务时间点不会重复创建。发送超时不会自动重试，避免企业微信已经接收但 OfficeHub 未收到响应时重复发消息。
- 服务重启时立即检查所有中断记录：发送前准备中断标为失败；已开始发送的标为待确认。待确认流程暂停后续发送，管理员在“运行记录 / 设置 → 任务恢复”核对群聊后处理。
- 除健康检查、注册登录和带流程令牌的事件 Webhook 外，业务 API 使用登录 Cookie 并在服务端校验权限。旧 API_TOKEN 不提供登录能力。接口按来源限流，机器人本身还遵守企业微信发送频率限制。
- Webhook 使用 AES-256-GCM 加密保存，`.encryption-key` 必须和 MySQL 备份分开保护；丢失它会导致历史 Webhook 无法解密。
- 日志输出 JSON 到容器标准输出；设置 `LOG_FILE=/logs/officehub.log` 可同时保存文件。失败、调度器异常、数据库写入失败和重启后待确认任务会生成告警。

## 备份

```powershell
.\backup.ps1 -OutputDir .\backups
```

MySQL 使用一致性 `mysqldump --single-transaction`，同时备份加密密钥；还应在服务器层定期做全量备份和 binlog/PITR，并将备份复制到另一台机器或对象存储。恢复前先停止 OfficeHub，避免恢复期间产生新任务。

## 重要环境变量

| 变量 | 说明 |
|---|---|
| `DB_DRIVER` | `mysql` 使用 MySQL；不设置或设为 `json` 为本地开发模式 |
| `MYSQL_HOST/PORT/DATABASE/USER/PASSWORD` | MySQL 连接参数 |
| `OFFICEHUB_ALLOWED_ORIGINS` | 允许的前端来源，多个用逗号分隔 |
| `OFFICEHUB_RATE_LIMIT` | 每 IP 每分钟 API 请求上限，默认 180 |
| `DATA_DIR` | 加密密钥、JSON 开发数据和运行文件目录 |
| `LOG_FILE` | 可选结构化日志文件路径 |

## 数据库写入、恢复与账号管理（2026-11）

- MySQL 以主键逐条 UPSERT，仅写入新增或变化记录；明确删除时使用带主键条件的 DELETE。各业务修改、执行状态和计数在一个事务中保存，失败回滚。不会清空整表重写，也不会因界面只显示最近记录而删掉旧数据。
- 新增 `officehub_entities` 按记录存储账号、会话、表格、正文、计数恢复信息与操作审计。启动时兼容迁移旧 `officehub_workspace_data`，成功写入迁移标记后不再从旧数据恢复已删除记录。上线前备份数据库与密钥；不要在新版本开始写入后直接回退旧版本。
- 当前是**单应用实例 + MySQL**：使用数据库命名锁阻止两个 OfficeHub 调度器同时操作同一库。命名锁占用一个连接，连接池至少设为 2（默认 10）。不要横向扩容应用或直接修改数据库；当前内存状态在启动时读取全量数据，适用于现有规模，大量历史数据需要后续做数据库查询分页与归档。
- 数据库写入失败后停止业务操作和调度，健康检查返回 503。修复故障后重启，由持久化记录恢复；不会在未落库时继续发送。JSON 本地模式同样保留有效会话，并有单数据目录进程锁。
- 定时任务停机后，尚未入队的错过时段合并补发一次，再按正常日程继续；已持久化的待执行任务恢复执行。发送超时、响应异常或中途重启均不会盲目重发。
- “已在群里收到”会把待确认记录标为成功，并仅更新一次该次动态数字；“确认未送达”标为失败，不立即发送。失败的启用中定时任务可人工点击“补发一次”，使用当前配置和当前时间。结果未知期间禁止编辑或删除相关流程。机器人接口无法提供端到端“恰好一次”保证，必须以实际群聊核对。
- 事件来源可提供 `Idempotency-Key` 请求头（1—128 位字母、数字、点、下划线、冒号或横线）。同一流程、同一键和同一 JSON 数据再次调用返回已有执行结果，不重发；同键不同数据返回 409。调用方应在重试时保持键和 JSON 序列化内容一致。执行中返回 202；终态返回 200，需检查响应的 `status`。未提供该头时，每次有效 POST 都是新的触发。
- 运行记录支持分页、成功/失败/待确认/执行中筛选。“任务恢复”入口在运行记录和设置；“操作记录”在设置。
- 登录会话只存随机令牌的 SHA-256 摘要，8 小时到期，最多保留 10 个登录设备。账户面板支持退出某个设备或其他设备；改密码、角色或状态变更会撤销该账号所有会话。
- 超级管理员可管理管理员；普通管理员只能管理编辑者和只读成员。管理员重置成员密码需要输入本人密码，重置后该成员下次登录必须修改临时密码。不能通过未经验证的邮箱自助重置。注册、登录、权限变化、密码重置、强制下线和任务恢复操作均记录审计，不记录密码。
- JSON → MySQL 迁移脚本仅接受空业务数据库，已有数据时拒绝覆盖。先停止应用再迁移，迁移完成后启动新应用；原 JSON 文件和加密密钥仍需保留备份。

回归测试使用独立临时目录与模拟发送，不会向真实群聊推送：

```powershell
node tests/test-workspace.cjs
node tests/test-counter.cjs
node tests/test-counter-period.cjs
node tests/test-event.cjs
node tests/test-operations.cjs
node tests/test-storage.cjs
# 可选：在临时目录启动独立 MySQL，使用自动分配端口；不使用已有数据库
node tests/test-storage.cjs 'D:\soft\dev\mysql\bin\mysqld.exe'
```
