# OpenSky in a container: MagicMirror runs as a web server, and tablets, phones and PCs open the screen in a browser.
# Guide: docs/docker.md   (the Raspberry Pi install is install.sh — a different installer, the same OpenSky)
#
#   docker compose up -d          then open http://<this computer>:8080 on each screen
#
# Build stage: everything that needs git, compilers or the network. Final stage: only what runs.

ARG NODE_IMAGE=node:24-trixie-slim

FROM ${NODE_IMAGE} AS build
ARG MM_VERSION=v2.38.0
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates python3 python3-venv \
 && rm -rf /var/lib/apt/lists/*

# MagicMirror: the same pinned release as install.sh, without Electron (no screen in here)
RUN git -c advice.detachedHead=false clone -q --depth 1 --branch "$MM_VERSION" \
      https://github.com/MagicMirrorOrg/MagicMirror /opt/MagicMirror \
 && cd /opt/MagicMirror \
 && npm install --no-audit --no-fund --no-update-notifier --omit=dev --omit=optional >/tmp/mm.log 2>&1 \
    || (cat /tmp/mm.log; exit 1)

# The calendar service (CalDAV) in its own Python environment
COPY services/calendar-service/requirements.txt /tmp/requirements.txt
RUN python3 -m venv /opt/venv \
 && /opt/venv/bin/pip install -q --no-cache-dir --disable-pip-version-check -r /tmp/requirements.txt \
 && /opt/venv/bin/pip uninstall -q -y pip

# OpenSky, wired into MagicMirror the same way as on a Pi (community modules pinned + OpenSky's patches)
COPY . /opt/opensky
RUN /opt/opensky/tools/link-mm.sh /opt/MagicMirror \
 # MagicMirror rewrites these two small files at every start: make them now and let any user rewrite them
 && printf 'globalThis.config = { basePath: "/"};' > /opt/MagicMirror/config/basepath.js \
 && touch /opt/MagicMirror/js/positions.js \
 && chmod 0666 /opt/MagicMirror/config/basepath.js /opt/MagicMirror/js/positions.js \
 # git history and test tools aren't needed to run
 && rm -rf /opt/MagicMirror/.git /opt/MagicMirror/modules/*/.git /opt/opensky/tools/node_modules /opt/opensky/tools/out


FROM ${NODE_IMAGE}
ARG OPENSKY_VERSION=dev
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 tini tzdata ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 # npm and corepack only build things; nothing here needs them
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack

COPY --from=build /opt /opt
# `docker exec -it opensky opensky …` (check, restart, backup, passcode)
RUN ln -s /opt/opensky/docker/opensky /usr/local/bin/opensky

# Settings and data live in /config (the same files as config/ on a Pi); backups can go to a folder mounted on /backups
ENV OPENSKY_RUNTIME=docker \
    OPENSKY_VERSION=${OPENSKY_VERSION} \
    OPENSKY_DATA=/config \
    OPENSKY_MM=/opt/MagicMirror \
    NODE_ENV=production
VOLUME /config
EXPOSE 8080

LABEL org.opencontainers.image.title="OpenSky" \
      org.opencontainers.image.description="A family wall calendar and home dashboard for tablets and PCs" \
      org.opencontainers.image.source="https://github.com/CosmoJM/OpenSky" \
      org.opencontainers.image.documentation="https://cosmojm.github.io/OpenSky/docker.html" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="${OPENSKY_VERSION}"

WORKDIR /opt/MagicMirror
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD ["node", "/opt/opensky/docker/healthcheck.js"]
STOPSIGNAL SIGTERM
ENTRYPOINT ["/usr/bin/tini", "--", "/opt/opensky/docker/entrypoint.sh"]
