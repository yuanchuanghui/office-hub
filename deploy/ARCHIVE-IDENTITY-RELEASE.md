> 当前最新版为V4。已使用宝塔管理且PM2自动识别失败的实例，请优先按 [V4更新说明](ARCHIVE-IDENTITY-V4.md) 停止原项目后更新；你当前的数据库类型为MySQL，应先做数据库一致性备份。

# OfficeHub 会话存档身份与归属修复交付说明

## 版本基线与验证边界

基于 `F:\study\OfficeHub` 开发开始时的完整工作目录，包含用户已有未提交修改；未用旧提交覆盖。Git 基线提交为 `5aa52e8`，但本次实际基线还包括工作区修改。交付包包含完整项目源码、构建后的前端、测试、增量迁移及部署工具，不含业务 `data/`、真实聊天记录、`.env`、加密密钥、依赖缓存或 Git 历史。首次启动会沿用目标项目的数据与密钥。

按用户要求，仅在本地隔离环境验证；未访问、测试或部署线上站点。用户提供的“全部/服务版4人、企业版0人、办公版301052、体验至2027年1月8日23:59”为背景检测结果，不作为本次重新实测结果。真实成员数量、资料可见范围及官方 SDK 拉取解密需要部署后验证。

## 主要行为

- 首次身份迁移将旧存档版本设置为 `all`；成员接口默认 POST `/cgi-bin/msgaudit/get_permit_user_list`，请求体 `{}`。之后管理员仍可明确选择1/2/3；301052只报告所选版本无权益，保留其他成员和历史消息，不停止其他版本消息存档。
- 自建应用通讯录 Secret、客户联系 Secret、会话存档 Secret 分别获取 Token，按空间、企业和用途隔离缓存，配置变更时清缓存。接口有限速、超时、Token失效重取及临时错误重试。错误显示接口路径、官方错误码和企业微信后台配置位置，前端不接收 Secret、Token或私钥。
- 员工通过 `user/get` 补充姓名、别名、对外名称、头像、部门、状态及同步时间；`department/list`将部门ID转名称。无法取得姓名时显示“待识别员工”，原始userid保留在身份页；管理员可以人工映射。
- 客户通过 `externalcontact/get_follow_user_list`、`externalcontact/list`、`externalcontact/batch/get_by_user`分页发现，再通过`externalcontact/get`补全。枚举无权限时仍尝试补充已知客户。客户唯一键使用external_userid；跟进员工备注、添加时间、标签及关系状态分别保存，不按昵称合并。
- 客户名称依次使用当前会话所属员工备注、官方昵称、人工显示名、待识别客户及脱敏ID。删除关系或无法读取资料时保留旧身份与历史记录。
- 单聊会话键包含企业、员工和客户；内部单聊双方ID排序后建立稳定键；群聊按企业和roomid建立独立键。无法可靠确定参与方的消息保留为待核实归属的独立索引，不猜测身份。
- 历史修复读取加密原文中的from、tolist、roomid、msgtime、msgtype及action建立派生索引；不覆盖原始消息、密文或原消息主键。消息归属和查询使用新索引；原数据仍可审计核对。
- 群资料兼容客户群接口与会话存档群接口，成员关系持久化；有官方群内名称时可补充显示，仍保留每条消息真实发送者ID。
- 三栏页展示员工、该员工独立会话及完整聊天。员工消息在右侧浅绿色气泡，对方在左侧；顶部显示双方、备注、类型、最近时间与数量。支持附件、原有导出与本机保存、收藏及会话备注。
- 客户详情仅列出当前账号有权限访问的跟进关系和独立会话。当前项目的客户群管理是群触达计划，并无独立CRM客户档案表，因此没有新增按昵称自动绑定或假造CRM绑定入口。
- 搜索支持姓名/别名、客户昵称/备注、部门、标签、群名、内容、类型和日期组合；结果支持分页及定位具体消息。后端先按员工/部门权限过滤，再搜索。旧版聚合的客户标签不参与跨员工搜索。
- 每日身份更新独立在后台运行，不阻塞消息拉取或其他自动化任务。新身份进入去重队列，每轮最多处理10项，最多连续重试5次并退避；历史扫描可以重新修复。资料缓存不会随每次打开聊天页请求官方接口。
- 支持已签名加密的客户联系、客户群变更回调。需要在对应客户联系应用配置事件订阅；仅在会话存档应用配置回调并不代表客户联系事件自动可用。
- 身份手动修改与索引重建的审计和修改在同一次存储提交中保存；沿用原有会话查询、导出、下载审计和最小权限。客户同意状态沿用官方单聊/群聊查询入口，员工告知由企业管理员实际完成，不能用软件生成的“已同意”代替。

## 数据迁移

MySQL新建6张表，均为`CREATE TABLE IF NOT EXISTS`，不删除旧表：

| 表 | 用途 |
|---|---|
| wecom_archive_relations | 员工与客户关系、分员工备注和标签 |
| wecom_archive_groups | 群资料 |
| wecom_archive_group_members | 群成员关系及官方显示名历史 |
| wecom_archive_message_index | 消息到会话及参与者的派生索引 |
| wecom_archive_identity_tasks | 身份任务、重试及错误 |
| wecom_archive_name_history | 历史姓名、昵称和备注 |

复用已有members、contacts、conversations、sync_logs及audit_logs表。每条官方身份/关系记录携带corpId，工作空间在数据库主键中隔离；已有数据的空间禁止清空或更换企业ID，其他企业必须另建空间。新关系、群及索引ID包含企业的哈希。姓名、昵称、备注、标签、历史名称和索引备份使用现有密钥加密，头像URL及非秘密索引字段在服务端缓存。

SQL：`deploy/migrations/2026-12-09-archive-identity.sql`。应用启动也会执行相同的幂等建表语句；JSON模式通过已有安全持久化自动扩展字段，无需导入MySQL脚本。不要把JSON生产实例强行改成MySQL，也不要重新初始化数据库。

升级后在「成员与客户同步」先同步资料，再点击「重建会话索引」：预览数量和指纹→管理员确认→写加密备份→一次存储事务提交。预览过期返回409；写入失败恢复内存索引并由存储事务回滚。备份位于`DATA_DIR/archive-index-backups/<空间哈希>/*.enc`。原始消息始终不变。重复重建保留当前会话备注与收藏；旧错误合并会话中的备注无法明确归属时仅保存在加密备份，不传播到不同员工的新会话。

## 本地验证

```powershell
npm test
node tests/test-archive-identity-browser.cjs
node tests/test-storage.cjs 'D:\soft\dev\mysql\bin\mysqld.exe'
npm run build
```

浏览器测试使用本机Edge/Chrome、临时账号及只存在于测试进程中的接口夹具。可通过`OFFICEHUB_TEST_BROWSER`指定浏览器；`OFFICEHUB_TEST_SCREENSHOT`指定测试截图文件。截图及夹具不是实际员工或客户。

本地MySQL测试启动独立数据库与随机端口，覆盖新增表、重启、事务失败、独占实例锁及断连恢复，不连接现有业务数据库。Linux宝塔PM2更新命令未在当前Windows环境实机执行；代码更新器的数据保留、备份、路径重叠和校验失败行为经过本地隔离测试。

## 宝塔一键更新

将完整代码包解压到项目目录外，例如`/www/updates/officehub-identity`。目标示例为`/www/wwwroot/office-hub`，必须替换为实际项目路径。沿用已有PM2项目和原运行配置；Node.js需要24或更高版本。工具只匹配该目录中唯一的现有OfficeHub进程。

```bash
bash /www/updates/officehub-identity/scripts/update-archive-identity.sh /www/wwwroot/office-hub
```

脚本先核验包内SHA256，再停止唯一原进程，完整备份代码、DATA_DIR、加密密钥、运行配置；MySQL模式通过mysqldump做一致性备份。备份失败不替换代码。随后更新代码、执行`npm ci --omit=dev`、重启原PM2项目，仅访问服务器本机`/api/health`。不覆盖现有`.env`、`deploy/baota-runtime.json`或业务数据库；前端dist随包交付。如果Node安装路径不同，请先配置PATH。MySQL模式需在PATH中提供mysql/mysqldump及运行账号备份权限。

备份默认在`/www/backup/office-hub/identity-<时间>`，可通过`OFFICEHUB_BACKUP_ROOT`调整。更新失败会保持项目停止，并输出备份目录。工具不会部署到另一个目录或创建第二个调度器。

## 回滚

将以下`<备份目录>`换为更新时输出的实际路径，使用解压更新包内的工具：

```bash
node /www/updates/officehub-identity/scripts/baota-archive-identity.cjs rollback <备份目录> /www/wwwroot/office-hub
```

回滚先停止原进程，再将升级后的数据与代码另存到`before-rollback-<时间>`，然后恢复升级前代码、配置、数据和MySQL快照，安装原锁文件依赖并重启。服务恢复到备份时间点；升级期间新增消息保存在回滚前救援备份，需要恢复新版后按原msgid/seq核对，不应直接覆盖或二次导入。不要只回退代码而保留不同版本索引，不要清空数据库或删除加密密钥。

## 部署后的真实接口验收

先在接口配置中分别填写存档、自建应用通讯录、客户联系Secret，确认可信IP、可见范围与公钥版本。切换全部版本后同步成员，再运行分项检测。应在有权限时看到当前4名授权成员，并验证双方独立会话、客户备注和历史修复。

可在服务器上运行以下**可选**本机验收工具；不会把密码放进命令行参数或报告：

```bash
# 先以交互方式填写管理员登录密码，文件权限仅限当前账号。
umask 077
read -r -s -p 'OfficeHub 管理员密码: ' OFFICEHUB_LOGIN_PASSWORD
printf '\n'
printf '%s' "$OFFICEHUB_LOGIN_PASSWORD" > /tmp/officehub-verify-password
unset OFFICEHUB_LOGIN_PASSWORD
export OFFICEHUB_VERIFY_EMAIL='管理员登录邮箱'
export OFFICEHUB_VERIFY_PASSWORD_FILE=/tmp/officehub-verify-password
export OFFICEHUB_VERIFY_BASE='http://127.0.0.1:8788'
# HTTP部署的Origin必须与原项目配置精确一致；HTTPS服务按现有登录方式验证。
export OFFICEHUB_VERIFY_ORIGIN='现有部署配置中的实际Origin'
export OFFICEHUB_VERIFY_WORKSPACE='default'
export OFFICEHUB_EXPECT_MEMBERS=4
node /www/wwwroot/office-hub/scripts/verify-archive-identity.cjs --sync --diagnostics
rm -- /tmp/officehub-verify-password
```

该工具主动限制目标为服务器回环地址；`--sync`会实际同步成员并补充通讯录资料，`--diagnostics`会实际请求官方接口及SDK抽样。报告不含Secret/Token/私钥或消息正文。无SDK、无权限、无可用于解密的新消息时应如实显示失败或待验证，不将本地夹具计作真实验收。

资料缓存和索引仍沿用现有单实例、内存状态架构；本次没有将整个项目改造成数据库直接分页的多实例系统。规模增长时应进一步进行服务端数据库查询分页与归档。界面名称为最近一次成功获取的身份，旧名另存历史；没有冒充按消息发生时刻还原所有历史昵称。

## 阅读稳定性补充修复

同日后续已修复15秒自动刷新引起的存档阅读闪动，改为后台检查和局部更新。详见[修复与验证说明](ARCHIVE-READING-REFRESH.md)。部署流程、密钥与数据库迁移保持兼容。

## 员工与总览补充优化

同日后续已补齐历史对话员工发现、按员工选择会话，以及总览的日期/员工筛选、可点击明细、单文件与范围删除。删除绑定预览指纹，严格保留其他员工和范围外文件。无需新增数据库迁移。详见[优化与验证说明](ARCHIVE-EMPLOYEES-OVERVIEW.md)。
