/* What the server itself was configured with (config/config.js, built from opensky.json) — never what a browser says.
 *
 * Modules start by sending their settings to their node helper (MagicMirror's usual way). On a Pi the only browser is
 * the Pi's own screen, so that was fine. In Docker any tablet is a browser, and a browser can send anything: a photo
 * server of its own choosing (the server would send it the Immich key), a calendar link, a folder, a local port. So
 * every node helper takes its settings from here, and a browser's message only says "start".
 *
 *   moduleConfig("MMM-OpenSky-Home")                    → that module's config ({} when it isn't on any page)
 *   moduleConfig("MMM-OpenSky-Embed", (c) => c.key === k) → the one whose config matches
 *
 * config.js is read again at most every few seconds (settings saved from Settings or the phone are picked up).
 */
"use strict";
const path = require("path");

let cache = null, at = 0;
const TTL_MS = 5000;

function configFile() {
  const root = global.root_path || path.join(__dirname, "..", "..");
  return path.resolve(root, global.configuration_file || process.env.MM_CONFIG_FILE || path.join("config", "config.js"));
}

function load() {
  const file = configFile();
  try {
    delete require.cache[require.resolve(file)];
    const c = require(file);
    cache = c && typeof c === "object" ? c : { modules: [] };
  } catch (e) {
    if (e && e.code === "MODULE_NOT_FOUND" && !cache) { cache = { modules: [] }; at = Date.now(); return cache; }   // (unit tests: no MagicMirror)
    console.error(`[OpenSky] couldn't read the server's settings (${e.message})`);
    if (!cache) cache = { modules: [] };
  }
  at = Date.now();
  return cache;
}

function moduleConfig(name, match) {
  const c = cache && Date.now() - at < TTL_MS ? cache : load();
  const m = (Array.isArray(c.modules) ? c.modules : []).find((x) => x && x.module === name && (!match || match((x && x.config) || {})));
  return (m && m.config) || {};
}

// for tests: forget what was read
function reset() { cache = null; at = 0; }

module.exports = { moduleConfig, reset };
