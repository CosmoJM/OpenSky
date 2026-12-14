/* OpenSky meal plan (server side): the week's meals and the family's saved meals, kept on the Pi in meals.json (next to
 * opensky.json; OPENSKY_MEALS overrides). Used by MMM-OpenSky-Meals (the Meals page), Home (today's dinner on its
 * tile) and the phone setup page.
 *
 * File: { version: 1,
 *   plan:  { "YYYY-MM-DD": { <slot>: { name, mealId } } }     slot: breakfast | lunch | dinner | snack   (kept 60 days back)
 *   saved: [{ id, name, ingredients: ["2 lb ground beef", …] }]   (meals the family has had: one tap to plan again,
 *                                                                  and their ingredients can go on a list)
 * }
 * Writes are atomic; a damaged file is kept as meals.json.damaged-<time> and the plan starts empty.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { EventEmitter } = require("events");

const MM_ROOT = global.root_path || process.cwd();
const SETTINGS = process.env.OPENSKY_SETTINGS || path.join(MM_ROOT, "config", "opensky.json");
const FILE = () => process.env.OPENSKY_MEALS || path.join(path.dirname(SETTINGS), "meals.json");
const bus = new EventEmitter();

const SLOTS = ["breakfast", "lunch", "dinner", "snack"];
const MAX_SAVED = 300, MAX_INGREDIENTS = 40, KEEP_DAYS = 60, AHEAD_DAYS = 400;

const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDay = (s) => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(String(s || "")); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
const text = (v, max) => String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

function cleanMeal(m, keepId) {
  if (!m || typeof m !== "object") return null;
  const name = text(m.name, 80);
  if (!name) return null;
  const ingredients = (Array.isArray(m.ingredients) ? m.ingredients : String(m.ingredients || "").split(/\n|,(?![^(]*\))/))
    .map((x) => text(x, 80)).filter(Boolean).slice(0, MAX_INGREDIENTS);
  return { id: keepId && /^[a-z0-9-]{4,40}$/i.test(String(m.id || "")) ? String(m.id) : crypto.randomUUID(), name, ingredients };
}

function read() {
  try {
    const d = JSON.parse(fs.readFileSync(FILE(), "utf8"));
    const plan = {};
    for (const [day, slots] of Object.entries(d.plan && typeof d.plan === "object" ? d.plan : {})) {
      if (!parseDay(day) || !slots || typeof slots !== "object") continue;
      for (const s of SLOTS) {
        const v = slots[s];
        const name = v && text(v.name, 80);
        if (name) (plan[day] = plan[day] || {})[s] = { name, ...(v.mealId ? { mealId: String(v.mealId).slice(0, 40) } : {}) };
      }
    }
    return { version: 1, plan, saved: (Array.isArray(d.saved) ? d.saved : []).map((m) => cleanMeal(m, true)).filter(Boolean).slice(0, MAX_SAVED) };
  } catch (e) {
    if (e.code !== "ENOENT") {
      try { fs.copyFileSync(FILE(), `${FILE()}.damaged-${Date.now()}`); } catch (x) { /* ignore */ }
      console.error(`[OpenSky] meals.json unreadable (${e.message}); a copy was kept`);
    }
    return { version: 1, plan: {}, saved: [] };
  }
}

function write(data) {
  const oldest = new Date(); oldest.setHours(0, 0, 0, 0); oldest.setDate(oldest.getDate() - KEEP_DAYS);
  for (const k of Object.keys(data.plan)) if (parseDay(k) < oldest) delete data.plan[k];
  fs.mkdirSync(path.dirname(FILE()), { recursive: true });
  const tmp = `${FILE()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
  fs.renameSync(tmp, FILE());
  bus.emit("change");
}

/** The 7 days of the week holding `dayStr` (firstDay 0 = Sunday, 1 = Monday): [{ day, meals: { slot: {name, mealId, ingredients} } }]. */
function week(dayStr, firstDay) {
  const data = read();
  const d = parseDay(dayStr) || new Date();
  d.setDate(d.getDate() - ((d.getDay() - (firstDay === 1 ? 1 : 0) + 7) % 7));
  const byId = new Map(data.saved.map((m) => [m.id, m]));
  const days = [];
  for (let i = 0; i < 7; i++) {
    const k = ymd(d);
    const meals = {};
    for (const [slot, v] of Object.entries(data.plan[k] || {})) {
      const m = v.mealId && byId.get(v.mealId);
      meals[slot] = { name: v.name, mealId: m ? m.id : null, ingredients: m ? m.ingredients : [] };
    }
    days.push({ day: k, meals });
    d.setDate(d.getDate() + 1);
  }
  return { start: days[0].day, days, saved: data.saved };
}

/** What's planned for one day (Home's tile): { slot: name } */
function day(dayStr) { const p = read().plan[dayStr] || {}; return Object.fromEntries(Object.entries(p).map(([s, v]) => [s, v.name])); }

/** n days from a day (Home's week): { "YYYY-MM-DD": { slot: name } } (days with nothing planned left out) */
function range(fromStr, n) {
  const plan = read().plan, d = parseDay(fromStr) || new Date(), out = {};
  for (let i = 0; i < Math.min(n, 60); i++) { const k = ymd(d); if (plan[k]) out[k] = Object.fromEntries(Object.entries(plan[k]).map(([s, v]) => [s, v.name])); d.setDate(d.getDate() + 1); }
  return out;
}

/**
 * Plan a meal: { day, slot, name, mealId, remember, ingredients }. An empty name clears the slot. remember = keep it as
 * a saved meal (with its ingredients) — or update the saved one it came from.
 */
function plan(p) {
  const data = read();
  const d = parseDay(p && p.day);
  if (!d) throw new Error("Bad day");
  const min = new Date(); min.setHours(0, 0, 0, 0); min.setDate(min.getDate() - KEEP_DAYS);
  const max = new Date(); max.setDate(max.getDate() + AHEAD_DAYS);
  if (d < min || d > max) throw new Error("That day is too far away");
  if (!SLOTS.includes(p.slot)) throw new Error("Which meal?");
  const k = ymd(d);
  const name = text(p.name, 80);
  if (!name) {
    if (data.plan[k]) { delete data.plan[k][p.slot]; if (!Object.keys(data.plan[k]).length) delete data.plan[k]; }
    write(data);
    return null;
  }
  let mealId = p.mealId && data.saved.some((m) => m.id === p.mealId) ? String(p.mealId) : null;
  // the same name as a saved meal = that meal
  if (!mealId) { const same = data.saved.find((m) => m.name.toLowerCase() === name.toLowerCase()); if (same) mealId = same.id; }
  if (p.remember) {
    const m = cleanMeal({ id: mealId || undefined, name, ingredients: p.ingredients }, true);
    const i = data.saved.findIndex((x) => x.id === m.id);
    if (i >= 0) data.saved[i] = m;
    else { if (data.saved.length >= MAX_SAVED) throw new Error(`At most ${MAX_SAVED} saved meals`); data.saved.push(m); }
    mealId = m.id;
  }
  data.plan[k] = data.plan[k] || {};
  data.plan[k][p.slot] = { name, ...(mealId ? { mealId } : {}) };
  write(data);
  return data.plan[k][p.slot];
}

/** Move or swap: the meal in (from, slot) goes to (to, slot); what was there comes back (drag-free "Move to…"). */
function move(from, to, slot) {
  const data = read();
  if (!parseDay(from) || !parseDay(to) || !SLOTS.includes(slot)) throw new Error("Bad move");
  const a = (data.plan[from] || {})[slot], b = (data.plan[to] || {})[slot];
  if (!a) throw new Error("Nothing to move");
  data.plan[to] = data.plan[to] || {}; data.plan[to][slot] = a;
  if (b) data.plan[from][slot] = b; else { delete data.plan[from][slot]; if (!Object.keys(data.plan[from]).length) delete data.plan[from]; }
  write(data);
}

function saveMeal(m) {
  const data = read();
  const c = cleanMeal(m, true);
  if (!c) throw new Error("Please give the meal a name");
  const i = data.saved.findIndex((x) => x.id === c.id);
  if (i >= 0) data.saved[i] = c; else { if (data.saved.length >= MAX_SAVED) throw new Error(`At most ${MAX_SAVED} saved meals`); data.saved.push(c); }
  // planned days with this meal follow its new name
  for (const slots of Object.values(data.plan)) for (const v of Object.values(slots)) if (v.mealId === c.id) v.name = c.name;
  write(data);
  return c;
}

function removeMeal(id) {
  const data = read();
  const n = data.saved.length;
  data.saved = data.saved.filter((m) => m.id !== id);
  if (data.saved.length === n) throw new Error("That meal is gone");
  for (const slots of Object.values(data.plan)) for (const v of Object.values(slots)) if (v.mealId === id) delete v.mealId;   // planned days keep the name
  write(data);
}

/** Phone setup → Meals: the saved meals at once (planned days that used a removed one keep its name). */
function replaceSaved(list) {
  const data = read();
  const saved = (Array.isArray(list) ? list : []).map((m) => cleanMeal(m, true)).filter(Boolean).slice(0, MAX_SAVED);
  const ids = new Map(saved.map((m) => [m.id, m]));
  for (const slots of Object.values(data.plan)) for (const v of Object.values(slots)) if (v.mealId) { const m = ids.get(v.mealId); if (m) v.name = m.name; else delete v.mealId; }
  data.saved = saved;
  write(data);
  return data.saved;
}

module.exports = { read, week, day, range, plan, move, saveMeal, removeMeal, replaceSaved, SLOTS, file: FILE, onChange: (fn) => bus.on("change", fn) };
