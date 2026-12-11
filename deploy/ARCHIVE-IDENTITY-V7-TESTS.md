# V7 测试结果与真实接口边界

日期：2026-12-10。测试对象为本次最新增量源码，运行标识 `20261210-identity-sync-v7`。

## 已完成验证

| 验证 | 结果 | 证据 |
|---|---|---|
| 完整项目回归 | `npm test` 42 个脚本全部通过，退出码 0 | v7-full-tests.txt |
| 配置浏览器 | 真实本机 HTTP、Secret 自动保存、配置重载、后台刷新、导航权限状态通过 | v7-config-browser.txt |
| 身份聊天浏览器 | 三栏、员工切换、分员工客户备注、气泡方向、姓名/头像、详情、旧请求隔离、15 秒静默更新、撤权清理通过 | v7-identity-browser.txt |
| 成员同步浏览器 | 八个真实后台任务按钮、索引重建、备份列表及恢复预览/确认实际 HTTP 通过；版本不匹配阻止写入 | v7-sync-browser.txt |
| 总览浏览器 | 员工/日期筛选、消息和附件定位、分页与分类清理、受限权限、保留其他记录通过 | v7-overview-browser.txt |
| 实际独立 MySQL | 新建隔离实例；原表、身份关系、群、队列、历史名称、凭证、游标、重启持久化通过 | v7-mysql-tests.txt |
| V7 SQL | 新迁移脚本在独立 MySQL 连续执行两次成功，未清空原有数据 | v7-mysql-tests.txt |
| 实际 MySQL 恢复与失败回滚 | 重建后恢复成功；临时测试触发器主动制造 SQL 失败，数据库事务及内存均恢复；原消息和游标未改，重启后仍保留 | v7-mysql-tests.txt |
| 新专项测试 | 备注变更使旧预览失效；备份路径限制；越权恢复/映射拒绝；同步与恢复互斥；新增消息拒绝旧备份；恢复后不回退新姓名；空昵称重试；list 失败仍走 batch；群成员 type=2 识别；按权限计算最近沟通时间 | tests/test-archive-recovery.cjs，包含在42项回归 |
| 发布检查 | JS 语法检查、git diff --check、Bash -n 通过；最终包按 manifest 逐文件 SHA256 校验，包含完整前后端与构建产物 | 源码包 manifest、ZIP SHA256、交付文件清单 |

MySQL 日志中 `storage.save_failed` 是测试触发器主动注入的预期失败，用于证明事务回滚与暂停写入；测试随后移除触发器并重启隔离存储验证持久化。未操作用户生产 MySQL。

验证中曾遇到 Windows 临时文件 rename EPERM，后续存储说明更新已补入有界重试，并验证持续失败时仍保留原数据库和暂停写入。另一次 HTTP 测试遇到临时启动探测失败。最新完整42项全部通过。

后续存储说明专项：见 ARCHIVE-STORAGE-CLARITY.md。storage-full-tests.txt、storage-config-browser.txt、storage-overview-browser.txt、storage-json-tests.txt 和 storage-mysql-tests.txt 分别记录最新主回归、页面位置/大小/持久化、总览、Windows原子替换重试与真实MySQL重启持久化结果。

## 用户提供的真实官方检测结果

以下结果来自用户本次提供，未由本机冒充复测：

| 官方检测 | 用户提供结果 |
|---|---|
| AccessToken | 获取成功 |
| type=2 服务版 | 成功，4名成员 |
| type=3 企业版 | 成功，0名成员 |
| type=1 办公版 | 301052 |
| 不传 type | 成功，4名成员 |
| 官方免费体验 | 有效期至2027年1月8日23:59 |

本地自动化测试使用隔离的官方响应结构夹具，确认空 JSON、4名去重、301052 隔离和消息归属；它们不能证明当前线上网站已成功同步真实4人。

## 尚需真实部署环境验收

本地数据库没有存档、自建应用和客户联系的可用 Secret，也没有真实聊天消息。本次没有连接线上服务器或向企业微信发出真实身份请求。因此以下项目不能写成“真实验收通过”：

- 线上 V7 实际同步4名官方授权成员。
- 授权范围内员工真实姓名、别名、全部部门及头像。
- 客户官方昵称、分员工备注、客户群资料及事件权限。
- 生产 SDK 初始化、真实消息拉取、RSA 解密及真实聊天的双向归属。
- 宝塔 Linux 机器上的实际更新执行与线上健康检查。

源码已包含 `scripts/verify-archive-identity.cjs --refresh --sync --diagnostics --conversations`，使用网站实际后端、本机登录和原权限进行验收，支持 `OFFICEHUB_EXPECT_MEMBERS=4`；具体命令见 V7 交付说明。报告不输出 Secret、access_token、RSA 私钥或聊天正文。真实昵称缺失会明确标记，人工姓名不会被算作官方客户昵称。
