# OfficeHub 企业微信会话存档部署与验收

此模块使用企业微信官方会话存档 **Finance C SDK**。项目内的 `scripts/wecom-archive-sdk.py` 仅通过 `ctypes` 调用官方 `.so`，不包含 SDK 文件，也不提供虚构的生产聊天数据。开通版本、成员范围、调用 IP、公钥和 Secret 以企业微信管理后台实际显示为准。[官方开发文档](https://developer.work.weixin.qq.com/document/path/91774)。

## 1. 部署前备份

先停止宝塔中的唯一 `office-hub` Node 项目，确认没有第二个 PM2 实例占用同一数据目录和端口。备份整个 `/www/wwwroot/office-hub/data`，尤其是 `officehub.json` 和 `.encryption-key`；MySQL 模式先使用 `mysqldump` 备份数据库，并备份 `/www/wwwroot/office-hub/data/archive-media`。不要在更新时删除原数据、账号、密钥、Nginx 站点配置。

新增 MySQL 表见 `deploy/migrations/2026-12-08-wecom-archive.sql`。程序启动也会以 `CREATE TABLE IF NOT EXISTS` 建表；先在测试库运行迁移，再部署生产库。JSON 模式沿用现有 `officehub.json`，存档量大时建议使用 MySQL。

本地生成**纯代码**更新包：`powershell -File scripts/package-baota-archive.ps1`。ZIP 位于 `releases/OfficeHub-wecom-archive-code-<时间>.zip`，不含 `data`、本地账号、密钥或 `node_modules`。上传 ZIP 到宝塔 `/www/backup/office-hub/` 并解压到独立目录，保证解压目录中直接有 `archive-release-manifest.json`。停止原 Node 项目后执行：

```bash
cd /www/backup/office-hub/OfficeHub-wecom-archive-code-<实际时间>
export PATH=/www/server/nodejs/v24.16.0/bin:$PATH
node scripts/apply-baota-archive.cjs --source "$PWD" --target /www/wwwroot/office-hub --dry-run
node scripts/apply-baota-archive.cjs --source "$PWD" --target /www/wwwroot/office-hub --apply
```

正式执行会先备份目标代码至输出的 `backup` 路径；目标 `data`、数据库和原密钥不被复制覆盖。随后按下文安装依赖并启动宝塔原项目。不要直接把 ZIP 解压到 `frontend/dist`，也不要启动第二份同目录 OfficeHub。

## 2. 安装服务依赖

在宝塔服务器核对架构：

```bash
uname -m
ldd --version | head -1
python3 --version
```

从企业微信**官方开发文档**下载适配当前 Linux 架构的会话存档 SDK，放在非 Web 目录，例如 `/opt/wecom/`。确认 `.so` 与其依赖库均可被运行 OfficeHub 的系统用户读取。不同官方 SDK 版本可能要求不同 OpenSSL ABI；使用 `ldd /opt/wecom/libWeWorkFinanceSdk_C.so` 检查，不要在生产机器用来源不明的二进制覆盖系统库。

```bash
cd /www/wwwroot/office-hub
export PATH=/www/server/nodejs/v24.16.0/bin:$PATH
npm ci --omit=dev
npm run build
export OFFICEHUB_WECOM_ARCHIVE_SDK=/opt/wecom/libWeWorkFinanceSdk_C.so
export OFFICEHUB_WECOM_ARCHIVE_PYTHON=python3
python3 scripts/wecom-archive-sdk.py <<<'{"op":"status"}'
```

`status.installed` 与 `status.loaded` 都必须为 `true`。宝塔 Node 项目环境变量中永久配置 SDK 路径、Python 命令及可用的中文 TTF 字体 `OFFICEHUB_ARCHIVE_PDF_FONT`。上述 `export` 只在当前终端有效。服务端私钥和会话 Secret 用现有 `.encryption-key` 加密，不能更换或漏传该文件。媒体密文写入 `DATA_DIR/archive-media`，该目录不能成为 Nginx 静态网站根目录。

Nginx 保持现有 `/api/` 转发至 OfficeHub Node 端口，并把 `frontend/dist` 作为前端根目录。企业微信事件 URL 经同一个 HTTPS 域名访问 `/api/wecom-archive/callback/<工作空间ID>`，不新增公网端口。回调 URL 由页面生成；如页面显示 `http://`，先检查代理的 `X-Forwarded-Proto` 和 HTTPS 配置。重新启动原宝塔 Node 项目一次即可。服务自动按配置间隔拉取，回调仅用于加快触发。

## 3. 企业微信后台配置

1. 开通企业微信**会话内容存档**产品，确认版本支持所需接口，并明确告知存档员工、配置存档成员范围。与客户会话需遵守企业微信显示的客户同意状态。
2. 在 OfficeHub 超级管理员账号中进入「会话存档 → 接口配置」，填写企业 ID、会话存档专用 Secret、服务器公网出口 IP。
3. 输入公钥版本号，点击「生成 RSA 密钥」，把页面显示的公钥和相同版本号配置到企业微信后台。**私钥仅在服务器加密保存，不会返回浏览器。** 后续轮换时增加新版本号，不要删除旧版本私钥，直到历史消息全部处理完。
4. 若使用事件回调，在页面输入企业微信后台配置的 Token 与 EncodingAESKey，把页面生成的 HTTPS 地址粘贴到企业微信后台并完成验证。
5. 在企业微信后台配置服务器真实出口 IP 白名单，开通会话内容存档接口权限。若还需显示员工姓名、部门和客户姓名、标签，分别配置**有相应可见范围的通讯录应用 Secret**与**客户联系 Secret**；两者与存档 Secret 分开填写，加密保存。员工/客户资料接口若拒绝，保留已同步的 ID，并在结果中显示失败数量，不推测或伪造资料。
6. 点击「测试 SDK」「从企业微信同步成员」「立即同步」。如已配置客户联系 Secret，再点击「同步客户资料」。确认官方返回真实消息后才开启自动同步；默认间隔 60 秒。页面尚未获取真实消息时显示空状态。单聊和群聊的客户同意状态通过企业微信官方接口按需查询。

## 4. 核验与日志

```bash
curl -fsS http://127.0.0.1:8788/api/health
curl -fsS https://YOUR_DOMAIN/api/health
python3 /www/wwwroot/office-hub/scripts/wecom-archive-sdk.py <<<'{"op":"status"}'
```

会话存档接口必须带已有 OfficeHub 登录会话。登录后核对「接口配置」SDK 状态、同步日志、游标和消息数；使用一条**真实且已授权**的测试会话检查解密、媒体下载与成员权限。未取得企业微信凭证和官方 SDK 时，只能做本地逻辑测试，不能宣称实网验收通过。会话内容存档仅能读取官方接口返回的数据，不支持恢复之前未合法取得的撤回消息。

可在项目目录运行 `npm test`；新增用例覆盖 RSA 版本匹配、持久化后推进游标、解密失败重试、权限范围、媒体加密存储、CSV/XLSX/PDF 导出和回调签名。测试使用隔离的临时目录和受控 SDK 适配器，不会向企业微信发送消息。

## 5. 回滚

停止 OfficeHub。恢复**本次部署前**的代码、`frontend/dist`、数据库备份和 `data` 目录，然后启动原 Node 项目并检查 `/api/health`。不要只回滚 `officehub.json` 而保留另一版本的 `.encryption-key`。MySQL 的新增空表可保留；回滚无需执行删表。若已有真实存档消息，先另行备份新增的 `wecom_archive_*` 表及 `archive-media`，防止回滚时丢失后来同步的数据。

## 当前功能边界

- 「接口配置 → 服务器存档与附件缓存」可暂停服务器新增聊天记录，并分别控制图片、语音、视频和其他附件在首次查看后是否缓存到服务器。关闭服务器存档会阻止服务器自动、回调和手动同步；浏览器中主动点击的「同步新消息到电脑」仍可工作。已有服务器记录与已缓存附件不自动删除，恢复后可继续服务器同步。关闭附件缓存仅影响今后首次获取的文件；附件内容仍需经过服务器转发给浏览器。
- 「保存到我的电脑 → 选择文件夹并同步新消息」按本机文件夹中的游标从官方 SDK 拉取、解密，逐批写入 `officehub-聊天-<起止seq>.jsonl`，可选把附件写入 `officehub-附件`；每批文件写完后才更新 `officehub-wecom-local-state.json`。这条流程不在服务器保存新聊天正文或附件，但服务器仍会写入必要的操作审计和应用配置。「导出服务器已有记录」则下载已持久化的记录为 CSV。
- 本机同步需要用户主动点击并选择文件夹。支持该操作的浏览器需要安全上下文（HTTPS 或 localhost）及 File System Access API，例如新版 Chrome/Edge。浏览器不支持时，已有记录导出退化为普通 CSV 下载（不含附件）；本机直接同步不可用。电脑关机、网页关闭或没有授权时，OfficeHub 无法在后台自动写入电脑文件夹；若需要无人值守本地归档，需要另行安装并运行本机程序。
- 本机导出前请先确认服务器已同步到需要的日期。导出后关闭服务器存档不会清空旧记录；如需删除服务器历史数据，应另行执行经备份和核对的清理操作。
- 只从企业微信官方接口读取已授权会话。产品版本、回调权限、成员范围与 SDK ABI 必须在目标企业/服务器现场验证。
- 存档成员接口先返回成员 UserID；配置额外的通讯录应用或客户联系 Secret 且拥有接口权限时可补充姓名、部门和客户标签。没有这些权限时只显示已获批的 ID，不推测资料。客户详情接口只适用于该应用可见的外部联系人。
- 默认 60 秒拉取，进程内防并发；部署时保持单个 OfficeHub 实例。多实例分布式锁、跨库全文检索与大规模归档分库尚未实现。
- 对于非标准消息类型保留官方原始 JSON 的服务端密文，并在有权查询时返回类型与可用摘要；少数格式需要根据实际企业消息样本补专用视图。
