/* MMM-OpenSky-Header node helper
 * - WEATHER_FETCH {provider, latitude, longitude, units} → WEATHER_RESULT {ok, current, daily} | {ok:false, error}
 *   (OpenWeatherMap's key comes from secrets.json, never from the page)
 * - GAME_FETCH {league, team, ymd} → GAME_RESULT {ok, event|null}: ESPN's public scoreboard. ESPN refuses requests
 *   from the page itself (browser origin) but not from the server.
 * - Countdowns (lib/countdowns.js, config/countdowns.json): OS_CD_INIT · OS_CD_ADD {name, date, event?} ·
 *   OS_CD_REMOVE {id} · OS_CD_MOVE {id, date} · OS_CD_STYLE {every?, effect?, effectSpeed?}
 *   → OS_CD {countdowns, style, message?, error?} to every screen
 */
const NodeHelper = require("node_helper");
const path = require("path");
// The shared library sits at <MagicMirror>/modules/opensky-lib (resolve from MagicMirror's root, not this file:
// in development this module folder is a link into the OpenSky repo)
const lib = (f) => require(path.join(global.root_path, "modules", "opensky-lib", f));
const { fetchWeather } = lib("weather.js");
const { secret } = lib("secrets.js");
const countdowns = lib("countdowns.js");

// OpenSky league name → ESPN "sport/league" path
const LEAGUES = {
  nfl: "football/nfl", "college-football": "football/college-football",
  nba: "basketball/nba", wnba: "basketball/wnba", "mens-college-basketball": "basketball/mens-college-basketball",
  mlb: "baseball/mlb", nhl: "hockey/nhl", mls: "soccer/usa.1", nwsl: "soccer/usa.nwsl", epl: "soccer/eng.1"
};

module.exports = NodeHelper.create({
  start() {
    // past countdowns go the day after: look once an hour (and tell the screens if one went)
    this.cdKey = null;
    setInterval(() => { if (this.cdKey !== null) this.sendCountdowns(); }, 60 * 60 * 1000);
  },

  sendCountdowns(extra = {}) {
    let list = [], style = countdowns.DEFAULT_STYLE;
    try { list = countdowns.list(); style = countdowns.style(); } catch (e) { extra = { error: `Couldn't read the countdowns: ${e.message}` }; }
    const key = JSON.stringify([list, style]);
    if (key === this.cdKey && !extra.message && !extra.error && !extra.force) return;
    this.cdKey = key;
    this.sendSocketNotification("OS_CD", { countdowns: list, style, message: extra.message || null, error: extra.error || null });
  },

  countdown(n, p) {
    try {
      if (n === "OS_CD_ADD") {
        const r = countdowns.add(p || {});
        return this.sendCountdowns({ message: r.existed ? `Already counting down to ${r.countdown.name}` : `Counting down to ${r.countdown.name}` });
      }
      // (gone: its event was deleted from the calendar — the countdown goes quietly)
      if (n === "OS_CD_REMOVE") { countdowns.remove(p && p.id); return this.sendCountdowns({ message: p && p.gone ? null : "Countdown removed", force: true }); }
      if (n === "OS_CD_MOVE") { countdowns.move(p && p.id, p && p.date); return this.sendCountdowns(); }
      if (n === "OS_CD_STYLE") { countdowns.setStyle(p || {}); return this.sendCountdowns(); }
    } catch (e) {
      if (n === "OS_CD_STYLE") return this.sendCountdowns({ error: e.message });
      if (p && p.gone) return this.sendCountdowns({ force: true });   // another screen tidied it first
      // (no names in the log: they're the family's own words)
      console.error(`[OpenSky] countdowns: ${n === "OS_CD_ADD" ? "couldn't add" : n === "OS_CD_REMOVE" ? "couldn't remove" : "couldn't move"} one: ${e.message}`);
      return this.sendCountdowns({ error: e.message });
    }
  },

  async socketNotificationReceived(n, p) {
    if (n === "OS_CD_INIT") return this.sendCountdowns({ force: true });
    if (["OS_CD_ADD", "OS_CD_REMOVE", "OS_CD_MOVE", "OS_CD_STYLE"].includes(n)) return this.countdown(n, p);
    if (n === "WEATHER_FETCH") {
      try {
        const w = await fetchWeather({ ...p, apiKey: secret("weather.openweathermap.apiKey") });
        this.sendSocketNotification("WEATHER_RESULT", { ok: true, current: w.current, daily: w.daily });
      } catch (e) {
        this.sendSocketNotification("WEATHER_RESULT", { ok: false, error: e.message });
      }
      return;
    }
    if (n !== "GAME_FETCH" || !p || !/^\d{8}$/.test(p.ymd || "") || !/^[A-Z0-9]{2,5}$/.test(p.team || "")) return;
    const path = LEAGUES[p.league];
    if (!path) return this.sendSocketNotification("GAME_RESULT", { ok: false, error: `unknown league "${p.league}" (use one of: ${Object.keys(LEAGUES).join(", ")})` });
    try {
      const res = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${path}/scoreboard?dates=${p.ymd}`, { signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const ev = (data.events || []).find((e) => (e.competitions?.[0]?.competitors || []).some((c) => c.team?.abbreviation === p.team));
      this.sendSocketNotification("GAME_RESULT", { ok: true, event: ev || null });
    } catch (e) {
      this.sendSocketNotification("GAME_RESULT", { ok: false, error: e.message });
    }
  }
});
