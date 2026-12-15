/* MMM-OpenSky-Food — node helper: places to eat (lib/food.js), cached on the Pi; the Google key stays here.
 *   OS_FD_INIT {provider, lat, lon, radiusKm} → OS_FD_PLACES {places, fetchedAt, provider, radiusKm, error, family}
 *   OS_FD_REFRESH → the same, fetched now
 *   OS_FD_FAV {id, on} · OS_FD_CHOSE {id, day} · OS_FD_UNCHOSE {id, day} · OS_FD_NOTE {id, text} → OS_FD_FAMILY {family}
 * Checks once a day whether the list is due for its monthly refresh.
 */
const NodeHelper = require("node_helper");
const path = require("path");
const food = require(path.join(global.root_path, "modules", "opensky-lib", "food.js"));
const { secret } = require(path.join(global.root_path, "modules", "opensky-lib", "secrets.js"));

module.exports = NodeHelper.create({
  start() { this.opts = null; this.loading = false; },

  async load(force) {
    if (!this.opts || this.loading) return;
    this.loading = true;
    try {
      const r = await food.places({ ...this.opts, apiKey: this.opts.provider === "google" ? secret("food.google.apiKey") : undefined }, force);
      this.sendSocketNotification("OS_FD_PLACES", { places: r.places, fetchedAt: r.fetchedAt, provider: r.provider, radiusKm: r.radiusKm, error: r.error || null, family: food.family() });
    } catch (e) {
      console.error(`[OpenSky] Food: ${e.message}`);
      const c = food.cached();
      this.sendSocketNotification("OS_FD_PLACES", { places: c ? c.places : [], fetchedAt: c ? c.fetchedAt : null, provider: this.opts.provider, radiusKm: this.opts.radiusKm, error: e.message, family: food.family() });
    } finally { this.loading = false; }
  },

  socketNotificationReceived(n, p) {
    p = p || {};
    if (n === "OS_FD_INIT") {
      this.opts = { provider: p.provider === "google" ? "google" : "osm", lat: p.lat, lon: p.lon, radiusKm: p.radiusKm };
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
    } catch (e) { this.sendSocketNotification("OS_FD_ERROR", { message: e.message }); }
  }
});
