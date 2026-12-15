// Unit test for lib/client/sun.js (sunrise / sunset for the automatic dark look). Run: node tools/test-sun.js
process.env.TZ = "America/New_York";
const S = require("../lib/client/sun.js");
let pass = 0, fail = 0; const ok = (k, v, i = "") => { v ? pass++ : fail++; console.log(`${v ? "PASS" : "FAIL"}  ${k} ${typeof i === "string" ? i : JSON.stringify(i)}`); };
const hm = (d) => d.getHours() * 60 + d.getMinutes(), near = (d, h, m, tol = 6) => Math.abs(hm(d) - (h * 60 + m)) <= tol;
// Boston: Dec 21 sunrise ~7:10, sunset ~4:13 PM; Jun 21 sunrise ~5:07, sunset ~8:25 PM (EDT)
const w = S.times(new Date(2026, 11, 21, 12), 42.3601, -71.0589), s = S.times(new Date(2026, 5, 21, 12), 42.3601, -71.0589);
ok("1 Boston in December", near(w.sunrise, 7, 10) && near(w.sunset, 16, 13), [w.sunrise.toTimeString(), w.sunset.toTimeString()]);
ok("2 Boston in June", near(s.sunrise, 5, 7) && near(s.sunset, 20, 25), [s.sunrise.toTimeString(), s.sunset.toTimeString()]);
ok("3 dark after sunset and before sunrise, light at noon", S.isDark(new Date(2026, 11, 21, 17, 0), 42.36, -71.06) && S.isDark(new Date(2026, 11, 21, 6, 30), 42.36, -71.06) && !S.isDark(new Date(2026, 11, 21, 12), 42.36, -71.06));
ok("4 far north: midnight sun / polar night", S.times(new Date(2026, 5, 21), 78.2, 15.6).polar === "day" && S.times(new Date(2026, 11, 21), 78.2, 15.6).polar === "night" && S.isDark(new Date(2026, 11, 21, 12), 78.2, 15.6));
ok("5 no place set: 7 PM – 7 AM", S.isDark(new Date(2026, 5, 21, 20), null, null) && !S.isDark(new Date(2026, 5, 21, 12), null, null));
console.log(`SUMMARY pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);
