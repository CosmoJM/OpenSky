/* Opening hours, shared by the Food page (window.OpenSkyHours) and lib/food.js (require).
 * Week format: 7 lists (0 = Sunday … 6 = Saturday) of [openMinute, closeMinute]; a close past midnight is > 1440.
 *   fromOsm("Mo-Fr 11:00-22:00; Sa,Su 12:00-23:30; PH off") → week, or null when the text uses things this doesn't
 *     read (months, weeks, sunrise, open-ended "17:00+"…): "hours not listed" is better than wrong hours.
 *   fromGoogle(regularOpeningHours.periods) → week
 *   isOpen(week, date) · closesAt / opensNext · dayText(week, day, locale, hour12)
 */
(function (root, make) {
  if (typeof module === "object" && module.exports) module.exports = make();
  else root.OpenSkyHours = make();
})(typeof window !== "undefined" ? window : this, function () {
  const DAYS = { su: 0, mo: 1, tu: 2, we: 3, th: 4, fr: 5, sa: 6 };
  const empty = () => [[], [], [], [], [], [], []];
  // "HH:MM"; an end time may go past midnight as 25:00 … 47:59
  const tm = (s, end) => { const m = /^(\d{1,2}):(\d\d)$/.exec(s); if (!m || +m[1] > (end ? 47 : 24) || +m[2] > 59) return null; return +m[1] * 60 + +m[2]; };

  function days(sel) {
    const out = new Set();
    for (const part of sel.split(",")) {
      const p = part.trim().toLowerCase();
      const m = /^([a-z]{2})(?:\s*-\s*([a-z]{2}))?$/.exec(p);
      if (!m || !(m[1] in DAYS) || (m[2] && !(m[2] in DAYS))) return null;
      let a = DAYS[m[1]];
      const b = m[2] ? DAYS[m[2]] : a;
      for (let i = 0; i < 7; i++) { out.add(a); if (a === b) break; a = (a + 1) % 7; }
    }
    return [...out];
  }

  // OSM: rules separated by ";" (a later one replaces earlier ones for its days) or "," before a day (an extra
  // rule: adds to its days); "A || B" = B only where A says nothing (A is used); "open" and "comments" are ignored.
  function fromOsm(text) {
    let t = String(text || "").trim();
    if (!t) return null;
    if (/^"?\s*(temporarily |permanently )?closed\s*"?$/i.test(t)) return empty();
    t = t.split("||")[0].replace(/"[^"]*"/g, " ").replace(/\bopen\b/gi, " ").replace(/\s+/g, " ").trim().replace(/;\s*$/, "");
    if (/^24\/7$/.test(t)) return [0, 1, 2, 3, 4, 5, 6].map(() => [[0, 1440]]);
    if (/^(temporarily )?closed$|^off$/i.test(t)) return empty();
    const week = empty();
    let any = false;
    for (const block of t.split(";")) {
      // ", Th,Fr 11:00-02:00" → another rule, added to (not replacing) the ones before it in this block
      const rules = block.split(/(?<=\d|\boff|\bclosed)\s*,\s*(?=[A-Za-z]{2}(?:\s*[-,]\s*[A-Za-z]{2})*\s+(?:\d|off\b|closed\b))/i);
      const touched = new Set();
      for (let rule of rules) {
        rule = rule.trim();
        if (!rule) continue;
        if (/^(PH|SH)\b/i.test(rule)) continue;   // public / school holidays: not known here
        const m = /^((?:[A-Za-z]{2}(?:\s*-\s*[A-Za-z]{2})?\s*,\s*)*[A-Za-z]{2}(?:\s*-\s*[A-Za-z]{2})?)?(?:\s*,\s*PH)?\s*(.*)$/.exec(rule);
        if (!m) return null;
        const ds = m[1] ? days(m[1]) : [0, 1, 2, 3, 4, 5, 6];
        if (!ds) return null;
        const rest = m[2].trim();
        if (/^(off|closed)$/i.test(rest)) { ds.forEach((d) => { week[d] = []; touched.add(d); }); any = true; continue; }
        const spans = [];
        for (const r of rest.split(",")) {
          const x = /^(\d{1,2}:\d\d)\s*-\s*(\d{1,2}:\d\d)$/.exec(r.trim());
          if (!x) return null;
          const a = tm(x[1]); let b = tm(x[2], true);
          if (a == null || b == null || a >= 1440) return null;
          if (b <= a) b += 1440;   // past midnight ("02:00", "00:00")
          spans.push([a, b]);
        }
        if (!spans.length) return null;
        ds.forEach((d) => { if (!touched.has(d)) { week[d] = []; touched.add(d); } spans.forEach((sp) => week[d].push([...sp])); week[d].sort((x, y) => x[0] - y[0]); });
        any = true;
      }
    }
    return any ? week : null;
  }

  // Google Places: periods [{ open: {day, hour, minute}, close: {day, hour, minute} }] (no close = open all the time)
  function fromGoogle(periods) {
    if (!Array.isArray(periods) || !periods.length) return null;
    if (periods.length === 1 && periods[0].open && !periods[0].close) return [0, 1, 2, 3, 4, 5, 6].map(() => [[0, 1440]]);
    const week = empty();
    for (const p of periods) {
      if (!p || !p.open || !p.close) continue;
      const a = (p.open.hour || 0) * 60 + (p.open.minute || 0);
      let b = (p.close.hour || 0) * 60 + (p.close.minute || 0) + ((p.close.day - p.open.day + 7) % 7) * 1440;
      if (b <= a) b += 7 * 1440;
      week[p.open.day % 7].push([a, b]);
    }
    return week;
  }

  const minuteOf = (d) => d.getHours() * 60 + d.getMinutes();

  /** Open at that moment? (yesterday's hours past midnight count) — null when the hours aren't known */
  function isOpen(week, date = new Date()) {
    if (!week) return null;
    const d = date.getDay(), m = minuteOf(date);
    if (week[d].some(([a, b]) => m >= a && m < b)) return true;
    return week[(d + 6) % 7].some(([, b]) => b > 1440 && m < b - 1440);
  }

  /** When it closes next (minutes from now), when open; Infinity when it never closes (24/7). Hours that run into
   * the next day's (… – 24:00, then 00:00 – …) count as one stretch. */
  function closesIn(week, date = new Date()) {
    if (!isOpen(week, date)) return null;
    const d0 = date.getDay(), m = minuteOf(date);
    const iv = [];   // yesterday … a week ahead, in minutes from the start of today
    for (let k = -1; k <= 7; k++) for (const [a, b] of week[(d0 + k + 7) % 7]) iv.push([a + k * 1440, b + k * 1440]);
    const cur = iv.find(([a, b]) => a <= m && m < b);
    if (!cur) return null;
    let end = cur[1];
    for (let guard = 0; guard < 60; guard++) { const next = iv.find(([a, b]) => a <= end && b > end); if (!next) break; end = next[1]; }
    return end - m >= 7 * 1440 ? Infinity : end - m;
  }

  /** When it opens next: { inMinutes, day } within a week */
  function opensNext(week, date = new Date()) {
    if (!week) return null;
    const d = date.getDay(), m = minuteOf(date);
    for (let k = 0; k < 8; k++) {
      const dd = (d + k) % 7;
      const next = week[dd].map(([a]) => a).filter((a) => k > 0 || a > m).sort((x, y) => x - y)[0];
      if (next != null) return { inMinutes: k * 1440 + next - m, day: dd };
    }
    return null;
  }

  /** "11 AM – 10 PM, 5 – 9 PM" / "Closed" / "Open 24 hours" for one weekday */
  function dayText(week, day, locale = "en-US", hour12 = true) {
    if (!week) return "";
    const spans = week[day];
    if (!spans.length) return "Closed";
    if (spans.length === 1 && spans[0][0] === 0 && spans[0][1] >= 1440) return "Open 24 hours";
    const t = (min) => new Date(2000, 0, 1, Math.floor(min / 60) % 24, min % 60).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit", hour12 }).replace(/:00(?= ?[AP]M)/, "");
    return spans.map(([a, b]) => `${t(a)} – ${t(b)}`).join(", ");
  }

  return { fromOsm, fromGoogle, isOpen, closesIn, opensNext, dayText };
});
