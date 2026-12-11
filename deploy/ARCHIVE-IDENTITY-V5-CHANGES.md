# V5 修改文件与验证清单

基于当前项目增量修改；原有工作区改动保留。完整功能说明及更新/回滚命令见V5优化与宝塔更新说明.md。

| 文件 | 变化 |
|---|---|
| backend/archive-member-status.js | 授权排序、中文字段选择、姓名来源、字母和userid降级诊断 |
| backend/archive-identity.js | 按授权范围同步通讯录，字母快照继续查询详情，空范围提示 |
| backend/wecom-archive.js | 授权筛选、带范围后台任务、存储统计接口、附件占用字段 |
| backend/archive-storage-usage.js（新增） | 逻辑大小/物理字节/数据库分配量分开测量，缓存和权限隔离 |
| backend/archive-local.js | 只向后端测量服务提供当前SQLite和附件目录 |
| backend/storage.js | MySQL共享表分配量和连接位置查询，无密码/Token输出 |
| backend/server.js | 注入实际存储信息提供器 |
| backend/archive-release.js | 运行版本20261209-identity-sync-v5，兼容协议4 |
| frontend/public/archive-ui.js | 授权默认/独立筛选、同步范围、姓名字段、存储页面、文件占用 |
| frontend/public/archive.css | 三项筛选排列、存储表格和窄屏滚动 |
| frontend/public/navigation.js | 存储页面导航和配置权限 |
| frontend/public/index.html | 前后端资源版本统一更新为V5 |
| scripts/update-baota-stopped.cjs | V5备份目录命名，沿用停止检查及备份更新 |
| tests/test-archive-storage-scope.cjs（新增） | 范围与姓名来源、存储口径、缓存、持久化及权限测试 |
| tests/test-archive-sync-console-browser.cjs | 授权默认/独立姓名筛选、存储页面实际HTTP及窄屏验证 |
| tests/test-storage.cjs | 独立MySQL实际分配量查询、中文测量记录重启保留 |
| tests/test-archive-sync-console.cjs / test-wecom-archive-http.cjs | V5运行版本断言 |
| tests/run.cjs | 主回归增加新测试，共40项 |
| README.md / deploy/ARCHIVE-IDENTITY-V5.md | 最新功能、验证范围、更新与回滚说明 |

发布时npm构建的frontend/dist与public保持一致。原有身份表SQL位于deploy/migrations/2026-12-09-archive-identity.sql；V5复用details，不新增破坏性迁移。

测试日志：v5-full-tests.txt（40项主回归）、v5-mysql-tests.txt（隔离真实MySQL）、v5-sync-browser-tests.txt（本机HTTP按钮/授权/存储）、v5-chat-browser-tests.txt、v5-overview-browser-tests.txt（聊天及总览15秒刷新）。全程未测试线上，不能将夹具姓名当成真实企业返回。
