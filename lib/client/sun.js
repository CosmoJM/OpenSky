/* Sunrise and sunset for a place and day (NOAA's simplified formulas; within a few minutes, no internet needed).
 * Shared by MMM-OpenSky-Sidebar (look.theme "auto": dark from sunset to sunrise) and tests (require).
 *   OpenSkySun.times(date, lat, lon) → { sunrise: Date, sunset: Date } | { polar: "day" | "night" }
 *   OpenSkySun.isDark(date, lat, lon) → true between sunset and sunrise
 */
(function (root, make) {
  if (typeof module === "object" && module.exports) module.exports = make();
  else root.OpenSkySun = make();
})(typeof window !== "undefined" ? window : this, function () {
  const rad = (d) => (d * Math.PI) / 180, deg = (r) => (r * 180) / Math.PI;

  function times(date, lat, lon) {
    // the day's UTC noon, in Julian centuries since J2000
    const noon = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), 12);
    const jd = noon / 864e5 + 2440587.5, t = (jd - 2451545) / 36525;
    const L0 = (280.46646 + t * (36000.76983 + t * 0.0003032)) % 360;
    const M = 357.52911 + t * (35999.05029 - 0.0001537 * t);
    const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
    const C = Math.sin(rad(M)) * (1.914602 - t * (0.004817 + 0.000014 * t)) + Math.sin(rad(2 * M)) * (0.019993 - 0.000101 * t) + Math.sin(rad(3 * M)) * 0.000289;
    const lambda = L0 + C - 0.00569 - 0.00478 * Math.sin(rad(125.04 - 1934.136 * t));
    const eps = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60 + 0.00256 * Math.cos(rad(125.04 - 1934.136 * t));
    const decl = deg(Math.asin(Math.sin(rad(eps)) * Math.sin(rad(lambda))));
    const y = Math.tan(rad(eps / 2)) ** 2;
    const eqTime = 4 * deg(y * Math.sin(2 * rad(L0)) - 2 * e * Math.sin(rad(M)) + 4 * e * y * Math.sin(rad(M)) * Math.cos(2 * rad(L0)) - 0.5 * y * y * Math.sin(4 * rad(L0)) - 1.25 * e * e * Math.sin(2 * rad(M)));
    const cosH = (Math.cos(rad(90.833)) - Math.sin(rad(lat)) * Math.sin(rad(decl))) / (Math.cos(rad(lat)) * Math.cos(rad(decl)));
    if (cosH < -1) return { polar: "day" };
    if (cosH > 1) return { polar: "night" };
    const H = deg(Math.acos(cosH));
    const solarNoon = 720 - 4 * lon - eqTime;   // minutes after UTC midnight
    const day0 = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
    return { sunrise: new Date(day0 + (solarNoon - 4 * H) * 60000), sunset: new Date(day0 + (solarNoon + 4 * H) * 60000) };
  }

  function isDark(date, lat, lon) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) { const h = date.getHours(); return h >= 19 || h < 7; }   // no place: 7 PM – 7 AM
    const s = times(date, lat, lon);
    if (s.polar) return s.polar === "night";
    return date < s.sunrise || date >= s.sunset;
  }

  return { times, isDark };
});
