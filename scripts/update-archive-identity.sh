#!/usr/bin/env bash
set -euo pipefail
export PATH="/www/server/nodejs/v24.16.0/bin:$PATH"
source_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
target_dir="${1:-/www/wwwroot/office-hub}"
node "$source_dir/scripts/baota-archive-identity.cjs" update "$source_dir" "$target_dir"
