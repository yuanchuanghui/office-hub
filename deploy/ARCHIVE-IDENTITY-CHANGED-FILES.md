# 修改文件清单

比较基线为首次专项修复开始时的完整工作目录快照，保留用户原有未提交修改，包含V4后台同步、身份/授权明确状态和布局优化。

当前累计新增或修改 39 个文件，没有删除基线源码。frontend/dist为构建产物，随包交付。

| 类型 | 文件 |
|---|---|
| 修改 | `README.md` |
| 新增 | `backend/archive-identity.js` |
| 修改 | `backend/archive-local.js` |
| 新增 | `backend/archive-member-status.js` |
| 新增 | `backend/archive-release.js` |
| 修改 | `backend/server.js` |
| 修改 | `backend/storage.js` |
| 修改 | `backend/wecom-archive.js` |
| 修改 | `backend/workspaces.js` |
| 新增 | `deploy/ARCHIVE-EMPLOYEES-OVERVIEW.md` |
| 新增 | `deploy/ARCHIVE-IDENTITY-CHANGED-FILES.md` |
| 新增 | `deploy/ARCHIVE-IDENTITY-RELEASE.md` |
| 新增 | `deploy/ARCHIVE-IDENTITY-TEST-RESULTS.md` |
| 新增 | `deploy/ARCHIVE-IDENTITY-V4.md` |
| 新增 | `deploy/ARCHIVE-READING-REFRESH.md` |
| 新增 | `deploy/migrations/2026-12-09-archive-identity.sql` |
| 修改 | `frontend/public/app.js` |
| 修改 | `frontend/public/archive-ui.js` |
| 修改 | `frontend/public/archive.css` |
| 修改 | `frontend/public/index.html` |
| 修改 | `frontend/public/navigation.js` |
| 修改 | `scripts/apply-baota-archive.cjs` |
| 新增 | `scripts/baota-archive-identity.cjs` |
| 修改 | `scripts/prepare-baota-archive.cjs` |
| 新增 | `scripts/update-archive-identity.sh` |
| 新增 | `scripts/update-baota-stopped.cjs` |
| 新增 | `scripts/verify-archive-identity.cjs` |
| 修改 | `tests/run.cjs` |
| 新增 | `tests/test-archive-identity-browser.cjs` |
| 新增 | `tests/test-archive-identity-tasks.cjs` |
| 新增 | `tests/test-archive-identity.cjs` |
| 新增 | `tests/test-archive-overview-browser.cjs` |
| 新增 | `tests/test-archive-overview.cjs` |
| 新增 | `tests/test-archive-release.cjs` |
| 新增 | `tests/test-archive-sync-console-browser.cjs` |
| 新增 | `tests/test-archive-sync-console.cjs` |
| 新增 | `tests/test-baota-stopped.cjs` |
| 修改 | `tests/test-storage.cjs` |
| 修改 | `tests/test-wecom-archive-http.cjs` |

完整包不含业务data、.env、加密密钥、node_modules、Git历史或本地预览副本。
