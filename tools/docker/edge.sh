#!/bin/bash
# OpenSky's Docker hard-case tests (after tools/docker/test.sh): bad starts, damaged files, crashes, restart storms,
# a hundred live connections, secrets that must never reach a screen (tools/docker/edge.js), then the same through
# real browsers: the Wi-Fi dropping, the server gone, cookies refused, HTML in list items and events, huge lists
# (tools/docker/edge-browsers.js). Takes about 15 minutes.
# Usage: tools/docker/edge.sh          (OPENSKY_IMAGE=… to test a given image; DOCKER_CMD="docker" if in the docker group)
set -uo pipefail
cd "$(dirname "$0")/../.." || exit 1
D=(${DOCKER_CMD:-sudo -n docker})
export OPENSKY_IMAGE="${OPENSKY_IMAGE:-opensky:test}"
export DOCKER_CMD="${D[*]}"
PW_VERSION=$(node -e 'console.log(require("./tools/node_modules/playwright-core/package.json").version)')
PW_NAME="opensky-pw-edge-$$"
PW_PORT="${OPENSKY_PW_PORT:-3556}"
export OPENSKY_TEST_IP="${OPENSKY_TEST_IP:-$(hostname -I 2>/dev/null | awk '{print $1}')}"
export OPENSKY_OUT="tools/out/docker-edge"
mkdir -p "$OPENSKY_OUT"; rm -f "$OPENSKY_OUT"/*.png
trap '"${D[@]}" rm -f "$PW_NAME" >/dev/null 2>&1' EXIT

if [ "$OPENSKY_IMAGE" = opensky:test ] && [ -z "${OPENSKY_SKIP_BUILD:-}" ]; then
  echo "building $OPENSKY_IMAGE…"
  "${D[@]}" build -q --build-arg OPENSKY_VERSION=3.0.0-test -t "$OPENSKY_IMAGE" . >/dev/null || { echo "FAIL  the image builds"; echo "SUMMARY pass=0 fail=1"; exit 1; }
fi

timeout 1800 node tools/docker/edge.js | tee "$OPENSKY_OUT/edge.log" | grep -E "^(PASS|FAIL|INFO)"
"${D[@]}" run -d --name "$PW_NAME" --network host --ipc host --init "mcr.microsoft.com/playwright:v$PW_VERSION-noble" \
  /bin/sh -c "cd /tmp && npx -y playwright@$PW_VERSION run-server --port $PW_PORT --host 127.0.0.1" >/dev/null
for i in $(seq 1 60); do curl -s -o /dev/null "http://127.0.0.1:$PW_PORT/" && break; sleep 2; done
PW_SERVER="ws://127.0.0.1:$PW_PORT/" timeout 1500 node tools/docker/edge-browsers.js | tee "$OPENSKY_OUT/edge-browsers.log" | grep -E "^(PASS|FAIL|INFO)"

pass=0; fail=0
for f in edge edge-browsers; do
  s=$(grep -E "^SUMMARY" "$OPENSKY_OUT/$f.log" | tail -1)
  [ -z "$s" ] && { echo "FAIL  $f.js didn't finish"; tail -15 "$OPENSKY_OUT/$f.log"; fail=$((fail+1)); continue; }
  pass=$((pass + $(sed -E 's/.*pass=([0-9]+).*/\1/' <<<"$s"))); fail=$((fail + $(sed -E 's/.*fail=([0-9]+).*/\1/' <<<"$s")))
done
echo "screenshots: $OPENSKY_OUT"
echo "SUMMARY pass=$pass fail=$fail"
[ "$fail" = 0 ]
