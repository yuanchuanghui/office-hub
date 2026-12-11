# OfficeHub V9 会话存档身份修复与部署

版本为 `20261210-archive-identity-v9`，协议号沿用 5。发布基于 `F:\\study\\OfficeHub` 的完整工作目录，包括之前尚未提交的 V8 功能。ZIP 含后端、前端源码和构建结果、测试、共享模块、部署文件与锁定依赖清单。依赖由 `npm ci` 安装。

## 已核实的故障

2026-12-10 检查 `https://suochuangxing.cn/api/health` 得到 HTTP 200、MySQL、V8 后端。首页引用 `archive-ui.js?v=20261209-identity-sync-v5`，下载该脚本也读到了 V5 常量和提交 `memberSecret` 的旧表单。首页没有加载 V8 的 archive-operations-ui.js。这证实了公开站点的版本错配。尚不能据此确定是 Nginx 根目录、发布副本还是缓存导致错配。宝塔 /home 与 /files 在当前客户端均返回 HTTP 404，本次未登录生产后台或读取生产凭证。

旧凭证选择器会在 appSecretEncrypted 缺失时回退到 selfAppSecretEncrypted 或 memberSecretEncrypted，后者产生 legacy_member_unverified。它表示历史字段的用途未经核实，与员工身份验证是两件事。旧页面还可能把历史字段作为“已配置”显示。源码中没有发现存档模块通过环境变量替换数据库应用 Secret；会话存档 SDK 和独立客户群群发模块各自有不同调用路径。原 Token 键已包含企业、用途和指纹，未发现员工接口与存档接口共用同一个缓存键。

原调用没有把真实 HTTP 状态送到缓存记录。刷新清缓存后仍被原 48009 隔离记录拒绝，成功的 user/get 也没有传验证证据，导致隔离和验证状态无法正确更新。原“检测全部”先检测存档 Token，员工测试依赖先取得授权名单且只读取资料，未更新员工表。旧实现也没有在业务调用返回后阻止已过期的配置结果入库。以上均为源码可复现问题。生产 48009 对应的 Secret 是否就是终端使用的 Secret，只能以部署后的指纹和真实响应确定。

## 凭证与存储

- 员工与部门固定读取当前空间的 `appSecretEncrypted`。存档授权从 `secretEncrypted` 读取。客户联系按显式选择使用 `customerSecretEncrypted` 或已获客户联系权限的自建应用，各用途独立缓存。两个旧字段保留；只有旧字段时页面说明缺少自建应用配置。若只有旧字段，在「会话存档 → 接口配置 → OfficeHub 自建应用 Secret」保存已在腾讯云终端验证的 Secret。旧浏览器提交 memberSecret 将收到版本提示。
- 保存后回读持久层。每次单项诊断也从 MySQL 的 `wecom_archive_config` 或所选 JSON 工作空间回读，然后核对运行进程配置。缓存包含工作空间、CorpID、类型、用途和 SHA-256 指纹。修改对应凭证会使旧缓存和在途请求失效。
- 管理员打开「企业微信接口凭证诊断」，可分别测试 Token、员工、部门、授权名单和客户。输入原始 userid / external_userid 可指定测试对象。勾选「绕过旧Token缓存重新检测」后会实际请求 gettoken。UI 提供字段、CorpID、指纹、HTTP、官方码、时间、缓存情况及当前进程版本、PID、目录和工作空间。成功取得 Token 本身不会解除员工接口的 48009 隔离；匹配 userid 的官方资料成功响应会解除隔离。缓存 Token 被拒时只做一次换 Token 重试。
- 在宝塔终端比较与原实测 Secret 的指纹（输入隐藏，不写入命令历史、不打印明文）。

```bash
read -rs -p '已验证的自建应用 Secret: ' app_secret; printf '\\n'
printf '%s' "$app_secret" | sha256sum
unset app_secret
```

- 本次没有 DDL，也不需要导入 SQL。沿用原加密密钥和原表，诊断结果使用原工作空间同步状态，身份来源写入原员工资料。按相同企业和精确 userid 更新官方姓名、别名、全部部门和身份时间。客户关系按企业、员工、客户区分，并合并企业微信返回的跟进人分页。全量及历史身份修复会补齐旧单聊的派生索引，保留消息正文、原始参与者、附件、游标和原会话行。旧备注只在目标唯一时复制。既有保留策略继续按管理员原设置运行。

## 实测与验收边界

腾讯云终端的四条 `user/get` 成功响应和部门名称来自用户 2026-12-10 的实测。本次隔离回归把相同的官方字段送入实际同步、存储、查询代码；不将验收样本写入生产。四名员工均通过姓名、别名及全部部门名称检查。

| userid | 姓名 | 别名 | 部门（ID） |
|---|---|---|---|
| 155bd915037b0647eaf3bb8a9b885aa6 | 莹莹高端设计 | 莹莹高端设计 | 金牌对接（对外）13 |
| 18839 | 小墨高端定制 | 小墨老师（李老师） | 金牌对接（对外）13 |
| YuanChuangHui | 高端设计定制 | 高端设计服务 | 设计定制 9、分析师 12、金牌设计师 8、墨海屋前端老师 6、墨海屋咨询中心 1 |
| 1 | 李老师 | 1 | 分析师 12 |

- 本地项目完整回归通过。额外测试验证独立缓存、Secret 轮换、失败的在途请求不能回写、强制刷新、数据库与进程不一致、缺少正式字段、503 非 JSON 响应及真实驱动数据回读。隔离 MySQL 实例通过重启持久化、失败回滚、锁与历史数据保留检查。
- 浏览器回归覆盖配置保存、员工列表、分页、人工映射、会话详情、双向气泡和分员工备注。源码可复现的 SVG 路径是会话摘要、消息正文或身份显示字段含图形标记时，通用 HTML 转义将标记原样作为可见文字输出。V5 的头像组件还会把姓名放进图片 alt，图片失败时由浏览器显示。V9 在展示层识别原始或实体编码的 SVG，只显示「[SVG 图形]」，保留普通文本和原始记录。头像使用现有统一组件，图片失败移除 img，显示后备字符。没有执行 API 图形内容或用 CSS 隐藏故障。已检查带 SVG 的摘要、正文、异常头像输入和加载失败。生产页面底部具体输入字段仍需登录该会话核对。
- 当前本地业务工作空间未配置这三类 Secret。本次没有取得生产员工、授权名单或客户接口的新响应，也没有改动生产服务器。真实的客户昵称、员工备注和头像取决于实际客户联系授权。部署后的失败项会保留错误与原始 ID。

## 宝塔部署

上传 `OfficeHub-v9.zip`、`OfficeHub-v9.zip.sha256` 和 `update-officehub-v9.sh` 至 `/www/backup/office-hub/`。脚本默认目标为 `/www/wwwroot/office-hub`。先核对这是原 Node 项目目录；安装路径不同则更改第 2 个参数。默认 Node 路径为 /www/server/nodejs/v24.16.0/bin，其他安装可设置 `OFFICEHUB_NODE_BIN`。脚本需要 Node 24+、npm、unzip 和原数据库的 mysqldump 备份权限。

**原服务由 PM2 管理时的一键命令**（以能看到该原项目的同一 PM2 用户运行）：

```bash
cd /www/backup/office-hub && bash update-officehub-v9.sh OfficeHub-v9.zip /www/wwwroot/office-hub
```

脚本校验 ZIP 和清单，匹配唯一原项目，读取原端口的健康状态确认存储驱动，停止原项目，备份数据库、数据目录、密钥、运行配置和代码，再安装并重启原实例。外网验证会分别读取健康接口、首页引用和实际 JS。备份失败或版本校验失败会返回非零，检查输出后再操作。包内示例 runtime.json 不会替换生产配置。

**用宝塔面板直接管理、没有对应 PM2 实例时**，在原项目页面记下原端口、数据目录、Node 版本和运行环境，停止原项目。以下示例使用已确认的 MySQL，端口 8788 需与原项目核对。原 MYSQL_* 以及 DATA_DIR 应来自原项目的 .env 或运行环境，不能用示例连接替换。

```bash
cd /www/backup/office-hub && OFFICEHUB_STORAGE=mysql OFFICEHUB_PORT=8788 bash update-officehub-v9.sh OfficeHub-v9.zip /www/wwwroot/office-hub --stopped
```

完成后在宝塔启动同一项目。若 Nginx 使用单独的 OfficeHub 静态根目录，脚本会尝试识别 suochuangxing.cn 的宝塔 vhost 中唯一的根目录。若使用 include、alias 或多个 root，在上述命令前明确设置 `OFFICEHUB_WEBROOT=/实际的OfficeHub静态目录`。该目录必须含原 OfficeHub 首页和脚本，独立静态文件会先备份。若公网首页仍返回旧版，应核对 `location /` 的实际 root、入口文件和页面缓存。后台 PID、目录、空间由管理员诊断页面核实。勿根据单个健康接口判断前端已更新。

## 部署后验证

```bash
cd /www/wwwroot/office-hub
export PATH="/www/server/nodejs/v24.16.0/bin:$PATH"
node scripts/verify-officehub-build.cjs https://suochuangxing.cn
OFFICEHUB_VERIFY_BASE=http://127.0.0.1:8788 bash scripts/verify-officehub-v9.sh "$PWD"
```

第一条检查公共站点后端、实际 HTML 与 JS 的修订。第二条仅在服务器回环地址登录，交互输入 OfficeHub 管理员邮箱、密码和实际工作空间，逐项请求真实接口、检查上述员工及部门名称、同步历史身份、抽查会话双方。需要有配置权限的 OfficeHub 账号。凭证密码通过临时私有文件传递并在结束时删除。未发现客户样本、客户接口授权失败或四人核验失败会给出具体结果并返回非零。工作空间有多个客户时，也可在诊断面板输入指定 external_userid。验收报告含企业身份信息，请保存在服务器私有目录。重启原实例后重复命令，可复核数据库读取、凭证指纹与人员身份。

回退代码应先停原服务，在此次时间戳备份目录中找到 `code/`，恢复到原项目，独立静态根目录则恢复 `webroot-v9-*` 的静态备份，按原锁文件安装依赖，启动原项目。正常代码回退无需恢复业务数据库；用旧数据库快照会丢失更新后新增记录。

## 本次修改文件清单

- 后端：`backend/archive-credentials.js`、`backend/wecom-archive.js`、`backend/archive-identity.js`、`backend/archive-member-status.js`、`backend/archive-release.js`、`backend/storage.js`、`backend/server.js`。
- 前端：`frontend/public/archive-ui.js`、`frontend/public/archive.css`、`frontend/public/index.html` 及构建产物 `frontend/dist/`。
- 发布与验收：`scripts/update-officehub-v9.sh`、`scripts/update-officehub-v9.cjs`、`scripts/verify-officehub-build.cjs`、`scripts/verify-officehub-v9.sh`、`scripts/verify-archive-identity.cjs`、`README.md`、本说明。
- 测试：`tests/test-archive-credentials.cjs`、`tests/test-archive-identity-browser.cjs`、`tests/test-archive-identity-tasks.cjs`、`tests/test-archive-identity.cjs`、`tests/test-archive-members.cjs`、`tests/test-archive-overview.cjs`、`tests/test-archive-storage-scope.cjs`、`tests/test-archive-sync-console.cjs`、`tests/test-storage.cjs`、`tests/test-wecom-archive.cjs`、`tests/test-wecom-archive-http.cjs`、`tests/fixtures/archive-acceptance-v6.json`。
