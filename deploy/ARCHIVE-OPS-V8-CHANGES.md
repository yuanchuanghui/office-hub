# V8 修改文件清单

以本轮开始时最新完整工作目录快照为基准；保留原有未提交改动。新增查询索引和读取审计不迁移或覆盖原消息数据库。frontend/dist由当前public重建。

| 文件 | 变化 | 说明 |
|---|---|---|
| backend/archive-health.js | 新增 | 拉取心跳、状态分类、可见失败与未识别任务、耗尽重排 |
| backend/archive-identity.js | 修改 | 单条索引投影带回完整参与者及原始字段 |
| backend/archive-local.js | 修改 | SQLite变更版本号、过期清理快照/恢复、提交后删除附件 |
| backend/archive-permissions.js | 新增 | 明确授权模式、兼容旧范围、预览指纹与全范围确认 |
| backend/archive-query.js | 新增 | 可重建SQLite元数据索引、增量更新、SQL范围过滤、分页及员工/会话聚合 |
| backend/archive-read-audit.js | 新增 | 独立加密追加读取审计，立即落盘；避免每页查询保存整个消息库 |
| backend/archive-release.js | 修改 | V8运行标识与协议5 |
| backend/archive-retention.js | 新增 | 统一保留期、24小时首次安排、预览确认、双存储回滚及重启恢复、附件删除队列 |
| backend/archive-storage-usage.js | 修改 | 按范围30次快照、90天日汇总、磁盘剩余、阈值告警与5分钟后台检查 |
| backend/server.js | 修改 | 服务接受请求前恢复中断清理；允许提供新的操作页面脚本 |
| backend/wecom-archive.js | 修改 | 新API与索引路由、加密范围游标、保留/健康/容量整合、授权预览、审计性能 |
| frontend/public/archive-operations-ui.js | 新增 | 保留策略、姓名授权选择/预览、容量趋势/阈值、健康总览真实操作界面 |
| frontend/public/archive-ui.js | 修改 | 接入新页面、实际保留策略入口、游标翻页、容量面板和版本核对 |
| frontend/public/archive.css | 修改 | 新操作界面、磁盘阈值颜色及响应式布局 |
| frontend/public/index.html | 修改 | 新脚本入口与V8缓存版本 |
| frontend/public/navigation.js | 修改 | 同步健康总览菜单及统计权限路由 |
| scripts/update-baota-stopped.cjs | 修改 | V8一致性备份目录，保留原运行配置 |
| scripts/update-officehub-v8.sh | 新增 | V8宝塔校验、备份和更新入口 |
| tests/run.cjs | 修改 | 主回归新增3脚本，共45项 |
| tests/test-archive-config-browser.cjs | 修改 | 真实UI注册登录、保留/权限/健康/容量操作与截图检查 |
| tests/test-archive-identity-browser.cjs | 修改 | 保留功能测试，Windows暂时占用隔离临时目录时留下检查副本 |
| tests/test-archive-operations.cjs | 新增 | 五项优化的功能、权限、回滚、游标、容量后台监测及健康测试 |
| tests/test-archive-overview-browser.cjs | 修改 | 保留功能测试，Windows临时目录清理容错 |
| tests/test-archive-performance.cjs | 新增 | 10万条查询测试、页正文解密计数、增量及读取不全库写入 |
| tests/test-archive-retention-recovery.cjs | 新增 | 模拟清理两种提交阶段中断并重启恢复，实际加密意图与审计 |
| tests/test-archive-storage-scope.cjs | 修改 | 新容量报告版本及索引/审计文件实际占用口径 |
| tests/test-archive-sync-console-browser.cjs | 修改 | 保留功能测试，Windows临时目录清理容错 |
| tests/test-archive-sync-console.cjs | 修改 | V8协议和后端版本检查 |
| tests/test-storage.cjs | 修改 | 独立MySQL上验证新SQL、实际清理、明确授权、日容量持久化 |
| tests/test-wecom-archive-http.cjs | 修改 | V8实际健康/静态版本检查 |
| deploy/ARCHIVE-OPS-V8-TESTS.md | 新增 | 实际测试结果与未验证范围 |
| deploy/ARCHIVE-OPS-V8.md | 新增 | 操作说明、部署/回滚和性能限制 |
| deploy/migrations/2026-12-10-archive-ops-v8.sql | 新增 | 原数据库增量兼容说明，不清表或改写原消息 |
| README.md | 修改 | 最新V8入口 |
| deploy/ARCHIVE-OPS-V8-CHANGES.md | 新增 | 本清单 |

逐文件修改前后SHA256见OfficeHub-v8-source-changes.json；完整源码包的每个文件SHA256见archive-release-manifest.json。
