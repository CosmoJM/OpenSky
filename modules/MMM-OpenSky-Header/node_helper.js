/* MMM-OpenSky-Header node helper
 * - WEATHER_FETCH {provider, latitude, longitude, units} → WEATHER_RESULT {ok, current, daily} | {ok:false, error}
 *   (OpenWeatherMap's key comes from secrets.json, never from the page)
 * - GAME_FETCH {league, team, ymd} → GAME_RESULT {ok, event|null}: ESPN's public scoreboard. ESPN refuses requests
 *   from the page itself (browser origin) but not from the server.
 * Several screens (lib/screens.js) share one answer: the same question within a few minutes (weather 5, game 1) is
 * answered from memory and asked only once while it's on its way — ten tablets cost the weather service one call.
 */
const NodeHelper = require("node_helper");
const path = require("path");
// The shared library sits at <MagicMirror>/modules/opensky-lib (resolve from MagicMirror's root, not this file:
// in development this module folder is a link into the OpenSky repo)
const lib = (f) => require(path.join(global.root_path, "modules", "opensky-lib", f));
const { fetchWeather } = lib("weather.js");
const { secret } = lib("secrets.js");
const { withScreens } = lib("screens.js");

// one answer per question for `ms`, and one request at a time for it
const remembered = new Map();
function shared(key, ms, ask) {
  const now = Date.now(), r = remembered.get(key);
  if (r && (r.pending || now - r.at < ms)) return r.promise;
  const entry = { at: now, pending: true, promise: null };
  entry.promise = ask().then((v) => { entry.pending = false; entry.at = Date.now(); return v; }, (e) => { remembered.delete(key); throw e; });
  remembered.set(key, entry);
  if (remembered.size > 50) remembered.delete(remembered.keys().next().value);
  return entry.promise;
}

// OpenSky league name → ESPN "sport/league" path
const LEAGUES = {
  nfl: "football/nfl", "college-football": "football/college-football",
  nba: "basketball/nba", wnba: "basketball/wnba", "mens-college-basketball": "basketball/mens-college-basketball",
  mlb: "baseball/mlb", nhl: "hockey/nhl", mls: "soccer/usa.1", nwsl: "soccer/usa.nwsl", epl: "soccer/eng.1"
};

module.exports = NodeHelper.create(withScreens({
  async socketNotificationReceived(n, p, screen) {
    if (n === "WEATHER_FETCH") {
      try {
        const q = { provider: p && p.provider, latitude: p && p.latitude, longitude: p && p.longitude, units: p && p.units };
        const w = await shared(`w:${JSON.stringify(q)}`, 5 * 60 * 1000, () => fetchWeather({ ...p, apiKey: secret("weather.openweathermap.apiKey") }));
        this.reply(screen, "WEATHER_RESULT", { ok: true, current: w.current, daily: w.daily, hourly: w.hourly || [] });
      } catch (e) {
        this.reply(screen, "WEATHER_RESULT", { ok: false, error: e.message });
      }
      return;
    }
    if (n !== "GAME_FETCH" || !p || !/^\d{8}$/.test(p.ymd || "") || !/^[A-Z0-9]{2,5}$/.test(p.team || "")) return;
    const path = LEAGUES[p.league];
    if (!path) return this.reply(screen, "GAME_RESULT", { ok: false, error: `unknown league "${p.league}" (use one of: ${Object.keys(LEAGUES).join(", ")})` });
    try {
      const data = await shared(`g:${path}:${p.ymd}`, 60 * 1000, async () => {
        const res = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${path}/scoreboard?dates=${p.ymd}`, { signal: AbortSignal.timeout(15000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      });
      const ev = (data.events || []).find((e) => (e.competitions?.[0]?.competitors || []).some((c) => c.team?.abbreviation === p.team));
      this.reply(screen, "GAME_RESULT", { ok: true, event: ev || null });
    } catch (e) {
      this.reply(screen, "GAME_RESULT", { ok: false, error: e.message });
    }
  }
}));
