#!/bin/sh
# The container's first step: run OpenSky as the user who owns the settings folder, then hand over to the supervisor.
#
# Started as root (the default): PUID / PGID (default 1000 / 1000, the first user on most Linux computers and NAS
# boxes) choose that user, and files in /config that belong to someone else are handed to them — the same convention
# as most home-server images. Started as a user already (compose `user:` or `docker run --user`): used as it is.
set -eu
DATA="${OPENSKY_DATA:-/config}"
SUPERVISOR=/opt/opensky/docker/supervisor.js

say() { echo "[OpenSky] $*"; }

if [ "$(id -u)" = 0 ]; then
  PUID="${PUID:-1000}"; PGID="${PGID:-1000}"
  case "$PUID$PGID" in *[!0-9]*) say "PUID and PGID must be numbers (got PUID=$PUID PGID=$PGID)"; exit 1;; esac
  mkdir -p "$DATA"
  if [ "$PUID" != 0 ]; then
    # only what isn't theirs yet (a fresh volume, files copied in as root); quick when nothing needs changing
    find "$DATA" \( ! -user "$PUID" -o ! -group "$PGID" \) -exec chown -h "$PUID:$PGID" {} + 2>/dev/null || \
      say "Couldn't give $DATA to user $PUID — if OpenSky can't save, run: sudo chown -R $PUID:$PGID <your settings folder>"
    if [ -d /backups ] && ! setpriv --reuid "$PUID" --regid "$PGID" --clear-groups test -w /backups; then
      say "The backups folder (/backups) isn't writable by user $PUID:$PGID — backups there will fail until it is."
    fi
  fi
  export HOME=/tmp
  exec setpriv --reuid "$PUID" --regid "$PGID" --clear-groups node "$SUPERVISOR"
fi

if [ ! -w "$DATA" ]; then
  say "This container runs as user $(id -u), who can't write to $DATA."
  say "Fix: give the settings folder to that user (sudo chown -R $(id -u):$(id -g) <your settings folder>), or remove 'user:' and use PUID/PGID."
  exit 1
fi
export HOME="${HOME:-/tmp}"
exec node "$SUPERVISOR"
