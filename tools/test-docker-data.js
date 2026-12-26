// Unit test for where Docker keeps things (no Docker needed): backups (places, a Pi's backup restored with its time
// zone), photos (/config/photos, a Pi's "~/Pictures", a folder mounted on /photos), each screen's own settings, and
// restart. Run: node tools/test-docker-data.js
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");

let pass = 0, fail = 0;
const ok = (k, v, info) => { v ? pass++ : fail++; console.log(`${v ? "PASS" : "FAIL"}  ${k}${!v && info !== undefined ? "  — " + JSON.stringify(info) : ""}`); };

const T = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-docker-data-"));
const DATA = path.join(T, "config"), BACKUPS = path.join(T, "backups"), PHOTOS = path.join(T, "photos");
fs.mkdirSync(DATA); fs.mkdirSync(BACKUPS); fs.mkdirSync(PHOTOS);
Object.assign(process.env, {
  OPENSKY_RUNTIME: "docker", OPENSKY_DRY_RUN: "1",
  OPENSKY_SETTINGS: path.join(DATA, "opensky.json"), OPENSKY_SECRETS: path.join(DATA, "secrets.json"),
  OPENSKY_LOCAL_CALENDAR: path.join(DATA, "local-calendar.json"), OPENSKY_LOCAL_LISTS: path.join(DATA, "lists.json"),
  OPENSKY_BACKUPS_DIR: BACKUPS, OPENSKY_PHOTOS_DIR: PHOTOS
});
delete process.env.OPENSKY_SCREENS;
const lib = (f) => require(path.join(__dirname, "..", "lib", f));
const backup = lib("backup.js");
const photos = lib("photos.js");
const screens = lib("screen-settings.js");
const runtime = lib("runtime.js");

/* ---------- backups ---------- */
const places = backup.destinations();
ok("1 Docker backup places: the folder on /backups first, then the settings folder (with a warning)",
  places.length === 2 && places[0].path === BACKUPS && /\/backups/.test(places[0].label) && places[1].path === DATA && /not safe/.test(places[1].label), places);
fs.writeFileSync(path.join(DATA, "screens.json"), JSON.stringify({ abcdefghijklmnop: { name: "Kitchen", brightness: 40 } }));
const made = backup.make(false);
ok("2 a backup includes each screen's own settings and the clock's time zone", made.data.screens && made.data.screens.abcdefghijklmnop.name === "Kitchen" && typeof made.timezone === "string", Object.keys(made.data));
// a Pi's backup: no locale.timezone in its settings, the Pi's clock zone beside them
const piBackup = { opensky: "backup", version: 1, created: "2026-12-01T10:00:00Z", timezone: "America/Chicago",
  settings: { family: { name: "The Pi Family" }, locale: { locale: "en-US" }, pages: ["home"] }, data: { lists: { lists: { Groceries: [] } }, device: { brightness: 80 } } };
backup.restore(piBackup);
const restored = JSON.parse(fs.readFileSync(path.join(DATA, "opensky.json"), "utf8"));
ok("3 a Pi's backup restored in Docker keeps the Pi's time zone with the settings (Docker's clock follows them)", restored.locale.timezone === "America/Chicago" && restored.family.name === "The Pi Family", restored.locale);
backup.restore({ ...piBackup, timezone: "UTC", settings: { ...piBackup.settings, locale: { timezone: "Europe/Paris" } } });
ok("4 … but never over a time zone the settings already have, and never 'UTC'", JSON.parse(fs.readFileSync(path.join(DATA, "opensky.json"), "utf8")).locale.timezone === "Europe/Paris");
backup.restore({ ...piBackup, timezone: "../../etc/passwd" });
ok("5 … and only a real zone name", JSON.parse(fs.readFileSync(path.join(DATA, "opensky.json"), "utf8")).locale.timezone === undefined);
const st = backup.run({ destination: BACKUPS, time: "03:00", keep: 3, includeSecrets: false });
ok("6 a backup now, to the mounted folder", st.ok && st.file.startsWith(path.join(BACKUPS, "OpenSky-backups")), st);

/* ---------- photos ---------- */
ok("7 photos default to the settings folder's photos/ (phone uploads are kept with the settings)", photos.folderOf({}) === path.join(DATA, "photos"));
ok("8 a Pi's '~/Pictures' means that folder too; '~' is the settings folder", photos.folderOf({ folder: "~/Pictures" }) === path.join(DATA, "photos") && photos.folderOf({ folder: "~/Family" }) === path.join(DATA, "Family"));
fs.mkdirSync(path.join(DATA, "photos"), { recursive: true });
fs.copyFileSync(path.join(__dirname, "..", "docker", "gate-ui", "icon-192.png"), path.join(PHOTOS, "from-the-nas.png"));
(async () => {
const got = await photos.createPhotoSource({ provider: "folder" }, () => null).next().catch((e) => ({ error: e.message }));
ok("9 a folder mounted on /photos is shown too (like a Pi's USB stick)", !!(got && got.photos && got.photos.length), got);

/* ---------- each screen's own settings ---------- */
const store = screens.create(path.join(DATA, "screens2.json"));
const a = store.get("screenAAAAAAAAAAAA");
ok("10 a new screen starts from the defaults", a.brightness === 100 && a.eveningDim.enabled === false && a.volume === 70);
store.put("screenAAAAAAAAAAAA", { ...a, brightness: 35, name: "Hall" });
const again = screens.create(path.join(DATA, "screens2.json"));
ok("11 a screen's settings are kept on the server (a new start reads them back)", again.get("screenAAAAAAAAAAAA").brightness === 35 && again.get("screenAAAAAAAAAAAA").name === "Hall" && again.get("screenBBBBBBBBBBBB").brightness === 100);
const raw = JSON.parse(fs.readFileSync(path.join(DATA, "screens2.json"), "utf8"));
raw.screenCCCCCCCCCCCC = { name: "Old tablet", seen: "2025-01-01T00:00:00Z" };
fs.writeFileSync(path.join(DATA, "screens2.json"), JSON.stringify(raw));
const third = screens.create(path.join(DATA, "screens2.json"));
third.seen("screenAAAAAAAAAAAA");
ok("12 a screen not seen for 180 days is forgotten", !third.list().some((x) => x.id === "screenCCCCCCCCCCCC") && third.list().some((x) => x.name === "Hall"));

/* ---------- restart ---------- */
ok("13 Docker can always restart (the supervisor), and a test run never exits", runtime.DOCKER && runtime.canRestart() && runtime.restart(() => {}).ok === true);

fs.rmSync(T, { recursive: true, force: true });
console.log(`SUMMARY pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);
})();
