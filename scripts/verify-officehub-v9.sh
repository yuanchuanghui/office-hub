#!/usr/bin/env bash
set -euo pipefail
umask 077
project="${1:-/www/wwwroot/office-hub}"
cd -- "$project"
export PATH="${OFFICEHUB_NODE_BIN:-/www/server/nodejs/v24.16.0/bin}:$PATH"
export OFFICEHUB_VERIFY_ORIGIN="${OFFICEHUB_VERIFY_ORIGIN:-https://suochuangxing.cn}"
node scripts/verify-officehub-build.cjs "$OFFICEHUB_VERIFY_ORIGIN"
export OFFICEHUB_VERIFY_BASE="${OFFICEHUB_VERIFY_BASE:-http://127.0.0.1:8788}"
node -e 'const u=new URL(process.env.OFFICEHUB_VERIFY_BASE); if(!["127.0.0.1","localhost","[::1]"].includes(u.hostname))process.exit(1)'
if [[ -z "${OFFICEHUB_VERIFY_EMAIL:-}" ]]; then read -r -p 'OfficeHub 管理员邮箱: ' OFFICEHUB_VERIFY_EMAIL;fi
export OFFICEHUB_VERIFY_EMAIL
if [[ -z "${OFFICEHUB_VERIFY_WORKSPACE:-}" ]]; then
  read -r -p '工作空间 ID（默认 default）: ' workspace
  export OFFICEHUB_VERIFY_WORKSPACE="${workspace:-default}"
fi
if [[ -z "${OFFICEHUB_VERIFY_PASSWORD_FILE:-}" ]]; then
  password_file="$(mktemp)"
  trap 'rm -f -- "$password_file"' EXIT
  read -rs -p 'OfficeHub 登录密码: ' verify_password
  printf '\n'
  printf '%s' "$verify_password" > "$password_file"
  unset verify_password
  export OFFICEHUB_VERIFY_PASSWORD_FILE="$password_file"
fi
export OFFICEHUB_EXPECTATION_FILE="$PWD/tests/fixtures/archive-acceptance-v6.json"
node scripts/verify-archive-identity.cjs --sync --conversations
