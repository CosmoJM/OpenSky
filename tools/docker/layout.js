#!/usr/bin/env node
/* OpenSky in Docker — the layout sweep: every page, on every common tablet and computer size, both ways round.
 *
 * A real container with a full (made-up) family: five people, a busy week with long event names, three long lists,
 * chores, meals, places to eat. Each screen size opens each page (and the popups people use: Add Event, the agenda,
 * Chores → Edit, Settings, phone setup's card) and checks what a person would notice:
 *   - nothing sticks out sideways (no sideways scroll, no control off the screen)
 *   - no text cut off without "…", no words broken in the middle
 *   - no two pieces of text or buttons on top of each other
 *   - buttons big enough for a finger on a touchscreen (36 px — Apple asks 44, so under 36 is a real miss)
 *   - text big enough to read (11 px at least)
 *   - no page errors
 * Plus: turning a tablet round without a reload, the dark look, German (the longest words), and phone setup on phones
 * (there a phone *is* the target).
 *
 * Run: tools/docker/layout.sh (builds or takes OPENSKY_IMAGE, starts a Playwright server). Screenshots of every state
 * and a findings list go to tools/out/docker-layout/.
 */
"use strict";
const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");
const pw = require(path.join(__dirname, "..", "node_modules", "playwright-core"));
const WS = process.env.PW_SERVER || "ws://127.0.0.1:3558/";
const IMAGE = process.env.OPENSKY_IMAGE || "opensky:test";
const DOCKER = (process.env.DOCKER_CMD || "docker").split(" ");
const PORT = Number(process.env.OPENSKY_LAYOUT_PORT || 18097), BASE = `http://127.0.0.1:${PORT}`, PASS = "2468";
const NAME = "opensky-layout-test";
const OUT = process.env.OPENSKY_OUT || path.join(__dirname, "..", "out", "docker-layout");
const DATA = path.join(OUT, "data");
const ONLY = process.env.LAYOUT_ONLY ? new RegExp(process.env.LAYOUT_ONLY) : null;
fs.mkdirSync(OUT, { recursive: true });
const docker = (...a) => execFileSync(DOCKER[0], [...DOCKER.slice(1), ...a], { encoding: "utf8", timeout: 120000 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, secs = 20, every = 400) { const end = Date.now() + secs * 1000; for (;;) { try { const v = await fn(); if (v) return v; } catch (e) { /* not yet */ } if (Date.now() > end) return null; await sleep(every); } }
let pass = 0, fail = 0;
const ok = (name, good, detail) => { if (good) pass++; else fail++; console.log(`${good ? "PASS" : "FAIL"}  ${name}${good || detail === undefined ? "" : "  " + JSON.stringify(detail).slice(0, 900)}`); };
const findings = [];
async function http(p, o = {}) {
  const r = await fetch(BASE + p, { method: o.method || "GET", headers: { "Content-Type": "application/json", "X-OpenSky": "1" }, body: o.body && JSON.stringify(o.body), redirect: "manual", signal: AbortSignal.timeout(15000) });
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0] };
}

/* ---------- the made-up family ---------- */
const now = new Date();
const at = (dd, h, m = 0) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + dd, h, m);
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const PEOPLE = [["Maria", "pink"], ["Daniel", "blue"], ["Alexandria", "purple"], ["Leo", "teal"], ["Grandma Rosa", "orange"]];
function familyData() {
  const ev = (cal, title, dd, h1, m1, h2, m2, extra = {}) => ({ uid: `${title}-${dd}-${h1}`, calendar: cal, title, start: at(dd, h1, m1).toISOString(), end: at(dd, h2, m2).toISOString(), allDay: false, description: "", location: "", ...extra });
  const allDay = (cal, title, dd, days = 1) => ({ uid: `${title}-${dd}`, calendar: cal, title, start: ymd(at(dd, 0)), end: ymd(at(dd + days, 0)), allDay: true, description: "", location: "" });
  const events = [];
  for (let d = -10; d < 35; d++) {
    if (d % 7 === 1) events.push(ev("Kids", "Soccer practice", d, 17, 0, 18, 30, { location: "Lincoln Park field 3" }));
    if (d % 7 === 3) events.push(ev("Kids", "Piano lesson with Mrs. Abernathy-Kowalczyk", d, 16, 0, 16, 45));
    if (d % 5 === 0) events.push(ev("Parents", "Dentist", d, 9, 30, 10, 30));
  }
  // one very busy day, overlapping events, long names, a multi-day trip, all-day things
  for (const [t, h1, h2] of [["School drop-off", 7, 8], ["Team stand-up meeting (video call)", 9, 10], ["Grocery pickup", 10, 11], ["Lunch with the Hendersons at Bella Notte", 12, 13],
    ["Pediatrician check-up for Leo and Alexandria", 14, 15], ["Basketball tryouts", 15, 17], ["Parent–teacher conference", 16, 17], ["Book club: The Extraordinarily Long Title of a Novel", 19, 21]]) events.push(ev("Family", t, 1, h1, 0, h2, 0));
  events.push(allDay("Family", "Spring break camping trip to Starved Rock State Park", 3, 4));
  events.push(allDay("Kids", "Science fair", 2), allDay("Parents", "Anniversary", 2), allDay("Family", "Grandma Rosa's birthday", 5));
  events.push(ev("Family", "Supercalifragilisticexpialidocious-themed costume party", 0, 18, 0, 22, 0));
  const lists = {
    Groceries: ["Milk", "Eggs (a dozen, free range, the big ones from the farmers market)", "Strawberries", "Pasta", "Coffee beans", "Bananas", "Greek yogurt", "Spinach", "Chicken thighs", "Tortillas",
      "Cheddar", "Salsa", "Olive oil", "Bread", "Butter", "Apples", "Rice", "Black beans", "Onions", "Garlic", "Paper towels", "Dish soap"].map((text, i) => ({ id: `g${i}`, text })),
    "To-Dos": ["Call the plumber about the upstairs bathroom sink", "Sign permission slip", "Return library books", "Renew car registration", "Schedule HVAC maintenance", "Book summer camp"].map((text, i) => ({ id: `t${i}`, text })),
    "Packing for the trip": ["Tent", "Sleeping bags", "Headlamps", "Sunscreen", "Bug spray", "Marshmallows"].map((text, i) => ({ id: `p${i}`, text }))
  };
  const today = now.getDay();
  const chore = (id, name, who, icon, extra = {}) => ({ id, name, who, icon, days: [], time: "", stars: 1, ...extra });
  const chores = { version: 1, chores: [
    chore("c-bed-000001", "Make your bed", "Leo", "bed", { time: "morning" }), chore("c-teeth-00001", "Brush teeth", "Leo", "teeth", { time: "evening" }),
    chore("c-dog-000001", "Feed Biscuit (breakfast and dinner, one scoop each)", "Leo", "pet", { stars: 2 }), chore("c-book-00001", "Read 20 minutes", "Alexandria", "book", { time: "evening", stars: 2 }),
    chore("c-plant-0001", "Water the plants", "Alexandria", "plant", { days: [today] }), chore("c-dish-00001", "Unload dishwasher", "Alexandria", "dishes", { time: "morning" }),
    chore("c-trash-0001", "Trash and recycling out to the curb", "Daniel", "trash", { days: [today], time: "evening" }), chore("c-laund-0001", "Fold laundry", "", "laundry", { weekly: true, stars: 3 }),
    chore("c-walk-00001", "Walk Biscuit", "Maria", "pet"), chore("c-garden-001", "Weed the garden", "Grandma Rosa", "plant", { every: 2, from: ymd(now) })
  ], done: { [ymd(now)]: { "c-bed-000001": { by: "Leo", stars: 1, at: now.toISOString() } } }, rewards: { Leo: { goal: 20, text: "Pizza night" }, Alexandria: { goal: 15, text: "Pick the Friday movie" } } };
  const saved = [["m1", "Tacos", ["Tortillas", "Ground beef", "Cheddar", "Salsa"]], ["m2", "Spaghetti & meatballs", ["Spaghetti", "Meatballs", "Marinara"]],
    ["m3", "Sheet-pan lemon-herb chicken with roasted root vegetables", ["Chicken thighs", "Potatoes", "Carrots"]], ["m4", "Homemade pizza", ["Pizza dough", "Mozzarella"]],
    ["m5", "Salmon & rice", ["Salmon", "Rice"]], ["m6", "Breakfast for dinner", ["Eggs", "Pancake mix"]], ["m7", "Chili", ["Beans", "Ground turkey"]]];
  const plan = {};
  for (let i = -today - 7; i < 14 - today; i++) plan[ymd(at(i, 12))] = { dinner: { name: saved[((i % 7) + 7) % 7][1], mealId: saved[((i % 7) + 7) % 7][0] } };
  plan[ymd(at(0, 12))].lunch = { name: "Turkey sandwiches" };
  plan[ymd(at(0, 12))].breakfast = { name: "Overnight oats with blueberries and a very long description" };
  const meals = { version: 1, plan, saved: saved.map(([id, name, ingredients]) => ({ id, name, ingredients })) };
  const home = { lat: 41.85, lon: -87.65 };
  const place = (n, name, kind, cuisine, dLat, dLon, hours) => ({ id: `n:lay${n}`, name, kind, cuisine, lat: home.lat + dLat, lon: home.lon + dLon, km: Math.round(Math.hypot(dLat, dLon) * 1110) / 10, minutes: 5 + n * 2,
    address: `${10 + n * 7} North Milwaukee Avenue`, phone: "", website: "", takeout: true, delivery: n % 2 === 0, dineIn: true, hours: null, hoursText: hours, rating: null, ratings: null, price: null });
  const food = { provider: "osm", home, radiusKm: 8, fetchedAt: now.toISOString(), places: [
    place(1, "Luna Pizzeria", "restaurant", ["Pizza"], 0.004, 0.003, "Mo-Su 11:00-23:00"), place(2, "Golden Lotus Szechuan & Dim Sum Palace", "restaurant", ["Chinese"], -0.006, 0.008, "Tu-Su 11:30-22:00"),
    place(3, "Morning Bird Café", "cafe", ["Coffee shop"], 0.009, -0.004, "Mo-Fr 06:30-15:00"), place(4, "Casa Verde", "restaurant", ["Mexican"], -0.011, -0.006, "Mo-Su 11:00-22:00"),
    place(5, "The Burger Barn", "fast", ["Burger"], 0.014, 0.012, "Mo-Su 10:30-23:30"), place(6, "Sweet Scoops", "dessert", ["Ice cream"], -0.003, -0.015, "Mo-Su 12:00-22:00"),
    place(7, "Harbor Fish House", "restaurant", ["Seafood"], 0.02, -0.01, "Mo-Su 16:00-22:00"), place(8, "Bella Notte", "restaurant", ["Italian"], -0.018, 0.016, "Tu-Su 17:00-22:00")] };
  return { events, lists, chores, meals, food };
}

/* ---------- the screens ---------- */
const UA = {
  ipad: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15",
  android: "Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  fire: "Mozilla/5.0 (Linux; Android 11; KFTRWI) AppleWebKit/537.36 (KHTML, like Gecko) Silk/130.4.1 like Chrome/130.0.6723.102 Safari/537.36",
  phone: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1",
  androidPhone: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
};
// viewports are what the browser leaves for the page (Safari's bars and the status bar taken off)
const T = (name, engine, w, h, ua, scale) => ({ name, engine, viewport: { width: w, height: h }, touch: true, ua, scale });
const SCREENS = [
  T("ipad-10-landscape", "webkit", 1180, 760, UA.ipad, 2), T("ipad-10-upright", "webkit", 820, 1120, UA.ipad, 2),
  T("ipad-mini-landscape", "webkit", 1133, 684, UA.ipad, 2), T("ipad-mini-upright", "webkit", 744, 1073, UA.ipad, 2),
  T("ipad-9th-landscape", "webkit", 1080, 750, UA.ipad, 2), T("ipad-9th-upright", "webkit", 810, 1020, UA.ipad, 2),
  T("ipad-pro13-landscape", "webkit", 1376, 972, UA.ipad, 2), T("ipad-pro13-upright", "webkit", 1032, 1316, UA.ipad, 2),
  T("fire7-landscape", "chromium", 1024, 552, UA.fire, 1), T("fire7-upright", "chromium", 600, 976, UA.fire, 1),
  T("fire-hd8-landscape", "chromium", 962, 553, UA.fire, 1.33), T("fire-hd8-upright", "chromium", 601, 914, UA.fire, 1.33),
  T("fire-hd10-landscape", "chromium", 1280, 752, UA.fire, 1.5), T("fire-hd10-upright", "chromium", 800, 1232, UA.fire, 1.5),
  T("android-tab-landscape", "chromium", 1280, 744, UA.android, 2), T("android-tab-upright", "chromium", 800, 1224, UA.android, 2),
  { name: "laptop-1280x720", engine: "chromium", viewport: { width: 1280, height: 633 }, touch: false },
  { name: "laptop-1366x768", engine: "chromium", viewport: { width: 1366, height: 657 }, touch: false },
  { name: "mac-1440x900", engine: "webkit", viewport: { width: 1440, height: 789 }, touch: false },
  { name: "pc-1920x1080", engine: "chromium", viewport: { width: 1920, height: 969 }, touch: false },
  { name: "pc-2560x1440", engine: "chromium", viewport: { width: 2560, height: 1329 }, touch: false }
].filter((s) => !ONLY || ONLY.test(s.name));

/* ---------- what's looked at on each page (runs in the page) ---------- */
function inspect() {
  const zoom = Number(document.body.style.zoom || 1) || 1;
  const sb = document.querySelector(".os-side-wrap") || document.querySelector(".os-tile");
  // do rects come back as seen (zoomed) or as laid out? measure it instead of guessing per engine
  const k = sb && sb.offsetWidth ? (Math.abs(sb.getBoundingClientRect().width / sb.offsetWidth - 1) < 0.02 ? zoom : 1) : 1;
  const vw = window.innerWidth, vh = window.innerHeight;
  const R = (e) => { const r = e.getBoundingClientRect(); return { l: r.left * k, t: r.top * k, r: r.right * k, b: r.bottom * k, w: r.width * k, h: r.height * k }; };
  const shown = (e) => { if (!e.getClientRects().length) return false; const s = getComputedStyle(e); if (s.visibility === "hidden" || Number(s.opacity) === 0) return false; for (let p = e; p && p !== document.body; p = p.parentElement) { const ps = getComputedStyle(p); if (ps.display === "none" || Number(ps.opacity) === 0) return false; } return true; };
  const name = (e) => { const t = (e.getAttribute("aria-label") || e.textContent || e.value || e.placeholder || "").replace(/\s+/g, " ").trim().slice(0, 40); const c = (typeof e.className === "string" ? e.className : "").split(" ")[0]; return `${e.tagName.toLowerCase()}${c ? "." + c : ""}${t ? ` "${t}"` : ""}`; };
  const scrollerOf = (e) => { for (let p = e.parentElement; p && p !== document.documentElement; p = p.parentElement) { const s = getComputedStyle(p); if (/(auto|scroll)/.test(s.overflowY + s.overflowX) && (p.scrollHeight > p.clientHeight + 2 || p.scrollWidth > p.clientWidth + 2)) return p; } return null; };
  const ownText = (e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
  const inSkip = (e) => !!e.closest(".okb, .os-sleep-cover, .opensky-reconnecting, .hd-ph, .os-frame, iframe, .wg-board, .ost-qr, svg");
  const all = [...document.body.querySelectorAll("*")].filter((e) => !inSkip(e) && shown(e));
  const texts = all.filter((e) => ownText(e) && !/^(SCRIPT|STYLE|NOSCRIPT|OPTION)$/.test(e.tagName));
  const controls = all.filter((e) => e.matches("button, a[href], input:not([type=hidden]), select, textarea, [role=button], .os-tile, [data-act], [data-v]"));
  const out = { zoom, k, sideways: document.documentElement.scrollWidth - vw, offscreen: [], clipped: [], broken: [], overlap: [], small: [], tiny: [] };
  // controls off the screen (and not in something that scrolls to them)
  const clippedOnPurpose = (e) => { const q = e.getBoundingClientRect(); for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) { const ps = getComputedStyle(p); if (/(hidden|clip|auto|scroll)/.test(ps.overflowX + ps.overflowY)) { const pr = p.getBoundingClientRect(); if (q.bottom > pr.bottom + 1 || q.top < pr.top - 1 || q.right > pr.right + 1 || q.left < pr.left - 1) return true; } } return false; };
  for (const e of controls) { const r = R(e); if (r.w < 2 || r.h < 2) continue; if ((r.r > vw + 2 || r.l < -2 || r.b > vh + 2 || r.t < -2) && !scrollerOf(e) && !clippedOnPurpose(e)) out.offscreen.push(name(e)); }
  // text cut off without "…" / a word broken in the middle
  for (const e of texts) {
    const s = getComputedStyle(e);
    if (e.scrollWidth > e.clientWidth + 2 && /(hidden|clip)/.test(s.overflowX) && s.textOverflow !== "ellipsis" && e.clientWidth > 0) out.clipped.push(name(e) + " (sideways)");
    if (e.scrollHeight > e.clientHeight + 3 && /(hidden|clip)/.test(s.overflowY) && !(s.webkitLineClamp && s.webkitLineClamp !== "none") && e.clientHeight > 0 && s.textOverflow !== "ellipsis") out.clipped.push(name(e) + " (cut at the bottom)");
    // a single word split over two lines: its text's line boxes vs the words in it
    if ((/anywhere|break-word/.test(s.overflowWrap) || s.wordBreak === "break-all") && !/auto/.test(s.hyphens || s.webkitHyphens || "")) {
      for (const n of e.childNodes) {
        if (n.nodeType !== 3) continue;
        const re = /\S+/g; let m;
        while ((m = re.exec(n.textContent))) { if (m[0].length < 4 || m[0].length > 18 || /[-–—\/]/.test(m[0])) continue; /* a word longer than any box, or one with a hyphen (it breaks there), may break */ const rg = document.createRange(); rg.setStart(n, m.index); rg.setEnd(n, m.index + m[0].length); const bb = rg.getBoundingClientRect(), lh = parseFloat(s.lineHeight) || parseFloat(s.fontSize) * 1.3; if (bb.height > lh * 1.6 && bb.width > 0) { out.broken.push(`${name(e)}: "${m[0]}"`); break; } }
      }
    }
    const fs = parseFloat(s.fontSize) * zoom; if (fs < 11 && e.textContent.trim().length > 1) out.tiny.push(`${name(e)} ${fs.toFixed(1)}px`);
  }
  // two things on top of each other: an intersection that the topmost element there belongs to one of them
  // only what can be seen: the topmost thing at its own middle is it (or inside it) — not what a popup covers
  const seen = (e) => { const q = e.getBoundingClientRect(); const t = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); return !!t && (e === t || e.contains(t) || t.contains(e)); };
  const clipBox = (e, r0) => { let { l, t, r, b } = r0; for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) { const ps = getComputedStyle(p); if (/(hidden|clip|auto|scroll)/.test(ps.overflowX + ps.overflowY)) { const q = R(p); l = Math.max(l, q.l); t = Math.max(t, q.t); r = Math.min(r, q.r); b = Math.min(b, q.b); } } return r > l && b > t ? { l, t, r, b, w: r - l, h: b - t } : { l: 0, t: 0, r: 0, b: 0, w: 0, h: 0 }; };
  const textBox = (e) => { let l = 1e9, t = 1e9, r = -1e9, b = -1e9; for (const n of e.childNodes) { if (n.nodeType !== 3 || !n.textContent.trim()) continue; const rg = document.createRange(); rg.selectNodeContents(n); for (const q of rg.getClientRects()) { if (q.width < 1) continue; l = Math.min(l, q.left); t = Math.min(t, q.top); r = Math.max(r, q.right); b = Math.max(b, q.bottom); } } if (!(r > l)) return R(e);
    // text cut off with "…" (or by a card around it) only shows inside the boxes that clip it
    for (let p = e; p && p !== document.body; p = p.parentElement) { const ps = getComputedStyle(p); if (/(hidden|clip|auto|scroll)/.test(ps.overflowX + ps.overflowY)) { const q = p.getBoundingClientRect(); l = Math.max(l, q.left); t = Math.max(t, q.top); r = Math.min(r, q.right); b = Math.min(b, q.bottom); } }
    return r > l && b > t ? { l: l * k, t: t * k, r: r * k, b: b * k, w: (r - l) * k, h: (b - t) * k } : { l: 0, t: 0, r: 0, b: 0, w: 0, h: 0 }; };
  const boxes = [...texts.filter((e) => !controls.some((c) => c.contains(e))).map((e) => ({ e, r: textBox(e) })), ...controls.map((e) => ({ e, r: clipBox(e, R(e)) }))].map((x) => x).filter((b) => b.r.w > 2 && b.r.h > 2 && b.r.r > 0 && b.r.b > 0 && b.r.l < vw && b.r.t < vh && seen(b.e));
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (a.e.contains(b.e) || b.e.contains(a.e)) continue;
    const w = Math.min(a.r.r, b.r.r) - Math.max(a.r.l, b.r.l), h = Math.min(a.r.b, b.r.b) - Math.max(a.r.t, b.r.t);
    if (w < 5 || h < 5) continue;
    if (out.overlap.length < 12) out.overlap.push(`${name(a.e)} × ${name(b.e)}`);
  }
  // finger-sized buttons on touchscreens
  if (matchMedia("(pointer: coarse)").matches) for (const e of controls) { const r = R(e); if (r.w < 2 || r.h < 2 || e.matches("input[type=range]")) continue; if (Math.min(r.w, r.h) < 36) out.small.push(`${name(e)} ${Math.round(r.w)}×${Math.round(r.h)}`); }
  for (const key of ["offscreen", "clipped", "broken", "overlap", "small", "tiny"]) out[key] = [...new Set(out[key])];
  return out;
}

/* ---------- the pages and popups ---------- */
const tile = (label) => (page) => page.evaluate((t) => { const x = [...document.querySelectorAll(".os-tile")].find((e) => e.textContent.trim() === t); if (x) x.click(); return !!x; }, label);
const clickText = (sel, re) => (page) => page.evaluate(([s, r]) => { const x = [...document.querySelectorAll(s)].find((e) => new RegExp(r).test(e.textContent.trim()) && e.offsetParent); if (x) x.click(); return !!x; }, [sel, re]);
const closePopups = (page) => page.evaluate(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); for (const s of [".ost-x", ".event-close-btn", ".osu-close", ".osu-later"]) document.querySelectorAll(s).forEach((b) => b.offsetParent && b.click()); });
const STATES = [
  { id: "home", go: (p) => p.evaluate(() => { const b = document.querySelector(".os-tile.os-page-home"); if (b) b.click(); return !!b; }), ready: ".hd-day" },
  { id: "calendar-month", go: tile("Calendar"), ready: ".cx3, .oc-month, .mm-calendar, [class*=month]" },
  { id: "calendar-agenda", go: clickText("button", "^Agenda$"), ready: null },
  { id: "add-event", go: clickText("button", "Add Event"), ready: null, popup: true },
  { id: "lists", go: tile("Lists"), ready: null },
  { id: "chores", go: tile("Chores"), ready: null },
  { id: "chores-edit", go: clickText("button", "^Edit"), ready: null, popup: true },
  { id: "meals", go: tile("Meals"), ready: null },
  { id: "food", go: tile("Food"), ready: null },
  { id: "word-game", go: tile("Word Game"), ready: ".wg-key" },
  { id: "timer", go: tile("Timer"), ready: null },
  { id: "settings", go: (p) => p.evaluate(() => { const b = document.querySelector(".os-tile.os-settings"); if (b) b.click(); return !!b; }), ready: ".ost-panel", popup: true },
  { id: "phone-card", go: (p) => p.evaluate(() => { const b = document.querySelector('.ost-btn[data-act="phone"]'); if (b) b.click(); return !!b; }), ready: ".osu-code", popup: true }
];

(async () => {
  /* the container with the family */
  try { docker("rm", "-f", NAME); } catch (e) { /* none */ }
  fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(DATA, { recursive: true });
  docker("run", "-d", "--name", NAME, "-p", `127.0.0.1:${PORT}:8080`, "-v", `${DATA}:/config`, "-e", `PUID=${process.getuid()}`, "-e", `PGID=${process.getgid()}`, IMAGE);
  await until(async () => (await http("/opensky-gate/welcome")).status === 200, 120, 1000);
  await http("/opensky-gate/welcome", { method: "POST", body: { family: "The Fernández-Whitakers", passcode: PASS, passcode2: PASS,
    place: { name: "Chicago, IL", latitude: 41.85, longitude: -87.65, country: "US", timezone: "America/Chicago" } } });
  await until(async () => (await http("/opensky-gate/health")).status === 200 && fs.existsSync(path.join(DATA, "opensky.json")), 120, 1000);
  await sleep(3000);
  const f = familyData();
  const cfg = JSON.parse(fs.readFileSync(path.join(DATA, "opensky.json"), "utf8"));
  cfg.profiles = PEOPLE.map(([name, color]) => ({ name, color }));
  cfg.pages = ["home", "calendar", "lists", "chores", "meals", "food", "wordgame", "timer"];
  cfg.calendar.sources = [{ name: "Family", type: "local", color: "blue", profiles: PEOPLE.map((p) => p[0]) }, { name: "Kids", type: "local", color: "teal", profiles: ["Alexandria", "Leo"] }, { name: "Parents", type: "local", color: "pink", profiles: ["Maria", "Daniel"] }];
  cfg.lists.lists = [{ name: "Groceries", color: "orange" }, { name: "To-Dos", color: "blue" }, { name: "Packing for the trip", color: "green" }];
  cfg.pickup = { trashDay: "thursday", preset: "" };
  fs.writeFileSync(path.join(DATA, "opensky.json"), JSON.stringify(cfg, null, 2));
  fs.writeFileSync(path.join(DATA, "local-calendar.json"), JSON.stringify({ version: 1, events: f.events }));
  fs.writeFileSync(path.join(DATA, "lists.json"), JSON.stringify({ version: 1, lists: f.lists }));
  fs.writeFileSync(path.join(DATA, "chores.json"), JSON.stringify(f.chores));
  fs.writeFileSync(path.join(DATA, "meals.json"), JSON.stringify(f.meals));
  fs.writeFileSync(path.join(DATA, "food-cache.json"), JSON.stringify(f.food));
  fs.writeFileSync(path.join(DATA, "food.json"), JSON.stringify({ favorites: { "n:lay1": true }, chosen: {}, notes: {} }));
  docker("exec", "-u", `${process.getuid()}:${process.getgid()}`, NAME, "opensky", "restart");
  await sleep(4000);
  await until(async () => (await http("/opensky-gate/health")).status === 200, 120, 1000);
  ok("the family's OpenSky is up (5 people, a busy week, 3 lists, chores, meals, places)", (await http("/opensky-gate/health")).status === 200);
  const cookie = async () => (await http("/opensky-gate/login", { method: "POST", body: { passcode: PASS } })).cookie.split("=");

  const B = {};
  for (const e of ["chromium", "webkit"]) B[e] = await pw[e].connect(WS, { timeout: 60000 });
  async function open(sc, extra = {}) {
    const ctx = await B[sc.engine].newContext({ viewport: sc.viewport, hasTouch: !!sc.touch, isMobile: false, deviceScaleFactor: sc.scale || 1, ...(sc.ua ? { userAgent: sc.ua } : {}), locale: "en-US", timezoneId: "America/Chicago", ...extra });
    const c = await cookie();
    await ctx.addCookies([{ name: c[0], value: c.slice(1).join("="), url: BASE }]);
    const page = await ctx.newPage(); const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(BASE + "/");
    await until(() => page.evaluate(() => !!document.querySelector(".hd-day") && document.querySelectorAll(".os-tile").length > 5), 60);
    await sleep(2500);
    await page.evaluate(() => { const b = document.querySelector(".osu-later"); if (b && b.offsetParent) b.click(); });
    await sleep(500);
    return { ctx, page, errors };
  }
  const shotDir = path.join(OUT, "shots"); fs.mkdirSync(shotDir, { recursive: true });

  /* 1. every page on every screen */
  for (const sc of SCREENS) {
    const s = await open(sc);
    const bad = {};
    for (const st of STATES) {
      if (!st.popup) await closePopups(s.page);
      await sleep(300);
      const went = await st.go(s.page);
      if (!went) { bad[st.id] = { missing: "couldn't open" }; continue; }
      if (st.ready) await until(() => s.page.evaluate((q) => !!document.querySelector(q), st.ready), 10);
      await sleep(st.id === "home" ? 2000 : 1800);   // pages fade and slide in
      await s.page.screenshot({ path: path.join(shotDir, `${sc.name}--${st.id}.png`) }).catch(() => {});
      const r = await s.page.evaluate(inspect);
      const problems = {};
      if (r.sideways > 1) problems.sideways = r.sideways;
      for (const key of ["offscreen", "clipped", "broken", "overlap", "small", "tiny"]) if (r[key].length) problems[key] = r[key];
      if (Object.keys(problems).length) { bad[st.id] = problems; findings.push({ screen: sc.name, state: st.id, ...problems }); }
      if (st.id === "phone-card" || st.id === "settings") await closePopups(s.page);
    }
    // the hard misses fail the run; finger sizes and small text are listed for a look (some are deliberate)
    const hard = Object.entries(bad).filter(([, p]) => p.missing || p.sideways || p.offscreen || p.clipped || p.broken || p.overlap);
    ok(`${sc.name}: all ${STATES.length} pages and popups fit — nothing sideways, off the screen, cut off, broken or overlapping`, !hard.length, Object.fromEntries(hard.map(([id, p]) => [id, { ...p, small: undefined, tiny: undefined }])));
    ok(`${sc.name}: no page errors`, !s.errors.length, s.errors.slice(0, 3));
    await s.ctx.close();
  }

  /* 2. turning a tablet round without a reload */
  if (!ONLY) for (const [engine, ua, w, h] of [["webkit", UA.ipad, 1180, 760], ["chromium", UA.fire, 1280, 752]]) {
    const s = await open({ engine, viewport: { width: w, height: h }, touch: true, ua, scale: 2 });
    const rows = [];
    for (const st of ["Home", "Word Game", "Calendar", "Lists"]) {
      await tile(st)(s.page); await sleep(900);
      await s.page.setViewportSize({ width: h + 60, height: w - 60 }); await sleep(1200);
      const up = await s.page.evaluate(inspect); const portrait = await s.page.evaluate(() => document.body.classList.contains("os-portrait"));
      await s.page.setViewportSize({ width: w, height: h }); await sleep(1200);
      const back = await s.page.evaluate(inspect); const land = await s.page.evaluate(() => !document.body.classList.contains("os-portrait"));
      rows.push({ st, portrait, land, sideways: [up.sideways, back.sideways], broken: [...up.broken, ...back.broken], overlap: [...up.overlap, ...back.overlap].slice(0, 4) });
    }
    ok(`turning a ${engine === "webkit" ? "iPad" : "Fire tablet"} round and back (no reload): the layout follows, nothing sideways, no broken labels`, rows.every((r) => r.portrait && r.land && r.sideways.every((x) => x <= 1) && !r.broken.length && !r.overlap.length), rows);
    await s.ctx.close();
  }

  /* 3. the dark look and German, on an iPad both ways */
  if (!ONLY) {
    const cfg2 = JSON.parse(fs.readFileSync(path.join(DATA, "opensky.json"), "utf8"));
    cfg2.look = { ...(cfg2.look || {}), theme: "dark" }; cfg2.locale.language = "de"; cfg2.locale.locale = "de-DE";
    fs.writeFileSync(path.join(DATA, "opensky.json"), JSON.stringify(cfg2, null, 2));
    docker("exec", "-u", `${process.getuid()}:${process.getgid()}`, NAME, "opensky", "restart");
    await sleep(4000); await until(async () => (await http("/opensky-gate/health")).status === 200, 120, 1000);
    for (const sc of [SCREENS.find((x) => x.name === "ipad-10-landscape"), SCREENS.find((x) => x.name === "ipad-10-upright"), SCREENS.find((x) => x.name === "fire-hd8-landscape")]) {
      const s = await open(sc, { locale: "de-DE" });
      const bad = {};
      const labels = await s.page.evaluate(() => [...document.querySelectorAll(".os-tile")].map((t) => t.textContent.trim()));
      for (const lbl of labels.filter((l) => l && !/^(Schlafen|Einstellungen|Sleep|Settings)$/.test(l))) {
        await closePopups(s.page); await tile(lbl)(s.page); await sleep(1300);
        await s.page.screenshot({ path: path.join(shotDir, `de-dark--${sc.name}--${lbl.replace(/\W+/g, "_")}.png`) }).catch(() => {});
        const r = await s.page.evaluate(inspect);
        const p = {}; if (r.sideways > 1) p.sideways = r.sideways; for (const key of ["offscreen", "clipped", "broken", "overlap"]) if (r[key].length) p[key] = r[key];
        if (Object.keys(p).length) { bad[lbl] = p; findings.push({ screen: `de-dark ${sc.name}`, state: lbl, ...p }); }
      }
      const dark = await s.page.evaluate(() => document.body.classList.contains("os-dark"));
      ok(`dark look + German on ${sc.name}: every page fits (German has the longest words)`, dark && !Object.keys(bad).length, { dark, bad });
      ok(`dark look + German on ${sc.name}: no page errors`, !s.errors.length, s.errors.slice(0, 3));
      await s.ctx.close();
    }
  }

  /* 4. phone setup on phones (there a phone is the target) */
  if (!ONLY) {
    const scr = await open(SCREENS.find((x) => x.name === "ipad-10-landscape") || SCREENS[0]);
    await scr.page.evaluate(() => document.querySelector(".os-tile.os-settings").click()); await sleep(1200);
    await scr.page.evaluate(() => document.querySelector('.ost-btn[data-act="phone"]').click());
    const code = await until(() => scr.page.evaluate(() => { const c = document.querySelector(".osu-code"); return c && c.textContent.trim().length === 6 ? c.textContent.trim() : null; }), 20);
    for (const [name, engine, w, h, ua, scale] of [["iphone-se", "webkit", 375, 553, UA.phone, 2], ["iphone-15", "webkit", 393, 659, UA.phone, 3], ["iphone-15-pro-max", "webkit", 430, 739, UA.phone, 3], ["pixel-8", "chromium", 412, 839, UA.androidPhone, 2.6]]) {
      const ctx = await B[engine].newContext({ viewport: { width: w, height: h }, isMobile: engine !== "webkit" ? true : true, hasTouch: true, userAgent: ua, deviceScaleFactor: scale, locale: "de-DE" });
      const pp = await ctx.newPage(); const errors = []; pp.on("pageerror", (e) => errors.push(e.message));
      await pp.goto(`${BASE}/setup/`);
      await pp.waitForSelector(".code-input", { timeout: 20000 });
      await pp.fill(".code-input", code || "");
      const inside = await until(() => pp.evaluate(() => !document.querySelector(".code-input") && document.querySelectorAll("section, .card").length > 3), 25);
      await sleep(1500);
      await pp.screenshot({ path: path.join(shotDir, `phone--${name}.png`), fullPage: true }).catch(() => {});
      const r = await pp.evaluate(() => {
        const vw = window.innerWidth;
        const shown = (e) => e.getClientRects().length && getComputedStyle(e).visibility !== "hidden";
        const name = (e) => `${e.tagName.toLowerCase()}${typeof e.className === "string" && e.className ? "." + e.className.split(" ")[0] : ""} "${(e.textContent || e.value || e.placeholder || "").replace(/\s+/g, " ").trim().slice(0, 30)}"`;
        const all = [...document.body.querySelectorAll("*")].filter(shown);
        const wide = all.filter((e) => { const r = e.getBoundingClientRect(); if (r.width < 2) return false; for (let p = e.parentElement; p; p = p.parentElement) { const s = getComputedStyle(p); if (/(auto|scroll|hidden)/.test(s.overflowX)) return false; } return r.right > vw + 1 || r.left < -1; }).map(name);
        const small = all.filter((e) => e.matches("button, a[href], input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, [role=button]")).filter((e) => { const r = e.getBoundingClientRect(); return r.width > 1 && Math.min(r.width, r.height) < 32; }).map((e) => { const r = e.getBoundingClientRect(); return `${name(e)} ${Math.round(r.width)}×${Math.round(r.height)}`; });
        const tiny = all.filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 1) && parseFloat(getComputedStyle(e).fontSize) < 12).map(name);
        const inputs = [...document.querySelectorAll("input:not([type=color]):not([type=checkbox]):not([type=radio]):not([type=range]), select, textarea")].filter(shown).filter((e) => parseFloat(getComputedStyle(e).fontSize) < 16).map(name);   // iOS zooms the page in on a field under 16px
        return { sideways: document.documentElement.scrollWidth - vw, wide: [...new Set(wide)].slice(0, 10), small: [...new Set(small)].slice(0, 15), tiny: [...new Set(tiny)].slice(0, 10), zoomingInputs: [...new Set(inputs)].slice(0, 10) };
      });
      if (r.small.length || r.tiny.length || r.zoomingInputs.length) findings.push({ screen: name, state: "phone setup", small: r.small, tiny: r.tiny, zoomingInputs: r.zoomingInputs });
      ok(`phone setup on ${name} (${w}×${h}, German): pairs, nothing wider than the phone, no field that makes iOS zoom in`, !!inside && r.sideways <= 1 && !r.wide.length && !r.zoomingInputs.length && !errors.length, { inside: !!inside, ...r, errors: errors.slice(0, 2) });
      await ctx.close();
    }
    await scr.ctx.close();
  }

  fs.writeFileSync(path.join(OUT, "findings.json"), JSON.stringify(findings, null, 1));
  for (const b of Object.values(B)) await b.close().catch(() => {});
  try { docker("rm", "-f", NAME); } catch (e) { /* gone */ }
  console.log(`findings (incl. finger sizes and small text, for a look): ${findings.length} → ${path.join(OUT, "findings.json")}`);
  console.log(`SUMMARY pass=${pass} fail=${fail}`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); try { docker("rm", "-f", NAME); } catch (x) { /* gone */ } console.log(`SUMMARY pass=${pass} fail=${fail + 1}`); process.exit(1); });
