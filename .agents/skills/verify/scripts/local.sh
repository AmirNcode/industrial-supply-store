#!/bin/bash
# Run from a dedicated review worktree. Never reuse a development database.
set -euo pipefail
cd "$(dirname "$0")/../../../.."
[[ -f .git && -x node_modules/.bin/playwright ]] || {
  echo 'Use a linked Git worktree with dependencies installed.' >&2
  exit 1
}
for file in .[eE][nN][vV] .[eE][nN][vV].*; do
  if [[ "$file" != .env.example && ( -e "$file" || -L "$file" ) ]]; then
    echo "Refusing $file. Use a fresh worktree without environment files." >&2
    exit 1
  fi
done
# Check the actual browser before spending time on the database and build.
browser_dir=${PLAYWRIGHT_BROWSERS_PATH:-}
if [[ -z "$browser_dir" && -d node_modules/.cache/temex-playwright ]]; then
  browser_dir="$PWD/node_modules/.cache/temex-playwright"
fi
env -i HOME="$HOME" PATH="$PATH" TMPDIR="${TMPDIR:-/tmp}" PLAYWRIGHT_BROWSERS_PATH="$browser_dir" \
  node -e "require('@playwright/test').chromium.launch().then(b => b.close())"
[[ -z "${DOCKER_HOST:-}" ]] || { echo 'Refusing a Docker host override.' >&2; exit 1; }
socket=$(docker context inspect --format '{{.Endpoints.docker.Host}}')
[[ "$socket" == unix://* ]] || { echo 'Use local Docker only.' >&2; exit 1; }
# Pin the socket even if another terminal switches the default Docker context.
local_docker() {
  env -u DOCKER_CONTEXT docker --host "$socket" "$@"
}
pw=$(node -p "require('crypto').randomBytes(20).toString('hex')")
name="temex-verify-$(node -p "require('crypto').randomUUID()")"
cleanup() {
  local owned
  owned=$(local_docker ps -aq --no-trunc --filter "label=temex.verify=$name" --filter "name=^/${name}$") || {
    echo "Could not check $name for cleanup." >&2
    exit 1
  }
  if [[ -n "$owned" ]]; then
    # Also remove a container left in Created state before Postgres started.
    # Only the unique name AND matching label from this run can reach this point.
    [[ "$owned" =~ ^[a-f0-9]{64}$ ]] && local_docker rm -fv "$owned" >/dev/null || {
      echo "Check temporary container $name" >&2
      exit 1
    }
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP
echo "Temporary Postgres $name"
id=$(local_docker run -d --rm --pull=never --name "$name" --label "temex.verify=$name" \
  -p 127.0.0.1::5432 -e POSTGRES_DB=isupply -e POSTGRES_USER=isupply \
  -e POSTGRES_PASSWORD="$pw" -e 'POSTGRES_INITDB_ARGS=--locale=C --encoding=UTF8' postgres:17-alpine)
[[ "$id" =~ ^[a-f0-9]{64}$ ]]
endpoint=$(local_docker port "$id" 5432/tcp)
[[ "$endpoint" =~ ^127\.0\.0\.1:[0-9]+$ ]]
url="postgres://isupply:$pw@$endpoint/isupply"
for ((n=0;n<60;n++)); do
  if local_docker exec "$id" pg_isready -h 127.0.0.1 -U isupply -d isupply >/dev/null; then break; fi
  sleep 1
done
local_docker exec "$id" pg_isready -h 127.0.0.1 -U isupply -d isupply
port=$(node -e "const s=require('net').createServer().listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})")
# Match CI and prevent ambient credentials or an external browser target reaching the app.
run() {
  env -i HOME="$HOME" PATH="$PATH" TMPDIR="${TMPDIR:-/tmp}" CI=true NEXT_TELEMETRY_DISABLED=1 \
    PLAYWRIGHT_BROWSERS_PATH="$browser_dir" DATABASE_URL="$url" DIRECT_DATABASE_URL="$url" PLAYWRIGHT_PORT="$port" \
    AUTH_SECRET="trial-$pw" ADMIN_PASSWORD=ci-admin-password E2E_ADMIN_PASSWORD=ci-admin-password \
    TRUSTED_PROXY_HEADER=x-forwarded-for SELLER_EMAIL=sales@ci.example.org \
    SELLER_PHONE='+98 21 1111 2222' USD_TO_TOMAN=110000 "$@"
}
run npm run db:bootstrap:local
run npm run test:db
run npm run db:verify
run npm run build
run npm run test:e2e -- --retries=0
# The demo spec needs a separate server and orders from the main suite.
run env DEMO_MODE=1 E2E_DEMO_MODE=1 npm run test:e2e -- demo-mode.spec.ts --project=desktop-chromium --retries=0 --reporter=list --output=test-results/demo
