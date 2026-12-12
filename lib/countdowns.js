/* OpenSky countdowns (server side) — the family's own countdowns, shown in the header pill next to the holidays.
 * Used by MMM-OpenSky-Header's node helper. Kept in config/countdowns.json (next to opensky.json), changed from the
 * screen without a restart:
 *   { version: 1, style: { every: 6, effect: "slide", effectSpeed: "normal" },
 *     countdowns: [{ id, name, date: "YYYY-MM-DD", event?: { calendar, title }, created }] }
 * A countdown made from a calendar event remembers the event (its calendar and title) so the screen can follow it
 * when it moves, and drop it when it's deleted. A countdown goes away by itself the day after its date.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const MM_ROOT = global.root_path || process.cwd();
const SETTINGS = process.env.OPENSKY_SETTINGS || path.join(MM_ROOT, "config", "opensky.json");
const FILE = process.env.OPENSKY_COUNTDOWNS || path.join(path.dirname(SETTINGS), "countdowns.json");
const MAX = 30;

const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;   // local date

function validDate(s) {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(String(s || ""));
  if (!m) return false;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]);
}

// How the pill moves between countdowns (Settings → Countdowns): seconds on each one, the effect and its speed
const STYLE = {
  every: [3, 6, 10, 15, 30],
  effect: ["slide", "fade", "rise", "zoom", "none"],
  effectSpeed: ["fast", "normal", "slow"]
};
const DEFAULT_STYLE = { every: 6, effect: "slide", effectSpeed: "normal" };
const cleanStyle = (s = {}) => Object.fromEntries(Object.entries(DEFAULT_STYLE).map(([k, d]) => [k, STYLE[k].includes(s[k]) ? s[k] : d]));

function readFile() {
  try {
    const data = JSON.parse(fs.readFileSync(FILE, "utf8")) || {};
    return {
      countdowns: Array.isArray(data.countdowns) ? data.countdowns.filter((c) => c && c.id && c.name && validDate(c.date)) : [],
      style: cleanStyle(data.style)
    };
  } catch (e) {
    if (e.code !== "ENOENT") {
      // damaged file (a hand edit?): keep a copy for recovery, start empty rather than crash
      try { fs.copyFileSync(FILE, `${FILE}.damaged-${Date.now()}`); } catch (x) { /* ignore */ }
      console.error(`[OpenSky] countdowns.json unreadable (${e.message}); a copy was kept`);
    }
    return { countdowns: [], style: { ...DEFAULT_STYLE } };
  }
}
const read = () => readFile().countdowns;

function writeFile(data) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(`${FILE}.tmp`, JSON.stringify({ version: 1, ...data }, null, 1));
  fs.renameSync(`${FILE}.tmp`, FILE);   // atomic: a power cut can't leave half a file
}
const write = (list) => writeFile({ style: readFile().style, countdowns: list });

/** The pill's style ({every, effect, effectSpeed}); setStyle takes some of them, anything unknown is refused. */
const style = () => readFile().style;
function setStyle(patch = {}) {
  const cur = readFile();
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in STYLE)) continue;
    if (!STYLE[k].includes(v)) throw new Error("That choice isn't available");
    cur.style[k] = v;
  }
  writeFile(cur);
  return cur.style;
}

/** The countdowns still to come, soonest first. Past ones are dropped (and the file tidied). */
function list(now = new Date()) {
  const all = read(), today = ymd(now);
  const keep = all.filter((c) => c.date >= today);
  if (keep.length !== all.length) write(keep);
  return keep.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
}

function cleanName(name) {
  const t = String(name || "").replace(/\s+/g, " ").trim();
  if (!t) throw new Error("Please give the countdown a name");
  if (t.length > 60) throw new Error("That name is a bit long — keep it under 60 characters");
  return t;
}

function checkDate(date, now) {
  if (!validDate(date)) throw new Error("Please pick a date");
  if (date < ymd(now)) throw new Error("That day has already passed — pick a date from today on");
  return date;
}

/** Add a countdown. The same event (calendar + title + date) twice gives back the one already there. */
function add({ name, date, event } = {}, now = new Date()) {
  const n = cleanName(name), d = checkDate(date, now);
  const ev = event && event.calendar && event.title ? { calendar: String(event.calendar), title: String(event.title) } : null;
  const all = list(now);
  const same = all.find((c) => c.date === d && (ev ? c.event && c.event.calendar === ev.calendar && c.event.title === ev.title : !c.event && c.name === n));
  if (same) return { countdown: same, existed: true };
  if (all.length >= MAX) throw new Error(`That's ${MAX} countdowns already — remove one first`);
  const c = { id: crypto.randomUUID(), name: n, date: d, ...(ev ? { event: ev } : {}), created: new Date().toISOString() };
  write([...all, c]);
  return { countdown: c, existed: false };
}

function remove(id) {
  const all = read(), keep = all.filter((c) => c.id !== id);
  if (keep.length === all.length) throw new Error("That countdown is gone already");
  write(keep);
}

/** A followed event moved to another day: the countdown goes with it. */
function move(id, date, now = new Date()) {
  const d = checkDate(date, now), all = read(), c = all.find((x) => x.id === id);
  if (!c) throw new Error("That countdown is gone already");
  c.date = d;
  write(all);
}

module.exports = { FILE, MAX, STYLE, DEFAULT_STYLE, list, add, remove, move, style, setStyle, ymd, validDate };
