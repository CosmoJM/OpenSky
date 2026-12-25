/* OpenSky chores (server side): chores and routines for the family, kept on the Pi in chores.json (next to
 * opensky.json; OPENSKY_CHORES overrides). Used by MMM-OpenSky-Chores (the Chores page) and the phone setup page.
 *
 * File: { version: 1,
 *   chores:  [{ id, name, who, icon, days, weekly, every?, from?, time, stars }]
 *            who    — a person's name (profiles in opensky.json), or "" = anyone (whoever does it gets the stars)
 *            days   — weekdays it's due (0 = Sunday … 6 = Saturday); empty or all 7 = every day
 *            weekly — true: once a week, any day (shown every day until it's done that week)
 *            every  — 2–4: only every 2nd/3rd/4th week, counting from the week holding `from` ("YYYY-MM-DD");
 *                     left out = every week. Works with any of the above ("every other Saturday", "once every 2 weeks")
 *            time   — "morning" | "afternoon" | "evening" | "" (any time)
 *            stars  — 1–5, earned when it's ticked off
 *   done:    { "YYYY-MM-DD": { <chore id>: { by, stars, at } } }   (kept 120 days)
 *   rewards: { <person>: { goal, text } }                          (stars a week → a reward, e.g. 20 → "Movie night")
 * }
 * Writes are atomic (temp file + rename); a damaged file is kept as chores.json.damaged-<time> and the screen starts empty.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { EventEmitter } = require("events");

const MM_ROOT = global.root_path || process.cwd();
const SETTINGS = process.env.OPENSKY_SETTINGS || path.join(MM_ROOT, "config", "opensky.json");
const FILE = () => process.env.OPENSKY_CHORES || path.join(path.dirname(SETTINGS), "chores.json");
const bus = new EventEmitter();

const ICON_PATHS = require("./client/chore-icons.js");
const ICONS = Object.keys(ICON_PATHS);
const TIMES = ["morning", "afternoon", "evening", ""];
const MAX_CHORES = 200;
const KEEP_DAYS = 120;

const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDay = (s) => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(String(s || "")); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
const text = (v, max) => String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

/** A chore as stored: every field checked, unknown ones dropped. */
function clean(c, keepId) {
  if (!c || typeof c !== "object") return null;
  const name = text(c.name, 60);
  if (!name) return null;
  const days = [...new Set((Array.isArray(c.days) ? c.days : []).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
  const every = Math.round(Number(c.every));
  const repeat = every >= 2 && every <= 4 ? { every, from: parseDay(c.from) ? String(c.from) : ymd(new Date()) } : {};
  return {
    id: keepId && /^[a-z0-9-]{4,40}$/i.test(String(c.id || "")) ? String(c.id) : crypto.randomUUID(),
    name,
    who: text(c.who, 20),
    icon: ICONS.includes(c.icon) ? c.icon : "star",
    days: days.length === 7 ? [] : days,
    weekly: !!c.weekly,
    ...repeat,
    time: TIMES.includes(c.time) ? c.time : "",
    stars: Math.max(1, Math.min(5, Math.round(Number(c.stars)) || 1))
  };
}

function cleanRewards(r) {
  const out = {};
  for (const [who, v] of Object.entries(r && typeof r === "object" ? r : {})) {
    const name = text(who, 20), goal = Math.round(Number(v && v.goal));
    if (name && goal >= 1 && goal <= 999) out[name] = { goal, text: text(v.text, 60) };
  }
  return out;
}

function read() {
  try {
    const d = JSON.parse(fs.readFileSync(FILE(), "utf8"));
    return {
      version: 1,
      chores: (Array.isArray(d.chores) ? d.chores : []).map((c) => clean(c, true)).filter(Boolean).slice(0, MAX_CHORES),
      done: d.done && typeof d.done === "object" ? d.done : {},
      rewards: cleanRewards(d.rewards)
    };
  } catch (e) {
    if (e.code !== "ENOENT") {
      try { fs.copyFileSync(FILE(), `${FILE()}.damaged-${Date.now()}`); } catch (x) { /* ignore */ }
      console.error(`[OpenSky] chores.json unreadable (${e.message}); a copy was kept`);
    }
    return { version: 1, chores: [], done: {}, rewards: {} };
  }
}

function write(data) {
  // forget ticks older than KEEP_DAYS
  const oldest = new Date(); oldest.setDate(oldest.getDate() - KEEP_DAYS);
  for (const k of Object.keys(data.done)) { const d = parseDay(k); if (!d || d < oldest) delete data.done[k]; }
  fs.mkdirSync(path.dirname(FILE()), { recursive: true });
  const tmp = `${FILE()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
  fs.renameSync(tmp, FILE());
  bus.emit("change");
}

/** The first day of the week that holds `day` (firstDay 0 = Sunday, 1 = Monday). */
function weekStart(day, firstDay) {
  const d = new Date(day); d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() - (firstDay === 1 ? 1 : 0) + 7) % 7));
  return d;
}
const weekDays = (day, firstDay) => { const s = weekStart(day, firstDay); return Array.from({ length: 7 }, (_, i) => { const d = new Date(s); d.setDate(s.getDate() + i); return ymd(d); }); };

/** Whole weeks from the week holding `a` to the week holding `b` (negative when b is earlier). */
const weeksBetween = (a, b, firstDay) => Math.round((weekStart(b, firstDay) - weekStart(a, firstDay)) / (7 * 864e5));

/** Is the chore on the list for this day? */
function due(c, day, firstDay = 0) {
  if (c.every > 1) { const from = parseDay(c.from); if (from && ((weeksBetween(from, day, firstDay) % c.every) + c.every) % c.every) return false; }
  if (c.weekly) return true;
  return !c.days.length || c.days.includes(day.getDay());
}

/** Who ticked it off for that day: { by, stars, at, day } (a weekly chore: any day of that week up to this one), or null. */
function doneFor(data, c, day, firstDay) {
  const key = ymd(day);
  if (!c.weekly) return data.done[key] && data.done[key][c.id] ? { ...data.done[key][c.id], day: key } : null;
  for (const k of weekDays(day, firstDay)) {
    if (k > key) break;
    if (data.done[k] && data.done[k][c.id]) return { ...data.done[k][c.id], day: k };
  }
  return null;
}

/** Stars each person earned in the week holding `day`. */
function weekStars(data, day, firstDay) {
  const out = {};
  for (const k of weekDays(day, firstDay)) for (const t of Object.values(data.done[k] || {})) if (t) out[t.by || ""] = (out[t.by || ""] || 0) + (Number(t.stars) || 0);
  return out;
}

/**
 * The Chores page for one day: a column per person (profiles order), plus "Anyone" for chores for no one in particular.
 * people: [{ name, color, photo }] from opensky.json. Without people: one column of every chore.
 */
function board(dayStr, people, firstDay) {
  const data = read();
  const day = parseDay(dayStr) || new Date();
  const stars = weekStars(data, day, firstDay);
  const names = new Set(people.map((p) => p.name));
  const item = (c) => { const t = doneFor(data, c, day, firstDay); return { id: c.id, name: c.name, icon: c.icon, time: c.time, stars: c.stars, weekly: c.weekly, every: c.every || 1, done: !!t, by: t ? t.by || "" : "", doneDay: t ? t.day : "" }; };
  const order = { morning: 0, afternoon: 1, evening: 2, "": 3 };
  const sort = (a, b) => order[a.time] - order[b.time] || a.name.localeCompare(b.name);   // done ones stay in place
  const today = data.chores.filter((c) => due(c, day, firstDay));
  const columns = people.map((p) => ({
    name: p.name, color: p.color || null, photo: p.photo || null,
    stars: stars[p.name] || 0, reward: data.rewards[p.name] || null,
    chores: today.filter((c) => c.who === p.name).map(item).sort(sort)
  }));
  const anyone = today.filter((c) => !c.who || !names.has(c.who)).map(item).sort(sort);
  // without people, one column with every star; with people, the "Anyone" column's stars go to whoever did them
  if (anyone.length || !people.length) columns.push({ name: "", anyone: true, color: null, photo: null, stars: people.length ? 0 : Object.values(stars).reduce((a, b) => a + b, 0), reward: null, chores: anyone });
  return { day: ymd(day), columns, total: data.chores.length };
}

/** Tick off (or un-tick) a chore for a day. `by` = who did it (an "anyone" chore); a person's own chore is theirs. */
function toggle(dayStr, id, by, firstDay = 0) {
  const data = read();
  const c = data.chores.find((x) => x.id === id);
  if (!c) throw new Error("That chore is gone");
  const day = parseDay(dayStr);
  if (!day) throw new Error("Bad day");
  const was = doneFor(data, c, day, firstDay);
  if (was) {
    delete data.done[was.day][id];
    if (!Object.keys(data.done[was.day]).length) delete data.done[was.day];
  } else {
    const key = ymd(day);
    data.done[key] = data.done[key] || {};
    data.done[key][id] = { by: c.who || text(by, 20), stars: c.stars, at: new Date().toISOString() };
  }
  write(data);
  return !was;
}

function list() { const d = read(); return { chores: d.chores, rewards: d.rewards, icons: ICON_PATHS }; }

function save(chore) {
  const data = read();
  const c = clean(chore, true);
  if (!c) throw new Error("Please give the chore a name");
  const i = data.chores.findIndex((x) => x.id === c.id);
  if (i >= 0) data.chores[i] = c;
  else {
    if (data.chores.length >= MAX_CHORES) throw new Error(`At most ${MAX_CHORES} chores`);
    data.chores.push(c);
  }
  write(data);
  return c;
}

function remove(id) {
  const data = read();
  const n = data.chores.length;
  data.chores = data.chores.filter((c) => c.id !== id);
  if (data.chores.length === n) throw new Error("That chore is gone");
  write(data);
}

function setReward(who, goal, rewardText) {
  const data = read();
  const name = text(who, 20);
  if (!name) throw new Error("Whose reward?");
  if (!goal) delete data.rewards[name];
  else data.rewards = { ...data.rewards, ...cleanRewards({ [name]: { goal, text: rewardText } }) };
  write(data);
}

/** The whole set at once (phone setup → Chores): chores + rewards, ticks kept for chores that still exist. */
function replaceAll(input) {
  const data = read();
  const chores = (Array.isArray(input && input.chores) ? input.chores : []).map((c) => clean(c, true)).filter(Boolean).slice(0, MAX_CHORES);
  const ids = new Set(chores.map((c) => c.id));
  for (const k of Object.keys(data.done)) { for (const id of Object.keys(data.done[k])) if (!ids.has(id)) delete data.done[k][id]; if (!Object.keys(data.done[k]).length) delete data.done[k]; }
  data.chores = chores;
  data.rewards = cleanRewards(input && input.rewards);
  write(data);
  return list();
}

/** A person was renamed in phone setup: their chores, ticks and reward follow. */
function renamePerson(from, to) {
  const data = read();
  let changed = false;
  for (const c of data.chores) if (c.who === from) { c.who = to; changed = true; }
  for (const day of Object.values(data.done)) for (const t of Object.values(day)) if (t.by === from) { t.by = to; changed = true; }
  if (data.rewards[from]) { data.rewards[to] = data.rewards[from]; delete data.rewards[from]; changed = true; }
  if (changed) write(data);
}

module.exports = { read, board, toggle, list, save, remove, setReward, replaceAll, renamePerson, weekStart, weekDays, due, ICONS, TIMES, file: FILE, onChange: (fn) => bus.on("change", fn) };
