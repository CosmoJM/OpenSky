// Unit test for lib/client/opening-hours.js (OSM / Google opening hours). Run: node tools/test-opening-hours.js
const H = require("../lib/client/opening-hours.js");
let pass = 0, fail = 0; const ok = (k, v, i = "") => { v ? pass++ : fail++; console.log(`${v ? "PASS" : "FAIL"}  ${k} ${typeof i === "string" ? i : JSON.stringify(i)}`); };
// Wed 2026-12-16 (getDay 3)
const at = (day, hh, mm = 0) => new Date(2026, 11, 13 + day, hh, mm);   // day 0 = Sunday the 13th

let w = H.fromOsm("Mo-Fr 11:00-22:00; Sa,Su 12:00-23:30");
ok("1 weekday ranges and lists", JSON.stringify(w[3]) === "[[660,1320]]" && JSON.stringify(w[0]) === "[[720,1410]]" && JSON.stringify(w[6]) === "[[720,1410]]");
ok("2 open / closed at a moment", H.isOpen(w, at(3, 12)) === true && H.isOpen(w, at(3, 22, 30)) === false && H.isOpen(w, at(3, 10, 59)) === false);
w = H.fromOsm("Tu-Su 11:30-14:30,17:00-21:30; Mo off");
ok("3 split hours, a day off", JSON.stringify(w[2]) === "[[690,870],[1020,1290]]" && w[1].length === 0 && H.isOpen(w, at(2, 15)) === false && H.isOpen(w, at(2, 18)) === true);
w = H.fromOsm("Fr-Sa 18:00-02:00");
ok("4 past midnight: open early Saturday from Friday's hours", JSON.stringify(w[5]) === "[[1080,1560]]" && H.isOpen(w, at(6, 1, 30)) === true && H.isOpen(w, at(6, 2, 30)) === false);
ok("5 Su-Tu wraps around the week", JSON.stringify(H.fromOsm("Su-Tu 08:00-12:00").map((d) => d.length)) === "[1,1,1,0,0,0,0]");
ok("6 24/7", H.isOpen(H.fromOsm("24/7"), at(4, 3)) === true && H.dayText(H.fromOsm("24/7"), 4) === "Open 24 hours");
ok("7 a later rule replaces an earlier one for its days", JSON.stringify(H.fromOsm("Mo-Su 10:00-20:00; Su 12:00-16:00")[0]) === "[[720,960]]");
ok("8 PH rules are skipped; no days = every day", H.fromOsm("10:00-18:00; PH off")[2][0][0] === 600 && H.fromOsm("10:00-18:00; PH off").every((d) => d.length === 1));
ok("9 things it doesn't read → null (not wrong hours)", ["Jan-Mar Mo-Fr 08:00-17:00", "Mo-Fr 17:00+", "sunrise-sunset", "Mo-Fr 8-17", "by appointment", ""].every((s) => H.fromOsm(s) === null));
ok("9b real-world forms: day groups after commas, 25:00 / 26:00, quoted labels + 'open', '||', 'temporarily closed'", (() => {
  const a = H.fromOsm("Mo-We 11:00-23:30, Th,Fr 11:00-02:00, Sa 10:00-02:00, Su 10:00-24:00");
  const b = H.fromOsm("Tu 16:00-22:00; We 12:00-22:00; Th 12:00-25:00; Fr-Sa 12:00-26:00");
  const c = H.fromOsm('Mo off; Tu-Sa 09:00-11:00 open "Breakfast", Tu-Sa 11:00-15:30 open "Lunch", Tu-Sa 17:00-21:00 open "Supper";');
  const d = H.fromOsm('Mo-Fr 11:30-23:00; Sa-Su 10:00-23:00 "Dining room" || Mo-Fr 11:30-24:00 "Bar"');
  return JSON.stringify(a[4]) === "[[660,1560]]" && JSON.stringify(a[1]) === "[[660,1410]]" && JSON.stringify(a[0]) === "[[600,1440]]" &&
    JSON.stringify(b[4]) === "[[720,1500]]" && JSON.stringify(b[6]) === "[[720,1560]]" && JSON.stringify(c[3]) === "[[540,660],[660,930],[1020,1260]]" && c[1].length === 0 &&
    JSON.stringify(d[1]) === "[[690,1380]]" && H.fromOsm("temporarily closed").every((x) => !x.length) && H.fromOsm('"temporarily closed"').every((x) => !x.length);
})());
ok("10 unknown hours → isOpen null", H.isOpen(null, new Date()) === null);
w = H.fromOsm("Mo-Fr 11:00-22:00");
ok("11 closes in / opens next", H.closesIn(w, at(3, 21)) === 60 && H.opensNext(w, at(3, 23)).inMinutes === 12 * 60 && H.opensNext(w, at(5, 23)).day === 1);
ok("12 a day's text", H.dayText(H.fromOsm("Tu-Su 11:30-14:30,17:00-21:00"), 2) === "11:30 AM – 2:30 PM, 5 PM – 9 PM" && H.dayText(w, 0) === "Closed" && H.dayText(w, 1, "en-GB", false) === "11:00 – 22:00", H.dayText(H.fromOsm("Tu-Su 11:30-14:30,17:00-21:00"), 2));
ok("11b 24/7 never 'closes'; hours to 24:00 then from 00:00 run on", H.closesIn(H.fromOsm("24/7"), at(3, 23, 50)) === Infinity && H.closesIn(H.fromOsm("Mo-Fr 06:00-24:00; Tu-Sa 00:00-02:00"), at(1, 23)) === 180);
const g = H.fromGoogle([{ open: { day: 5, hour: 18, minute: 0 }, close: { day: 6, hour: 2, minute: 0 } }, { open: { day: 1, hour: 11, minute: 30 }, close: { day: 1, hour: 21, minute: 0 } }]);
ok("13 Google periods (one past midnight)", JSON.stringify(g[5]) === "[[1080,1560]]" && JSON.stringify(g[1]) === "[[690,1260]]" && H.isOpen(g, at(6, 1)) === true);
ok("14 Google: open all the time", H.isOpen(H.fromGoogle([{ open: { day: 0, hour: 0, minute: 0 } }]), at(2, 4)) === true);

console.log(`SUMMARY pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);
