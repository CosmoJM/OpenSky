/* OpenSky secrets reader (server side only).
 * Keys, tokens, passwords and PINs live in config/secrets.json — never in config.js, which MagicMirror serves to every
 * device on the network. Node helpers call `secret("weather.openweathermap.apiKey")`.
 * The file is re-read when it changes, so editing it doesn't need a restart.
 */
const fs = require("fs");
const path = require("path");

// MagicMirror sets global.root_path (its own folder); it also runs with that folder as the working directory
const MM_ROOT = global.root_path || process.cwd();
const FILE = process.env.OPENSKY_SECRETS || path.join(MM_ROOT, "config", "secrets.json");
let cache = null, stamp = "", settled = false;
const SETTLE_MS = 100;   // file times are coarse: two saves within a few ms can carry the same one

function load() {
  try {
    const st = fs.statSync(FILE);
    const now = `${st.mtimeMs}-${st.ctimeMs}-${st.size}-${st.ino}`;
    // read again when it changed, or when the last read came so soon after a save that another could have followed unseen
    if (now !== stamp || !settled) {
      settled = Date.now() - st.mtimeMs > SETTLE_MS;
      cache = JSON.parse(fs.readFileSync(FILE, "utf8"));
      stamp = now;
    }
  } catch (e) {
    if (e.code !== "ENOENT") console.error(`[OpenSky] can't read secrets.json: ${e.message}`);
    cache = {}; stamp = "";
  }
  return cache;
}

/** Value at a dotted path, or `fallback` when missing/empty. */
function secret(dotted, fallback = null) {
  let v = load();
  for (const k of dotted.split(".")) { if (v == null || typeof v !== "object") return fallback; v = v[k]; }
  return v === undefined || v === null || v === "" ? fallback : v;
}

module.exports = { secret, FILE };
