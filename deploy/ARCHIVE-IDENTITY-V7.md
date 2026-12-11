# OfficeHub 会话存档 V7 交付与部署

日期：2026-12-10。运行标识：`20261210-identity-sync-v7`，接口协议保持 4。

基于本次开始时 F:\study\OfficeHub 的最新完整工作目录增量开发，保留其所有未提交改动。没有使用旧版本覆盖；没有将测试身份写入本地或生产数据。完整源码包包含 backend、shared、frontend/public、frontend/dist、scripts、tests、deploy 和锁定依赖清单，排除 data、.env、密钥、日志、node_modules、备份及 .git。

## 现有功能核对与本次补充

| 需求 | 当前实现与本次处理 |
|---|---|
| 存档成员 | 默认 POST `/cgi-bin/msgaudit/get_permit_user_list`，请求 `{}`。显式版本才传 type；301052 保留已有成员，不阻断其他身份操作。完整成功名单与资料识别状态分开保存。 |
| 员工识别 | 优先 OfficeHub 自建应用 Secret；调用 user/get、user/list、department/list，持久化官方姓名、别名、对外名称、头像、全部部门、状态、授权与同步时间。无资料显示待识别及原始 ID，支持管理员人工映射。 |
| 客户识别 | 独立客户联系 Token，支持 follow_user/list/get/batch/get_by_user、分页、按员工保存备注与标签。显示顺序为当前员工备注、官方昵称、人工名称、待识别客户及脱敏 ID。本次修复 list 失败跳过 batch、空昵称任务误标成功、缺失资料错误未持久化、事件任务未及时重试。 |
| 会话归属 | CorpID＋员工＋external_userid；内部双方排序；群按 CorpID＋roomid。msgid/from/tolist/roomid/msgtime/msgtype/action 均保留。原始消息不因索引修复被重写。本次补充官方群成员 type=2 的外部身份识别与识别队列。 |
| 聊天界面 | 员工、会话、消息三栏；员工姓名/部门/授权/客户数；客户备注/昵称/标签/摘要/时间/数量；每条消息姓名、头像、时间；员工右侧浅绿、客户左侧浅色。员工切换和搜索定位均隔离过期响应。 |
| 客户详情 | 详情按钮、分员工跟进关系、添加时间、标签及权限范围内的独立历史会话。本次修复最近沟通时间跨员工权限泄漏。当前客户运营模块保存客户群连接与发送计划，没有可绑定的个人 CRM 客户档案表；不伪造 CRM 绑定，也不按昵称合并客户。 |
| 同步与修复 | 存档成员、通讯录、客户、客户群、昵称修复、历史修复、部门同步、一键同步；后台进度与运行日志。索引预览指纹包含原始消息和现有索引/备注，避免陈旧预览覆盖新备注。 |
| 索引恢复 | 新增加密备份列表、恢复预览、确认恢复、恢复前再备份；数据库与内存失败回滚。仅恢复会话索引及会话备注，保留后续同步的身份资料。原始消息已新增/变化时拒绝旧备份恢复；可重新重建。旧 V6 备份缺少消息指纹，不自动恢复。 |
| 自动同步 | 持久化缓存、每日资料同步、未知身份队列、去重、限流、分页、退避重试。官方加密客户/客户群事件更新对应任务；删除跟进关系保留历史备注。需要配置官方事件回调，未获得事件权限时由定时同步补齐。 |
| 搜索 | 员工/别名、客户昵称/当前员工备注、部门、标签、群名、关键词、类型、日期组合，结果显示员工/客户/发送者并定位消息。本次限制显式其他企业成员参与名称匹配。 |
| 配置检测 | 企业ID、存档Secret、自建应用、通讯录/客户权限、成员同步、员工/客户/群识别、SDK、拉取、解密、最近自动同步独立状态；最近真实检测结果持久化，凭证变更后失效。显示接口、错误码、用途、来源和后台配置位置。 |
| 权限与安全 | 沿用工作空间与会话成员/部门授权，查询/导出/下载/映射/重建/恢复审计。Secret、Token、RSA 私钥仅后端加密保存；无外部 AI 资料调用。本次增加受限管理员映射权限检查、恢复期间同步/备注互斥。员工告知与客户同意由企业履行，界面提供官方存档同意查询；保留期限沿用原设置。 |

## 宝塔更新

将下面三个文件上传到 `/www/backup/office-hub/`：

- `OfficeHub-full-source-v7-2026-12-10.zip`
- `OfficeHub-full-source-v7-2026-12-10.zip.sha256`
- `update-officehub-v7.sh`

先在宝塔“网站 → Node项目”停止原 OfficeHub 项目。然后执行这一条更新命令：

```bash
bash /www/backup/office-hub/update-officehub-v7.sh
```

默认原项目路径 `/www/wwwroot/office-hub`。不同路径可作为第二个参数，ZIP 为第一个参数：

```bash
bash /www/backup/office-hub/update-officehub-v7.sh /www/backup/office-hub/OfficeHub-full-source-v7-2026-12-10.zip /原项目路径
```

脚本需要 Node.js 24+、npm、unzip、sha256sum。沿用原运行端口、数据库、DATA_DIR 和 .env，不依赖 PM2 自动发现，也不新建另一个调度项目。校验 ZIP 与文件 manifest 后，检查原端口和数据目录锁已停止，备份 MySQL、data、.env 和原代码，再更新代码并 npm ci。备份失败会在更新代码前退出。脚本不启动服务；完成后从宝塔启动原 Node 项目。

备份目录：`/www/backup/office-hub/before-sync-v7-时间/`。里面的 `backup.json` 记录原 target、真实 dataDir、driver 和代码条目。服务使用外置 DATA_DIR 时也会备份。

检查原端口，例如原部署端口为 8788：

```bash
curl -fsS --max-time 10 http://127.0.0.1:8788/api/health
```

应含 `ok:true`、`ready:true`、原 storage，以及 `archiveBuild.revision:"20261210-identity-sync-v7"`。如果仍显示旧版本，应重启原项目并确认启动路径，然后浏览器 Ctrl+F5。

## 数据库迁移

V7 复用原员工、客户、消息、会话、权限、同步日志表；沿用六张增量身份表。新检测状态复用同步状态 JSON，恢复备份保存在原 DATA_DIR 下的加密文件。启动时会安全创建缺失的表，不清库、不清表、不重置游标。

独立迁移脚本为 `deploy/migrations/2026-12-10-archive-v7.sql`，可以对现有 OfficeHub 数据库重复执行；仅 CREATE TABLE IF NOT EXISTS 和状态 SELECT，没有删除或更新历史数据。全套历史 SQL 也包含在完整源码包中。JSON 部署不执行 SQL。

## 部署后的真实企业验收

在网站接口配置保存已验证的正确凭证，默认选择“全部版本”。依次刷新凭证、重新检测全部接口、一键同步全部资料。后台任务结束后应核对：官方授权成员数为 4；姓名和部门来自通讯录；客户昵称和当前员工备注来自客户联系权限；客户跨客服有独立会话；同一会话员工/客户双向消息一致；群消息显示每条实际发送者。

已有历史会话归属不正确时，先在“成员与客户同步”完成资料同步，再点“重建会话索引”，核对预览并确认。失败会回滚；成功后需要恢复可展开“恢复会话索引备份”。原始消息变更后不能恢复旧索引，应重建最新索引。

可在服务器本机运行真实后端验收脚本。以下命令不把 Secret 或密码放入命令行；报告保存在服务器：

```bash
bash <<'BASH'
set -euo pipefail
umask 077
export PATH="/www/server/nodejs/v24.16.0/bin:$PATH"
cd /www/wwwroot/office-hub
PASSWORD_FILE="$(mktemp /www/backup/office-hub/verify-v7-password.XXXXXX)"
trap 'rm -f -- "$PASSWORD_FILE"' EXIT
read -r -p 'OfficeHub管理员邮箱: ' OFFICEHUB_VERIFY_EMAIL < /dev/tty
read -r -s -p 'OfficeHub管理员密码: ' VERIFY_PASSWORD < /dev/tty
printf '\n'
printf '%s' "$VERIFY_PASSWORD" > "$PASSWORD_FILE"
unset VERIFY_PASSWORD
export OFFICEHUB_VERIFY_EMAIL OFFICEHUB_VERIFY_PASSWORD_FILE="$PASSWORD_FILE"
export OFFICEHUB_VERIFY_BASE='http://127.0.0.1:8788'
export OFFICEHUB_EXPECT_MEMBERS=4
REPORT="/www/backup/office-hub/v7-acceptance-$(date +%Y%m%d-%H%M%S).json"
node scripts/verify-archive-identity.cjs --refresh --sync --diagnostics --conversations > "$REPORT"
printf '报告: %s\n' "$REPORT"
BASH
```

非默认工作空间设置 `OFFICEHUB_VERIFY_WORKSPACE`；需要原域名 Origin 时设置 `OFFICEHUB_VERIFY_ORIGIN`。脚本默认抽查最多 20 个客户会话，每个最多 100 条消息，检查归属与发送者，不输出聊天正文。`officialNicknameAvailable=false` 表示未取得真实官方昵称，不能视为昵称验收通过。脚本退出非零或任务 partial 时，应看具体接口原因；不要把本地测试夹具视为真实企业调用成功。

## 回滚方案

1. 在宝塔停止原 Node 项目。先将当前 MySQL、当前代码、.env、真实 DATA_DIR 完整另存为一个新的回滚前备份，以保留升级后新增聊天消息。
2. 选择同一个 `before-sync-v7-时间` 备份，读取 backup.json 核对 target/dataDir/driver。不要混用不同备份批次。
3. 通过宝塔数据库恢复同批 `database.sql`（MySQL 部署）。将同批 `code` 下的条目恢复到原项目路径；保留当前版本的额外副本后再替换。JSON 部署不导入 SQL。
4. 将同批 `.env`、`data`、`baota-runtime.json` 恢复到原位置，外置 dataDir 按 backup.json 恢复。RSA 私钥、.encryption-key 和数据库必须来自同一批备份；不得删除密钥让网站重新生成。
5. 在原项目目录执行 `npm ci --omit=dev`，从宝塔启动原项目，检查原端口健康接口、登录、会话数量与原游标。完整回滚会回到备份时间点，升级后的新增数据保存在第 1 步的备份中，需另行核对迁回。

如果只是重建会话归属不符合预期，优先使用网页内索引恢复；它不恢复数据库、不重写消息、不回退新同步的姓名资料。恢复本身也会生成可再次恢复的当前索引备份。
