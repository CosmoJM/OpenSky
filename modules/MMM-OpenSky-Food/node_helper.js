/* MMM-OpenSky-Food — node helper: places to eat (lib/food.js), cached on the Pi; the Google key stays here.
 *   OS_FD_INIT {provider, lat, lon, radiusKm} → OS_FD_PLACES {places, fetchedAt, provider, radiusKm, error, errorCode, retryAt, family}
 *     (errorCode: busy · offline · setup · other — lib/food.js; busy / offline are tried again by themselves after
 *      2, 5, 15, 30, then every 60 minutes: retryAt)
 *   OS_FD_REFRESH → the same, fetched now
 *   OS_FD_FAV {id, on} · OS_FD_CHOSE {id, day} · OS_FD_UNCHOSE {id, day} · OS_FD_NOTE {id, text} → OS_FD_FAMILY {family}
 * Checks once a day whether the list is due for its monthly refresh.
 */
const NodeHelper = require("node_helper");
const path = require("path");
const food = require(path.join(global.root_path, "modules", "opensky-lib", "food.js"));
const { secret } = require(path.join(global.root_path, "modules", "opensky-lib", "secrets.js"));
const { withScreens } = require(path.join(global.root_path, "modules", "opensky-lib", "screens.js"));
const { moduleConfig } = require(path.join(global.root_path, "modules", "opensky-lib", "served-config.js"));

module.exports = NodeHelper.create(withScreens({
  start() { this.opts = null; this.loading = false; this.retries = 0; this.retryTimer = null; },

  RETRY_MIN: [2, 5, 15, 30, 60],
  /** busy / offline → try again later by itself (a setup problem waits for the phone setup, which restarts the screen) */
  retryLater(code) {
    clearTimeout(this.retryTimer); this.retryTimer = null;
    if (code !== "busy" && code !== "offline") { this.retries = 0; return null; }
    const min = this.RETRY_MIN[Math.min(this.retries, this.RETRY_MIN.length - 1)];
    this.retries++;
    this.retryTimer = setTimeout(() => this.load(true), min * 60000);
    return Date.now() + min * 60000;
  },

  async load(force) {
    if (!this.opts || this.loading) return;
    this.loading = true;
    try {
      const r = await food.places({ ...this.opts, apiKey: this.opts.provider === "google" ? secret("food.google.apiKey") : undefined }, force);
      const retryAt = r.error ? this.retryLater(r.errorCode) : this.retryLater(null);
      this.sendSocketNotification("OS_FD_PLACES", { places: r.places, fetchedAt: r.fetchedAt, provider: r.provider, radiusKm: r.radiusKm, error: r.error || null, errorCode: r.error ? r.errorCode : null, retryAt, family: food.family() });
    } catch (e) {
      console.error(`[OpenSky] Food: ${e.message}`);
      const code = food.CODES.includes(e.code) ? e.code : "other";
      const retryAt = this.retryLater(code);
      // (a list for this same place is kept by food.places itself; a cached one for another place / provider isn't shown)
      this.sendSocketNotification("OS_FD_PLACES", { places: [], fetchedAt: null, provider: this.opts.provider, radiusKm: this.opts.radiusKm, error: e.message, errorCode: code, retryAt, family: food.family() });
    } finally { this.loading = false; }
  },

  socketNotificationReceived(n, p, screen) {
    p = p || {};
    if (n === "OS_FD_INIT") {
      const c = moduleConfig("MMM-OpenSky-Food");   // the server's own settings (a browser's could move the family's home)
      this.opts = { provider: c.provider === "google" ? "google" : "osm", lat: c.lat, lon: c.lon, radiusKm: c.radiusKm };
      this.load(false);
      if (!this.daily) this.daily = setInterval(() => this.load(false), 24 * 3600 * 1000);   // (refetches only when 30 days old)
      return;
    }
    if (n === "OS_FD_REFRESH") { this.load(true); return; }
    try {
      let f = null;
      if (n === "OS_FD_FAV") f = food.favorite(p.id, !!p.on);
      else if (n === "OS_FD_CHOSE") f = food.chose(p.id, p.day);
      else if (n === "OS_FD_UNCHOSE") f = food.unchose(p.id, p.day);
      else if (n === "OS_FD_NOTE") f = food.note(p.id, p.text);
      if (f) this.sendSocketNotification("OS_FD_FAMILY", { family: f });
    } catch (e) { this.reply(screen, "OS_FD_ERROR", { message: e.message }); }   // (the family's picks go to every screen)
  }
}));
