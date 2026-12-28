#!/usr/bin/env bash
# OpenSky in Docker — the layout sweep (tools/docker/layout.js): every page on 21 tablet and computer sizes, both ways
# round, the dark look and German, and phone setup on phones. Real browsers from Playwright's image.
#   bash tools/docker/layout.sh                     # build opensky:test, then sweep
#   OPENSKY_IMAGE=opensky:dev bash tools/docker/layout.sh
#   LAYOUT_ONLY=ipad bash tools/docker/layout.sh    # only the screens whose name matches
set -uo pipefail
cd "$(dirname "$0")/../.."
read -r -a D <<< "${DOCKER_CMD:-docker}"
export OPENSKY_OUT="${OPENSKY_OUT:-$PWD/tools/out/docker-layout}"
mkdir -p "$OPENSKY_OUT"
IMAGE="${OPENSKY_IMAGE:-opensky:test}"
if [ -z "${OPENSKY_IMAGE:-}" ] && [ -z "${OPENSKY_SKIP_BUILD:-}" ]; then "${D[@]}" build -q --build-arg OPENSKY_VERSION=3.0.0-test -t "$IMAGE" . >/dev/null || { echo "FAIL  the image builds"; echo "SUMMARY pass=0 fail=1"; exit 1; }; fi
PW_VERSION=$(node -e 'console.log(require("./tools/node_modules/playwright-core/package.json").version)')
PW_NAME="opensky-pw-layout-$$"; PW_PORT="${OPENSKY_PW_PORT:-3558}"
trap '"${D[@]}" rm -f "$PW_NAME" >/dev/null 2>&1' EXIT
"${D[@]}" run -d --name "$PW_NAME" --network host --ipc host --init "mcr.microsoft.com/playwright:v$PW_VERSION-noble" \
  /bin/sh -c "cd /tmp && npx -y playwright@$PW_VERSION run-server --port $PW_PORT --host 127.0.0.1" >/dev/null
for i in $(seq 1 60); do curl -s -o /dev/null "http://127.0.0.1:$PW_PORT/" && break; sleep 2; done
OPENSKY_IMAGE="$IMAGE" PW_SERVER="ws://127.0.0.1:$PW_PORT/" timeout 3000 node tools/docker/layout.js | tee "$OPENSKY_OUT/layout.log" | grep -E "^(PASS|FAIL|SUMMARY|findings)"
exit "${PIPESTATUS[0]}"
