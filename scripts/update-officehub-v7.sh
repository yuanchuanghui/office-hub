#!/usr/bin/env bash
# Run on the existing Baota host after stopping the original Node project.
set -euo pipefail
umask 077
export PATH="${OFFICEHUB_NODE_BIN:-/www/server/nodejs/v24.16.0/bin}:$PATH"
package_path="${1:-/www/backup/office-hub/OfficeHub-full-source-v7-2026-12-10.zip}"
target_dir="${2:-/www/wwwroot/office-hub}"
backup_root="${OFFICEHUB_BACKUP_ROOT:-/www/backup/office-hub}"
for program in node npm unzip sha256sum; do command -v "$program" >/dev/null || { printf 'Missing command: %s\n' "$program" >&2; exit 1; }; done
node -e 'if(Number(process.versions.node.split(".")[0])<24)throw Error("Node.js 24 or newer is required")'
[[ -f "$package_path" ]] || { printf 'Package does not exist: %s\n' "$package_path" >&2; exit 1; }
package_path="$(cd -- "$(dirname -- "$package_path")" && pwd -P)/$(basename -- "$package_path")"
if [[ -f "$package_path.sha256" ]]; then
  (cd -- "$(dirname -- "$package_path")" && sha256sum --check -- "$(basename -- "$package_path").sha256")
fi
mkdir -p -- "$backup_root"
backup_root="$(cd -- "$backup_root" && pwd -P)"
stage="$(mktemp -d "$backup_root/v7-stage.XXXXXX")"
cleanup(){ if [[ "$stage" == "$backup_root"/v7-stage.* && -d "$stage" ]]; then rm -rf -- "$stage"; fi; }
trap cleanup EXIT
unzip -Z -1 "$package_path" > "$stage/entries.txt"
while IFS= read -r entry; do
  case "$entry" in /*|*\\*|[A-Za-z]:*) printf 'Unsafe ZIP path\n' >&2; exit 1;; esac
  case "/$entry/" in */../*|*/./*) printf 'Unsafe ZIP traversal\n' >&2; exit 1;; esac
done < "$stage/entries.txt"
unzip -q "$package_path" -d "$stage/source"
node "$stage/source/scripts/update-baota-stopped.cjs" --source "$stage/source" --target "$target_dir" --backup-root "$backup_root"
printf '\nCode update completed. Start the original OfficeHub Node project in Baota.\n'
printf 'Check the original port: /api/health -> archiveBuild.revision = 20261210-identity-sync-v7\n'
