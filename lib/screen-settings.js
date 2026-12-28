/* Each screen's own settings (Docker): brightness, evening dim, sleep schedule, the chime's volume, and its name.
 *
 * On a Pi there's one screen and these live in device.json (MMM-OpenSky-Settings). In Docker every tablet and PC is a
 * screen of its own: a kitchen tablet dims at 8 pm while the office PC doesn't. They're kept on the server, in
 * <data>/screens.json, by the screen id the gate gives each browser (lib/access.js) — so they're in the backups and
 * survive a browser that clears its storage, and a screen's name can be used to tell screens apart.
 *
 *   { "<screen id>": { name, brightness, eveningDim: {enabled, from, level}, sleep: {enabled, off, on}, volume, seen } }
 * Screens not seen for 180 days are forgotten.
 */
"use strict";
const fs = require("fs");
const path = require("path");

const DEFAULTS = {
  brightness: 100,
  eveningDim: { enabled: false, from: "19:00", level: 50 },
  sleep: { enabled: false, off: "22:00", on: "06:30" },
  volume: 70
};
const FORGET_DAYS = 180;
const clone = (o) => JSON.parse(JSON.stringify(o));

function create(file) {
  let all = {};
  try { all = JSON.parse(fs.readFileSync(file, "utf8")) || {}; } catch (e) { all = {}; }
  let saveTimer = null;

  function save(now) {
    clearTimeout(saveTimer);
    const write = () => {
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(`${file}.tmp`, JSON.stringify(all, null, 1));
        fs.renameSync(`${file}.tmp`, file);
      } catch (e) { console.error(`[OpenSky] can't save screen settings: ${e.message}`); }
    };
    if (now) write(); else saveTimer = setTimeout(write, 2000);   // ("seen" changes often: written a moment later)
  }

  function get(id) {
    const s = all[id] || {};
    return {
      ...clone(DEFAULTS), ...s,
      eveningDim: { ...DEFAULTS.eveningDim, ...(s.eveningDim || {}) },
      sleep: { ...DEFAULTS.sleep, ...(s.sleep || {}) }
    };
  }

  function put(id, settings) {
    const { name, brightness, eveningDim, sleep, volume } = settings;
    all[id] = { ...(all[id] || {}), name: name || "", brightness, eveningDim, sleep, volume, seen: new Date().toISOString() };
    save(true);
  }

  function seen(id) {
    const now = Date.now();
    all[id] = { ...(all[id] || {}), seen: new Date(now).toISOString() };
    for (const [k, v] of Object.entries(all)) {
      if (v && v.seen && now - Date.parse(v.seen) > FORGET_DAYS * 86400e3) delete all[k];
    }
    save(false);
  }

  /* Every screen OpenSky knows (for naming and for Home Assistant), newest first. */
  function list() {
    return Object.entries(all).map(([id, v]) => ({ id, name: (v && v.name) || "", seen: (v && v.seen) || null }))
      .sort((a, b) => String(b.seen).localeCompare(String(a.seen)));
  }

  return { get, put, seen, list, DEFAULTS };
}

module.exports = { create, DEFAULTS };
