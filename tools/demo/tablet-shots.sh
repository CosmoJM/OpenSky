#!/usr/bin/env bash
# Screenshots of OpenSky in Docker on an iPad, sideways and upright (tools/demo/tablet-shots.js).
# Run tools/demo/screenshots.js first (node tools/harness.js tools/demo/screenshots.js): it writes the made-up family.
set -uo pipefail
cd "$(dirname "$0")/../.."
read -r -a D <<< "${DOCKER_CMD:-docker}"
PW_VERSION=$(node -e 'console.log(require("./tools/node_modules/playwright-core/package.json").version)')
PW_NAME="opensky-pw-demo-$$"; PW_PORT=3559
trap '"${D[@]}" rm -f "$PW_NAME" >/dev/null 2>&1' EXIT
"${D[@]}" run -d --name "$PW_NAME" --network host --ipc host --init "mcr.microsoft.com/playwright:v$PW_VERSION-noble" \
  /bin/sh -c "cd /tmp && npx -y playwright@$PW_VERSION run-server --port $PW_PORT --host 127.0.0.1" >/dev/null
for i in $(seq 1 60); do curl -s -o /dev/null "http://127.0.0.1:$PW_PORT/" && break; sleep 2; done
PW_SERVER="ws://127.0.0.1:$PW_PORT/" node tools/demo/tablet-shots.js
