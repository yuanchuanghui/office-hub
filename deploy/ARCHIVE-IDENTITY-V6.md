# OfficeHub V6 身份凭证、分页与批量清理更新（2026-12-10）

基于当前最新工作源码增量修复。发布包包含完整项目代码、前端构建产物、测试和增量迁移说明，不包含生产数据库、data、.env、Secret、RSA私钥或node_modules。

## 本次完成

1. 新增明确的OfficeHub自建应用Secret字段appSecret，加密保存为appSecretEncrypted。员工详情、部门和通讯录批量接口始终选择该凭证；有新字段时旧memberSecret不能覆盖。保留历史memberSecretEncrypted用于兼容，明确标记legacy_member_unverified；已标为通讯录助手的旧凭证拒绝用于身份读取。自建应用失败不会回退到旧助手。没有其他服务、环境变量或默认值暗中覆盖此选择。
2. 会话存档专用Secret只用于存档接口；客户联系独立选择“OfficeHub自建应用”或“独立已授权客户联系应用”。默认兼容已有客户联系配置，失败不会自行切换来源。
3. Token按工作空间、CorpID、凭证类型、调用用途及Secret的SHA256安全指纹隔离；相同自建应用的通讯录和客户联系也使用独立缓存。配置更新和“刷新接口凭证”使旧Token失效；并发获取去重，旧请求不能在刷新后重新写回旧Token。客户群运营模块的独立Token缓存也补上企业、类型及指纹。
4. 48009明确指出可能误用了受限通讯录同步助手，显示实际接口、来源字段、凭证类型及修复方式。此错误不再引导反复修改可信IP、域名或购买服务。日志与检测报告不输出Secret或access_token。
5. 使用官方name、alias、department、avatar/thumb_avatar；部门完整映射、多部门全部保留。批量响应只有字母名或缺头像/别名时继续读取成员详情。所有页面通过同一身份服务即时关联已有消息，不重写消息正文、不改RSA、不推进同步游标。
6. 历史消息中未知external_userid自动加入客户补全，保存官方昵称、头像与分员工备注。客户已删除或权限不足保留ID、历史消息和具体错误原因。一个客户与不同员工仍是独立双向会话。
7. 新增重新同步全部员工、全部部门、历史聊天身份修复、未识别昵称检测与修复；保留成员、客户、群和一键同步操作。全部员工操作会读取当前企业已发现的历史员工，授权名单仍完整同步。升级后或凭证更新后，在官方同步模式中后台执行一次身份修复，日常开关关闭也不取消本次修复；失败有状态，不会持续高速重试。未知ID队列保留限流、分页、去重与退避。
8. 员工/客户头像采用安全默认组件，在HTTPS图片到达后覆盖默认头像，失败时回落；不会把SVG源码或异常字符串作为头像显示。官方没有返回头像时不能生成虚假头像。
9. GET请求内复用消息、会话、客户和本地SQLite读取结果，同一加密字段只解密一次；没有跨账号的后端聊天缓存。前端有内存短缓存及并发去重，按账号/空间/权限隔离，写入或权限变化失效。聊天及分页保留旧内容，慢请求超时可重试，不持续清空转圈；统计和当前页并行读取，分页复用统计，仍保留15秒静默更新。
10. 删除范围可一键选择全部视频、音频、图片或附件，作用于查询范围的全部分页；可选择近一个月、近三个月、近半年，并限制客户单聊、内部单聊或群聊。删除仍先预览、核对指纹并确认，不会因为选择分类立即删除。

## 真实接口验收状态

你提供的宝塔直接调用结果是：自建应用gettoken成功，user/get和department/list错误码0，四名员工官方中文资料可以获取。这是你已经完成的真实验证；本次没有访问线上服务器，也没有将本地夹具当成真实企业测试成功。

本地专项测试只使用你提供的四行资料作为隔离夹具，确认姓名、别名、五部门员工、头像、员工/客户双向会话、跨客服备注、48009凭证来源及切换后恢复。正式服务不导入这些姓名。客户昵称/头像的真实获取结果仍需部署后的授权接口验证。

本地仓库没有可用的生产自建应用Secret；无法从错误的Secret反推正确值。更新保留所有配置。如果原memberSecret字段实际保存的是同步助手Secret，需要在OfficeHub的新增“自建应用Secret”栏选择/保存你已在宝塔验证成功的那份自建应用凭证；不需要重配企业微信权限、可信IP或服务器。不要把Secret发到聊天中。

## 宝塔一键更新

不要直接在生产目录解压覆盖。把OfficeHub-archive-identity-v6-2026-12-10.zip和随附update-officehub-v6.sh上传至/www/backup/office-hub/。

先在宝塔“网站 → Node项目”停止原office-hub项目，再执行：

```bash
bash /www/backup/office-hub/update-officehub-v6.sh
```

脚本验证ZIP及逐文件完整性、确认8788及原数据锁停止，读取原.env备份MySQL及data/密钥/配置/代码，再增量替换代码并安装锁定依赖。使用原项目路径/www/wwwroot/office-hub，MySQL和端口8788；不依赖PM2项目识别，不会新建第二个项目。备份失败或服务仍运行会在替换前停止。备份目录为/www/backup/office-hub/before-sync-v6-时间。

更新后从宝塔启动原项目，再执行：

```bash
curl -fsS --max-time 10 http://127.0.0.1:8788/api/health
```

必须含ok:true、ready:true、storage:mysql和：

```json
"archiveBuild":{"revision":"20261209-identity-sync-v6","protocol":4}
```

页面Ctrl+F5。进入接口配置，检查“实际凭证”来源；若仍是legacy_member_unverified或48009，把已验证成功的OfficeHub自建应用凭证保存到新增自建应用栏。客户联系选择已经授权的来源，保存后点击“刷新接口凭证”“重新检测全部接口”，然后“一键同步全部资料”。请在后台任务结束后查看四人的姓名、别名、多部门及头像。

## 服务器本机真实验收命令（可选）

以下命令调用已运行网站的真实后端，而非另写一套Secret调用逻辑。它在服务器本机登录，刷新凭证、运行身份同步、检测接口，并按tests/fixtures/archive-acceptance-v6.json核对你提供的四名员工。该文件只供验收，不参与生产身份服务。若后台自动修复尚在进行，先等待完成再执行。

```bash
bash <<'BASH'
set -euo pipefail
umask 077
export PATH="/www/server/nodejs/v24.16.0/bin:$PATH"
cd /www/wwwroot/office-hub
PASSWORD_FILE="$(mktemp /www/backup/office-hub/verify-password.XXXXXX)"
trap 'rm -f -- "$PASSWORD_FILE"' EXIT
read -r -p 'OfficeHub管理员登录邮箱: ' OFFICEHUB_VERIFY_EMAIL
read -r -s -p 'OfficeHub管理员登录密码: ' VERIFY_PASSWORD
printf '\n'
printf '%s' "$VERIFY_PASSWORD" > "$PASSWORD_FILE"
unset VERIFY_PASSWORD
export OFFICEHUB_VERIFY_EMAIL
export OFFICEHUB_VERIFY_PASSWORD_FILE="$PASSWORD_FILE"
export OFFICEHUB_VERIFY_BASE='http://127.0.0.1:8788'
export OFFICEHUB_EXPECT_MEMBERS=4
export OFFICEHUB_EXPECTATION_FILE='/www/wwwroot/office-hub/tests/fixtures/archive-acceptance-v6.json'
REPORT="/www/backup/office-hub/identity-v6-acceptance-$(date +%Y%m%d-%H%M%S).json"
node scripts/verify-archive-identity.cjs --refresh --sync --diagnostics > "$REPORT"
printf '验收报告已保存: %s\n' "$REPORT"
BASH
```

若网站要求原访问域名作为Origin，运行前export OFFICEHUB_VERIFY_ORIGIN='原网站访问地址'。非默认工作空间先export OFFICEHUB_VERIFY_WORKSPACE='空间ID'。报告包含员工身份及接口错误，请保存在服务器，不必发送密码、Secret、Token或私钥。所有检查passed才代表真实员工验收通过；客户结果仍按其真实授权与失败原因判断。

## 数据库迁移与回滚

V6无新增SQL表或清表：加密凭证来源和检查状态复用原配置/状态JSON字段，部门快照复用工作空间details。deploy/migrations/2026-12-10-archive-credentials.sql为安全无DDL核对脚本；原身份表增量迁移2026-12-09-archive-identity.sql继续保留。不需要重新初始化数据库或替换data。

回滚前停止原Node项目，并另存当前数据库及项目副本以保留升级后新增数据。使用同一批before-sync-v6-时间备份：database.sql、code、data、.env和backup.json；backup.json记录真实dataDir。用宝塔恢复同批数据库，将code、.env和data还原到原位置，npm ci --omit=dev后从宝塔启动原项目并检查健康接口。数据库、RSA密钥、配置应来自同一备份批次；不要只拷贝某个聊天表或删除.encryption-key。外置数据目录按backup.json还原。
