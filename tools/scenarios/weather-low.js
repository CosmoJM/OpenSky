// Highs and lows on the Home week (#25): with weather.showLow each day tile shows "45° 32°" (the low muted);
// without it (the default, checked in home.js) only the high.
module.exports = async (page, h) => {
  const R = {}; const ok = (k, v, i) => { R[k] = v; h.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
  for (let i = 0; i < 25 && !(await page.evaluate(() => document.querySelectorAll(".hd-day-wx .hd-day-lo").length)); i++) await h.sleep(1000);
  const tiles = await page.evaluate(() => [...document.querySelectorAll(".hd-week .hd-day:not(.hd-nextweek) .hd-day-wx")].map((w) => {
    const t = [...w.querySelectorAll("span:not(.hd-wx-icon)")].map((s) => s.textContent);
    const lo = w.querySelector(".hd-day-lo");
    return { t, loColor: lo && getComputedStyle(lo).color, overflow: w.closest(".hd-day-head, .hd-day") ? w.getBoundingClientRect().right <= w.closest(".hd-day").getBoundingClientRect().right + 0.5 : null };
  }));
  const good = tiles.filter((x) => x.t.length === 2 && x.t.every((s) => /^-?\d+°$/.test(s)) && parseInt(x.t[1]) <= parseInt(x.t[0]));
  ok("each day tile shows its high, then a lower low", tiles.length >= 7 && good.length === tiles.length, tiles.slice(0, 3));
  ok("the low is muted grey and fits inside the tile", tiles.every((x) => x.loColor === "rgb(123, 132, 148)" && x.overflow), tiles.map((x) => x.overflow));
  await h.shot("weather-low");
  const f = Object.entries(R).filter(([, v]) => !v).map(([k]) => k);
  h.log(`SUMMARY: ${f.length ? "FAILED: " + f.join("; ") : "ALL CHECKS PASSED"} (${Object.keys(R).length} checks)`);
};
module.exports.patchSettings = (s) => { s.weather = { ...(s.weather || {}), showLow: true }; };
