# Testing OpenSky without a screen

OpenSky is tested by launching the **real** MagicMirror/Electron app on an off-screen (headless) Wayland
compositor and driving it with Playwright. Nothing appears on a physical display, so you can test on the same Pi
that runs a family's screen.

## One-time setup (development machine = a Raspberry Pi with Raspberry Pi OS)
1. Node.js 24 (MagicMirror 2.38 needs ≥ 22.22.2): `nvm install 24` (keep your existing default if another
   MagicMirror depends on it: `nvm alias default <old version>`).
2. MagicMirror for development, separate from any real install:
   `git clone --depth 1 --branch v2.38.0 https://github.com/MagicMirrorOrg/MagicMirror.git ~/opensky-dev/MagicMirror`
   then `cd ~/opensky-dev/MagicMirror && npm run install-mm` and, if `node_modules/electron/dist` is missing,
   `node node_modules/electron/install.js`.
3. Link this repo into it: `tools/dev-setup.sh` (re-run after adding a module).
4. Test tools: `cd tools && npm install` (Playwright core only — no browsers are downloaded).

## Running tests
Everything at once: `tools/test-all.sh` (unit tests + every scenario; starts/stops the compositor itself).

One scenario at a time:
```
tools/headless.sh start                       # off-screen compositor (WAYLAND_DISPLAY=wayland-1)
node tools/harness.js tools/scenarios/smoke-timer.js
tools/headless.sh stop
```
- The app runs on port **8083** (`OPENSKY_PORT`) so it never clashes with a MagicMirror on 8080/8081.
- Settings come from `tools/fixtures/opensky.test.json` (a fictional family in Boston), never from a personal
  `config/opensky.json` — override with `OPENSKY_SETTINGS=/path/to/file.json`.
- Screenshots land in `tools/out/` (not committed).
- Scenarios export `async (page, h, app) => {}`; helpers: `h.tap(selector)`, `h.box`, `h.shot(name)`, `h.sleep`, `h.log`.

## Gotchas learned on the reference build
- Check what is really visible (computed style + `getBoundingClientRect` + `elementFromPoint`), not just classes or
  attributes. MMM-pages hides a page by fading its modules to opacity 0, not with `display: none`.
- Playwright's page screenshot renders `<webview>` content wrongly; for embedded pages use
  `grim -o HEADLESS-1 file.png` (with `WAYLAND_DISPLAY=wayland-1`) to see the true picture.
- Use `page.mouse.click` (or `h.tap`) for taps; Playwright's `page.click` actionability checks can time out on
  MagicMirror's layered regions.

## Calendar service test (Python)
`tools/test-calendar-service.py` runs the CalDAV calendar service against a throwaway **Radicale** CalDAV server.
One-time: `python3 -m venv ~/opensky-dev/venv && ~/opensky-dev/venv/bin/pip install -r services/calendar-service/requirements.txt radicale`
(`tools/test-all.sh` uses that venv, or `OPENSKY_PYTHON=/path/to/python`).

## Unit tests (no screen needed)
- `node tools/test-pickup.js` — pickup schedule engine; reproduces New Bedford's official 2026 yard-waste flyer
- `node tools/test-photos.js` — photo folder provider with the synthetic photos in `tools/fixtures/photos/`
- `node tools/test-setup.js` — the phone setup server: pairing limits (also when many guesses arrive at once), secrets
  stay write-only, damaged settings files are never overwritten
- `node tools/test-settings.js` — the Settings helper: a screen left off by a stopped run comes back on, damaged
  settings files are never overwritten

## Installer test
`install.sh` can be tried without touching the real desktop: run a copy of the repo with a throwaway `HOME` and
`--no-services`, e.g. `HOME=/path/to/scratch/home ./install.sh --yes --no-services`, then start it on the headless
compositor with `WAYLAND_DISPLAY=wayland-1 OPENSKY_PORT=8084 OPENSKY_HOME=<scratch>/home/.local/share/opensky tools/opensky run`.
The real end-to-end test is a fresh SD card.

## Docker tests
Needs Docker (not part of `tools/test-all.sh`):
```bash
tools/docker/test.sh                 # DOCKER_CMD="docker" if you're in the docker group (default: sudo -n docker)
OPENSKY_IMAGE=ghcr.io/cosmojm/opensky:3.0.0 tools/docker/test.sh    # test a published image instead of building
```
It builds the image and starts it with an empty settings folder, then checks:
- it becomes healthy, files belong to `PUID:PGID`, and nothing runs as root but tini;
- only port 8080 is published;
- the real browsers, as below;
- no secrets reach the logs;
- `docker stop` is quick and clean, and a new container keeps the data.

The browser part (`tools/docker/browsers.js`) drives Safari's engine (WebKit), Chrome and Firefox from Microsoft's
Playwright image (same version as `tools/node_modules/playwright-core`; it needs about 2.5 GB). They act as an iPad,
an upright iPad, Android and Fire tablets, two PCs and a phone, all at once:
- the welcome and signing in;
- layout per device;
- lists shared live;
- brightness per screen;
- the keyboard rules;
- phone pairing through `/setup/`;
- a PIN page unlocked on one screen only, and a site that refuses frames;
- Sleep per screen;
- every screen coming back after a restart;
- a new passcode signing the other screens out.

Screenshots go to `tools/out/docker/`.

The hard cases, after that (about 15 minutes; `OPENSKY_SKIP_BUILD=1` reuses the image `test.sh` built):
```bash
tools/docker/edge.sh
```
- `tools/docker/edge.js`, containers only, no browsers:
  - starts that can't work stop with a plain message: a PUID that isn't a number, a user who can't write the folder, a
    read-only folder;
  - odd starts that still work: a TZ that isn't a zone, a read-only container (`--read-only`);
  - files copied in as root are handed over;
  - no password, key, private link or PIN from `secrets.json` in the page, `/config/`, the scripts or the logs;
  - MagicMirror and the calendar service killed (once, and again and again: the waits grow, the gate stays);
  - six restarts at once;
  - damaged data files, and a broken or empty `opensky.json`;
  - 100 live connections: all get a change, and the answer goes to the one that asked;
  - `opensky passcode signout` closing live connections;
  - `docker restart`, a new container, `OPENSKY_PASSCODE`, and `docker stop` while it's starting.
- `tools/docker/edge-browsers.js`, real browsers:
  - every page visited, with every answer and live message checked for those secrets;
  - HTML in list items, event titles, places and notes stays text (nothing runs);
  - a 307-item list, and a 1,200-letter word;
  - the Wi-Fi dropping and coming back (the screen reloads, fresh);
  - the server stopped and started;
  - a browser that refuses cookies is told why;
  - two tabs, and a phone;
  - three restarts in a row with a screen open (no reload loop);
  - a tablet set to another time zone (Settings says so).

The layout sweep (about 35 minutes on a Pi; `OPENSKY_SKIP_BUILD=1` or `OPENSKY_IMAGE=…` reuses an image,
`LAYOUT_ONLY=ipad` sweeps only matching screens):
```bash
tools/docker/layout.sh
```
`tools/docker/layout.js` gives a made-up family a full week: five people, long event and dish names, three long lists,
chores, meals and places to eat. Then, in Safari's and Chrome's engines:
- every page and popup (Home, the month, the agenda, Add Event, Lists, Chores and Chores → Edit, Meals, Food, Word Game,
  Timer, Settings, phone setup's card) on 21 screens: iPads (mini, 9th, 10th, Pro 13"), Fire 7 / HD 8 / HD 10, an
  Android tablet, each both ways round, and laptops and PCs from 1280×720 to 2560×1440;
- on each: nothing sideways or off the screen, no text cut off without "…", no word broken in the middle, nothing on
  top of anything else, no page errors;
- a tablet turned round and back without a reload;
- the dark look in German (the longest words);
- phone setup on four phones (iPhone SE to Pro Max, a Pixel): nothing wider than the phone, no field that makes iOS
  zoom in.

Buttons under 36 px and text under 11 px are listed in `tools/out/docker-layout/findings.json` for a look (not failures:
a 7" tablet is small). Screenshots of every state are in `tools/out/docker-layout/shots/`.

Screenshots go to `tools/out/docker-edge/`. `tools/test-docker-gate.js` also feeds the gate hostile requests:
- a flood of guesses (other screens are still answered at once);
- huge or broken bodies;
- tampered cookies;
- `next=` tricks and path tricks;
- HTML in the family name;
- five welcomes sent at the same moment;
- live connections ended by a sign-out.

`tools/test-docker-gate.js` and `tools/test-docker-data.js` need no Docker
and run in `test-all.sh`. GitHub Actions (`.github/workflows/docker.yml`) runs all of this before publishing an image.

## Coverage notes
Every provider has a unit test against a fake server and an on-screen scenario (`tools/scenarios/`) that patches a copy
of the settings (`patchSettings` / `patchSecrets` / `env` in the scenario). Known gap: **CalDAV on the screen** —
the calendar service is tested against Radicale (`test-calendar-service.py`) and its wiring by `test-config.js`, but
no scenario runs the service and the screen together yet.
