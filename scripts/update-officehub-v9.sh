#!/usr/bin/env bash
set -euo pipefail
archive="${1:-/www/backup/office-hub/OfficeHub-v9.zip}"
target="${2:-/www/wwwroot/office-hub}"
mode="${3:-}"
export PATH="${OFFICEHUB_NODE_BIN:-/www/server/nodejs/v24.16.0/bin}:$PATH"
command -v unzip >/dev/null
node -e 'if(Number(process.versions.node.split(".")[0])<24)throw Error("Node.js 24+ required")'
base="$(cd -- "$(dirname -- "$archive")" && pwd -P)"
name="$(basename -- "$archive")"
(cd -- "$base" && sha256sum --check -- "$name.sha256")
stage="$(mktemp -d "$base/v9-stage.XXXXXXXX")"
trap 'rm -rf -- "$stage"' EXIT
unzip -Z -1 "$archive" > "$stage/entries.txt"
while IFS= read -r entry; do
  case "$entry" in /*|*\\*|[A-Za-z]:*) exit 1;; esac
  case "/$entry/" in */../*|*/./*) exit 1;; esac
done < "$stage/entries.txt"
unzip -q "$archive" -d "$stage/source"
args=("$target")
if [[ -n "$mode" ]]; then
  [[ "$mode" == "--stopped" ]] || { echo "Unknown mode" >&2; exit 1; }
  args+=("$mode")
fi
node "$stage/source/scripts/update-officehub-v9.cjs" "${args[@]}"
