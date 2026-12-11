#!/usr/bin/env bash
set -euo pipefail
export PATH="/www/server/nodejs/v24.16.0/bin:$PATH"
source_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
target_dir="${1:-/www/wwwroot/office-hub}"
command -v node >/dev/null
command -v pm2 >/dev/null
node "$source_dir/scripts/apply-baota-archive.cjs" --source "$source_dir" --target "$target_dir" --dry-run
# Match only the existing application's exact script location; never stop other apps.
process_id="$(pm2 jlist 2>/dev/null | TARGET_DIR="$target_dir" node -e '
let input="";process.stdin.on("data",c=>input+=c);process.stdin.on("end",()=>{
const path=require("path"),target=path.resolve(process.env.TARGET_DIR);
const apps=JSON.parse(input).filter(x=>["server.js","baota-start.cjs"].some(name=>path.resolve(x.pm2_env?.pm_exec_path||"")===path.join(target,"backend",name)));
if(apps.length!==1){console.error("无法唯一识别原 OfficeHub 进程，请在宝塔停止原项目后按部署文档更新。");process.exit(1);}process.stdout.write(String(apps[0].pm_id));});')"
pm2 stop "$process_id"
if ! node "$source_dir/scripts/apply-baota-archive.cjs" --source "$source_dir" --target "$target_dir" --apply; then
  echo '更新失败，项目保持停止。请核对输出；不要启动第二份项目。' >&2
  exit 1
fi
pm2 restart "$process_id"
curl -fsS --retry 8 --retry-connrefused --retry-delay 1 --max-time 5 http://127.0.0.1:8788/api/health
echo
echo '代码已更新并启动。浏览器强制刷新，选择全部版本后同步成员，再运行分项连接检测。'
