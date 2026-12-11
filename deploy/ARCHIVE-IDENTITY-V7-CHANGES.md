# V7 修改文件清单

基于本次开始时最新完整工作目录的快照比较。所有原有未提交改动均保留。下表列出本次新增或修改的源文件；frontend/dist 为发布时从 frontend/public 重建的产物。完整源码包还包含原工作目录已有的全部功能源码。

| 文件 | 变化 | 作用 |
|---|---|---|
| backend/archive-identity.js | 修改 | 客户昵称失败重试、批量独立降级、群成员身份、加密索引备份与预览/恢复、指纹及回滚 |
| backend/archive-release.js | 修改 | V7 后端运行标识，协议保持4 |
| backend/archive-storage-usage.js | 修改 | 明确设备与文件路径、消息数及实际文件占用、持久化测量历史和并发去重 |
| backend/storage.js | 修改 | Windows文件暂时占用时有界重试原子替换，持续失败保留原数据库并暂停写入 |
| backend/wecom-archive.js | 修改 | 恢复 API、配置分项状态持久化、同步互斥、按权限统计最近沟通与人工映射、按企业匹配姓名 |
| frontend/public/archive-ui.js | 修改 | 恢复备份操作入口、配置各项状态、V7前后端协议核对 |
| frontend/public/archive.css | 修改 | 存储摘要与位置/占用卡片的自适应布局 |
| frontend/public/index.html | 修改 | V7 静态资源缓存版本 |
| scripts/update-baota-stopped.cjs | 修改 | V7部署备份目录，保留原配置/数据与停止检查 |
| scripts/update-officehub-v7.sh | 新增 | 带校验、路径检查及自动暂存清理的宝塔一键代码更新 |
| scripts/verify-archive-identity.cjs | 修改 | 真实网站后端会话抽查与官方昵称可用状态报告 |
| tests/run.cjs | 修改 | 纳入新增专项，完整回归42项 |
| tests/test-archive-config-browser.cjs | 修改 | 真实HTTP导入后的存储位置、占用测量、写盘与页面重载保留 |
| tests/test-archive-recovery.cjs | 新增 | 新增恢复、失败回滚、权限、并发、昵称重试与客户批量补全专项 |
| tests/test-archive-storage-scope.cjs | 修改 | 摘要权限、真实文件字节与路径、并发测量合并 |
| tests/test-archive-sync-console-browser.cjs | 修改 | 浏览器真实HTTP恢复备份流程 |
| tests/test-archive-sync-console.cjs | 修改 | V7接口版本断言 |
| tests/test-storage.cjs | 修改 | 真实MySQL两次迁移、索引恢复、注入SQL错误后的事务回滚及重启 |
| tests/test-wecom-archive-http.cjs | 修改 | V7健康接口版本断言 |
| deploy/ARCHIVE-IDENTITY-V7-TESTS.md | 新增 | 实际验证结果与官方接口未验收边界 |
| deploy/ARCHIVE-IDENTITY-V7.md | 新增 | 需求核对、宝塔命令、真实验收与一致性回滚方案 |
| deploy/ARCHIVE-STORAGE-CLARITY.md | 新增 | 存储位置与占用的最新说明 |
| deploy/migrations/2026-12-10-archive-v7.sql | 新增 | 幂等增量SQL，无清表及历史消息更新 |
| README.md | 修改 | 最新V7说明入口 |
| deploy/ARCHIVE-IDENTITY-V7-CHANGES.md | 新增 | 本清单 |

## 本次开始时已存在的功能改动

存档身份缓存、凭证隔离、三栏聊天、全局搜索、自动同步、SQLite本地存档、存档权限、MySQL身份表等在最新工作目录中已有实现。本次逐项核对并通过回归测试保留；未将其替换为旧版本。

## 相对 Git HEAD 的完整工作目录状态

以下状态含本次开始前已存在的改动；不能将其全部记作本轮新增。Python缓存不参与交付。

```text
 M README.md
 M backend/customer-groups.js
 M backend/server.js
 M backend/storage.js
 M backend/wecom-archive.js
 M backend/workspaces.js
 M deploy/BAOTA-WECOM-ARCHIVE.md
 M frontend/public/app.js
 M frontend/public/archive-ui.js
 M frontend/public/archive.css
 M frontend/public/index.html
 M frontend/public/navigation.js
 M package-lock.json
 M package.json
 M scripts/apply-baota-archive.cjs
 M scripts/prepare-baota-archive.cjs
 M tests/run.cjs
 M tests/test-archive-local-save.cjs
 M tests/test-storage.cjs
 M tests/test-wecom-archive-http.cjs
 M tests/test-wecom-archive.cjs
?? backend/archive-credentials.js
?? backend/archive-identity.js
?? backend/archive-local.js
?? backend/archive-member-status.js
?? backend/archive-release.js
?? backend/archive-storage-usage.js
?? deploy/ARCHIVE-EMPLOYEES-OVERVIEW.md
?? deploy/ARCHIVE-IDENTITY-CHANGED-FILES.md
?? deploy/ARCHIVE-IDENTITY-RELEASE.md
?? deploy/ARCHIVE-IDENTITY-TEST-RESULTS.md
?? deploy/ARCHIVE-IDENTITY-V4.md
?? deploy/ARCHIVE-IDENTITY-V5-CHANGES.md
?? deploy/ARCHIVE-IDENTITY-V5.md
?? deploy/ARCHIVE-IDENTITY-V6-TESTS.md
?? deploy/ARCHIVE-IDENTITY-V6.md
?? deploy/ARCHIVE-IDENTITY-V7-CHANGES.md
?? deploy/ARCHIVE-IDENTITY-V7-TESTS.md
?? deploy/ARCHIVE-IDENTITY-V7.md
?? deploy/ARCHIVE-READING-REFRESH.md
?? deploy/ARCHIVE-STORAGE-CLARITY.md
?? deploy/migrations/2026-12-09-archive-identity.sql
?? deploy/migrations/2026-12-10-archive-credentials.sql
?? deploy/migrations/2026-12-10-archive-v7.sql
?? scripts/baota-archive-identity.cjs
?? scripts/update-archive-identity.sh
?? scripts/update-archive-members.sh
?? scripts/update-baota-stopped.cjs
?? scripts/update-officehub-v7.sh
?? scripts/verify-archive-identity.cjs
?? tests/fixtures/archive-acceptance-v6.json
?? tests/test-archive-access.cjs
?? tests/test-archive-config-browser.cjs
?? tests/test-archive-credentials.cjs
?? tests/test-archive-identity-browser.cjs
?? tests/test-archive-identity-tasks.cjs
?? tests/test-archive-identity.cjs
?? tests/test-archive-local.cjs
?? tests/test-archive-members.cjs
?? tests/test-archive-overview-browser.cjs
?? tests/test-archive-overview.cjs
?? tests/test-archive-recovery.cjs
?? tests/test-archive-release.cjs
?? tests/test-archive-storage-scope.cjs
?? tests/test-archive-sync-console-browser.cjs
?? tests/test-archive-sync-console.cjs
?? tests/test-baota-stopped.cjs
```
