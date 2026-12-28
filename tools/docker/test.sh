#!/bin/bash
# OpenSky's Docker tests, on a computer with Docker (not part of tools/test-all.sh, which needs no Docker):
#   1. the image builds (or OPENSKY_IMAGE names one to test, e.g. ghcr.io/cosmojm/opensky:3.0.0)
#   2. a fresh container starts with an empty settings folder: healthy, the right user owns the files, nothing secret in the logs
#   3. real browsers (tools/docker/browsers.js) — Safari's engine, Chrome, Firefox — use it as tablets, PCs and a phone
#   4. `docker stop` is quick and clean; a new container on the same folder keeps everything
# Usage: tools/docker/test.sh            (DOCKER_CMD="docker" if you're in the docker group; default "sudo -n docker")
set -uo pipefail
cd "$(dirname "$0")/../.." || exit 1
D=(${DOCKER_CMD:-sudo -n docker})
IMAGE="${OPENSKY_IMAGE:-opensky:test}"
NAME="opensky-test-$$"
PW_NAME="opensky-pw-$$"
PW_VERSION=$(node -e 'console.log(require("./tools/node_modules/playwright-core/package.json").version)')
PORT="${OPENSKY_TEST_PORT:-18181}"
PW_PORT="${OPENSKY_PW_PORT:-3555}"
# the address a tablet would type: this computer's LAN address (phone setup needs a real one, not localhost)
IP="${OPENSKY_TEST_IP:-$(hostname -I 2>/dev/null | awk '{print $1}')}"
DATA=$(mktemp -d /tmp/opensky-docker-test.XXXXXX)
OUT="tools/out/docker"
mkdir -p "$OUT"; rm -f "$OUT"/*.png
pass=0; fail=0
ok() { if [ "$2" = 0 ]; then pass=$((pass+1)); echo "PASS  $1"; else fail=$((fail+1)); echo "FAIL  $1${3:+  — $3}"; fi; }
cleanup() { "${D[@]}" rm -f "$NAME" "$PW_NAME" >/dev/null 2>&1; rm -rf "$DATA" 2>/dev/null; }
trap cleanup EXIT

if [ -z "${OPENSKY_IMAGE:-}" ]; then
  echo "building $IMAGE…"
  "${D[@]}" build -q --build-arg OPENSKY_VERSION=3.0.0-test -t "$IMAGE" . >/dev/null || { echo "FAIL  the image builds"; echo "SUMMARY pass=0 fail=1"; exit 1; }
fi
ok "the image builds (or was given)" 0
size=$("${D[@]}" image inspect -f '{{.Size}}' "$IMAGE"); echo "      image size: $((size / 1048576)) MB"

# a fresh folder owned by this user, as a family would have it
uid=$(id -u); gid=$(id -g)
"${D[@]}" run -d --name "$NAME" -p "$PORT:8080" -v "$DATA:/config" -e PUID="$uid" -e PGID="$gid" "$IMAGE" >/dev/null
ok "the container starts" $?
health=""
for i in $(seq 1 40); do health=$("${D[@]}" inspect -f '{{.State.Health.Status}}' "$NAME" 2>/dev/null); [ "$health" = healthy ] && break; sleep 3; done
ok "Docker reports it healthy (within 2 minutes)" $([ "$health" = healthy ]; echo $?) "$health"
owner=$(stat -c '%u:%g' "$DATA/secrets.json" 2>/dev/null); perm=$(stat -c '%a' "$DATA/secrets.json" 2>/dev/null)
ok "secrets.json is made, owned by PUID:PGID, private (600)" $([ "$owner" = "$uid:$gid" ] && [ "$perm" = 600 ]; echo $?) "$owner $perm"
procs=$("${D[@]}" top "$NAME" -eo uid,comm 2>/dev/null | awk 'NR>1 && $1==0 && $2!="tini"')
ok "nothing runs as root but tini" $([ -z "$procs" ]; echo $?) "$procs"
code=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/config")
ok "MagicMirror's settings aren't open to the network before the welcome (401)" $([ "$code" = 401 ]; echo $?) "$code"
ports=$("${D[@]}" port "$NAME" | awk '{print $1}' | sort -u | tr '\n' ' ')
inner=$("${D[@]}" exec "$NAME" node -e 'const s=require("fs").readFileSync("/proc/net/tcp","utf8").split("\n").slice(1).map(l=>l.trim().split(/\s+/)).filter(x=>x[3]==="0A").map(x=>x[1]); console.log(s.filter(a=>!a.startsWith("0100007F")).map(a=>parseInt(a.split(":")[1],16)).join(" "))')
ok "only the gate (8080) is published and listens beyond the container; MagicMirror and the calendar service only inside" $([ "$ports" = "8080/tcp " ] && [ "$inner" = 8080 ]; echo $?) "published: $ports listening: $inner"

# a plain page that may be shown in a frame (a "family website" for the web-page checks)
WEBDIR=$(mktemp -d); WEB_PORT=$((PORT + 1))
printf '<!doctype html><title>Family site</title><body><h1>Family site works</h1></body>' > "$WEBDIR/family.html"
python3 -m http.server "$WEB_PORT" --bind "$IP" --directory "$WEBDIR" >/dev/null 2>&1 & WEB_PID=$!
trap 'cleanup; kill $WEB_PID 2>/dev/null; rm -rf "$WEBDIR"' EXIT

# real browsers: the Playwright image (same version as tools/node_modules) runs them; the test drives them from here
"${D[@]}" run -d --name "$PW_NAME" --network host --ipc host --init "mcr.microsoft.com/playwright:v$PW_VERSION-noble" \
  /bin/sh -c "cd /tmp && npx -y playwright@$PW_VERSION run-server --port $PW_PORT --host 127.0.0.1" >/dev/null
for i in $(seq 1 60); do curl -s -o /dev/null "http://127.0.0.1:$PW_PORT/" && break; sleep 2; done
OPENSKY_URL="http://$IP:$PORT" OPENSKY_CONTAINER="$NAME" OPENSKY_DATA_DIR="$DATA" OPENSKY_WEB_URL="http://$IP:$WEB_PORT" PW_SERVER="ws://127.0.0.1:$PW_PORT/" OPENSKY_OUT="$OUT" DOCKER_CMD="${D[*]}" \
  timeout 900 node tools/docker/browsers.js | tee "$OUT/browsers.log" | grep -E "^(PASS|FAIL)" | sed 's/^/  /'
b=$(grep -E "^SUMMARY" "$OUT/browsers.log" | tail -1)
bf=$(sed -E 's/.*fail=([0-9]+).*/\1/' <<<"$b"); bp=$(sed -E 's/.*pass=([0-9]+).*/\1/' <<<"$b")
pass=$((pass + ${bp:-0})); fail=$((fail + ${bf:-1}))
[ -z "$b" ] && { echo "FAIL  the browser test didn't finish"; tail -20 "$OUT/browsers.log"; }

# nothing private in the logs (the passcodes the browser test used, the cookie secret)
logs=$("${D[@]}" logs "$NAME" 2>&1)
secret=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["secret"])' "$DATA/access.json" 2>/dev/null)
leak=0; for s in "fig-tree 7" "maple 42" "$secret"; do [ -n "$s" ] && grep -qF -- "$s" <<<"$logs" && leak=1; done
ok "no passcode or secret in the logs" $leak
ok "no crash or restart loop in the logs" $(grep -qE "stopped \((SIG|exit [1-9])" <<<"$logs" && echo 1 || echo 0) "$(grep -E "stopped \(" <<<"$logs" | head -3)"

# a clean, quick stop; a new container on the same folder keeps everything
t0=$(date +%s); "${D[@]}" stop "$NAME" >/dev/null; t1=$(date +%s)
ok "docker stop is quick (under 10 s)" $([ $((t1 - t0)) -lt 10 ]; echo $?) "$((t1 - t0)) s"
ec=$("${D[@]}" inspect -f '{{.State.ExitCode}}' "$NAME")
ok "… and clean (exit 0, not killed)" $([ "$ec" = 0 ]; echo $?) "exit $ec"
"${D[@]}" rm "$NAME" >/dev/null
"${D[@]}" run -d --name "$NAME" -p "$PORT:8080" -v "$DATA:/config" -e PUID="$uid" -e PGID="$gid" "$IMAGE" >/dev/null
for i in $(seq 1 40); do [ "$("${D[@]}" inspect -f '{{.State.Health.Status}}' "$NAME" 2>/dev/null)" = healthy ] && break; sleep 3; done
code=$(curl -s -o /dev/null -w '%{http_code}' -H 'Accept: text/html' "http://127.0.0.1:$PORT/")
loc=$(curl -s -o /dev/null -w '%{redirect_url}' -H 'Accept: text/html' "http://127.0.0.1:$PORT/")
fam=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["family"]["name"])' "$DATA/opensky.json" 2>/dev/null)
ok "a new container on the same folder: settings kept, asks for the passcode (not the welcome)" $([ "$code" = 303 ] && [[ "$loc" == */opensky-gate/login* ]] && [ "$fam" = "The Testers" ]; echo $?) "$code $loc $fam"

echo "screenshots: $OUT"
echo "SUMMARY pass=$pass fail=$fail"
[ "$fail" = 0 ]
