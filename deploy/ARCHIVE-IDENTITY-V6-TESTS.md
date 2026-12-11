# V6 验证结果与修改清单

## 验证结果

- 项目41个主回归脚本通过，日志v6-full-tests.txt。
- 新增test-archive-credentials.cjs：四行用户提供资料只作为fixture，验证name/alias/多部门/头像，旧助手不能覆盖新自建应用，凭证轮换及指纹隔离，40014/42001刷新，48009来源，不回退，历史客户、删除客户原因、分员工备注、自动身份修复，原消息/RSA/游标未改，受限账号隔离。
- 四个真实本机HTTP浏览器回归通过：配置自动保存（新增appSecret）、八种身份同步操作、索引重建、授权优先、头像失败回落、员工切换和过期响应隔离、15秒静默更新、60视频跨分页批量删除。验证翻页时保留旧DOM、不重复查询范围统计，分类删除不影响内部视频及音频/图片，时间快捷键含月末边界。
- 独立MySQL实例通过：appSecretEncrypted和原memberSecretEncrypted并存，客户来源、中文部门及cursor重启持久化，真实表分配查询、原身份表增量持久化、事务回滚、单行写入、错误密钥保护、JSON迁移与断线恢复。日志v6-mysql-tests.txt。
- 未访问线上服务器，未使用真实Secret调用官方接口。用户已提供gettoken/user/get/department/list成功结果，V6网站实际识别4人及客户联系接口的真实验收待服务器运行验收脚本。不能把上述隔离夹具写成真实接口成功。

## 修改文件

| 文件 | 本次变化 |
|---|---|
| backend/archive-credentials.js（新增） | 按用途选凭证、指纹Token缓存、并发刷新隔离、来源及错误元数据 |
| backend/wecom-archive.js | 自建应用字段、配置冲突保护、刷新及检测、部门/历史任务、自动修复、GET复用、会话类型删除范围 |
| backend/archive-identity.js | 部门持久化、多部门/头像详情补全、历史客户识别、客户失败原因、全量修复任务 |
| backend/archive-member-status.js | 48009来源和提示，不重复引导配置可信IP |
| backend/customer-groups.js | 客户群Token补企业/类型/Secret指纹隔离 |
| backend/archive-release.js | V6运行标识，兼容协议4 |
| frontend/public/archive-ui.js | 自建应用及客户凭证来源、刷新/检测、八项身份操作、头像组件、短缓存/并发复用/超时、保持旧内容、分类和时间快捷删除 |
| frontend/public/archive.css | 默认/异步头像、安全错误提示及快捷操作样式 |
| frontend/public/index.html | V6缓存版本 |
| scripts/verify-archive-identity.cjs | 使用网站真实后端后台任务及可选4人验收文件，回环访问、不输出密码 |
| scripts/update-baota-stopped.cjs | V6备份目录，保留停止检查与MySQL备份保护 |
| deploy/migrations/2026-12-10-archive-credentials.sql（新增） | 无破坏性DDL/DML的迁移说明脚本 |
| tests/test-archive-credentials.cjs（新增） | 凭证、四人fixture、历史补全及安全边界 |
| tests/fixtures/archive-acceptance-v6.json（新增） | 用户给定4人期望值，仅验收使用，生产不读取 |
| tests/test-storage.cjs | 新旧凭证字段、中文部门及游标MySQL持久化 |
| tests/test-archive-{config,identity,overview,sync-console}-browser.cjs | 新界面与分页/分类删除/头像/缓存真实浏览器验证 |
| tests/test-archive-{members,sync-console,local-save}.cjs / tests/test-wecom-archive-http.cjs / tests/run.cjs | 新增部门检测、V6版本、浏览器初始化测试及41项回归 |
| README.md / deploy/ARCHIVE-IDENTITY-V6.md | 最新修复、实测边界、宝塔更新与回滚 |

发布包构建frontend/dist与public一致，附完整manifest逐文件SHA256。沿用V5及更早功能，原消息及密钥不随发布包分发。SQL脚本也单独随交付提供。
