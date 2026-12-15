/* OpenSky Food (server side): places to eat near home, for the Food page.
 *   provider "osm" (default; free, no key): OpenStreetMap via the Overpass API — restaurants, cafés, fast food, bars,
 *     ice cream, with cuisine, takeout / delivery, phone, website and opening hours where people have added them.
 *   provider "google": Google Places (New) Nearby Search with the family's own key (secrets.json → food.google.apiKey):
 *     ratings, price level and hours too. A 3×3 grid of searches (Google returns at most 20 places a search).
 * The list is cached on the Pi (food-cache.json, refreshed every 30 days, or when home / radius / provider change) and
 * the family's own bits are kept in food.json (favorites, "We chose this!", notes; in backups).
 * Place: { id, name, kind, cuisine: [], lat, lon, km, minutes, address, phone, website, takeout, delivery, dineIn,
 *          hours (lib/client/opening-hours.js week | null), rating, ratings, price (1–4 | null) }
 */
const fs = require("fs");
const path = require("path");
const Hours = require("./client/opening-hours.js");

const MM_ROOT = global.root_path || process.cwd();
const SETTINGS = process.env.OPENSKY_SETTINGS || path.join(MM_ROOT, "config", "opensky.json");
const CACHE = () => process.env.OPENSKY_FOOD_CACHE || path.join(path.dirname(SETTINGS), "food-cache.json");
const FAMILY = () => process.env.OPENSKY_FOOD || path.join(path.dirname(SETTINGS), "food.json");
// public Overpass servers (OpenStreetMap), tried in turn when one is busy or down; OPENSKY_OVERPASS_URL (comma-separated) replaces them
const OVERPASS = () => (process.env.OPENSKY_OVERPASS_URL || "https://overpass-api.de/api/interpreter,https://overpass.private.coffee/api/interpreter,https://overpass.kumi.systems/api/interpreter").split(",").map((u) => u.trim()).filter(Boolean);
/** An error the screen can explain: code "busy" (the service is overloaded / down: try later), "offline" (no internet),
 *  "setup" (something to fill in on the phone setup page) or "other". */
const CODES = ["busy", "offline", "setup", "other"];
function fail(code, message) { const e = new Error(message); e.code = code; return e; }
const NET_DOWN = /ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH/;
/** fetch, with network failures turned into "offline" / "busy" errors */
async function get(u, o, who) {
  try { return await fetch(u, o); } catch (e) {
    const c = String((e.cause && (e.cause.code || e.cause.message)) || e.message || "");
    if (NET_DOWN.test(c)) throw fail("offline", "No internet connection");
    throw fail("busy", e.name === "TimeoutError" ? `${who} took too long to answer` : `Couldn't reach ${who}`);
  }
}
const PLACES = () => process.env.OPENSKY_PLACES_URL || "https://places.googleapis.com/v1/places:searchNearby";
const MAX_AGE_DAYS = 30, MAX_PLACES = 600;

const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return d; } };
function writeJson(f, data) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(`${f}.tmp`, JSON.stringify(data)); fs.renameSync(`${f}.tmp`, f); }
const text = (v, max = 120) => String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const url = (v) => { const s = text(v, 300); if (!s) return ""; const u = /^https?:\/\//i.test(s) ? s : `https://${s}`; try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : ""; } catch (e) { return ""; } };

function km(lat1, lon1, lat2, lon2) {
  const r = (x) => (x * Math.PI) / 180, R = 6371;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lon2 - lon1) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
// a rough drive: roads wind (×1.35) at about 40 km/h in town, plus getting going
const minutes = (k) => Math.max(1, Math.round(k * 1.35 / 40 * 60 + 2));

const CUISINE_WORDS = { regional: null, local: null, american: "American", coffee_shop: "Coffee", ice_cream: "Ice cream", fish_and_chips: "Fish & chips", sandwich: "Sandwiches", burger: "Burgers", donut: "Donuts", bagel: "Bagels", breakfast: "Breakfast", chicken: "Chicken", steak_house: "Steakhouse" };
const cuisineName = (c) => { const k = String(c).trim().toLowerCase(); if (k in CUISINE_WORDS) return CUISINE_WORDS[k]; return k ? k.replace(/_/g, " ").replace(/^\w/, (x) => x.toUpperCase()) : null; };

/* ---------------- OpenStreetMap (Overpass) ---------------- */
const OSM_KIND = { restaurant: "restaurant", fast_food: "fast", food_court: "fast", cafe: "cafe", bar: "bar", pub: "bar", biergarten: "bar", ice_cream: "dessert" };
function fromOsm(el, home) {
  const t = el.tags || {};
  const lat = el.lat != null ? el.lat : el.center && el.center.lat, lon = el.lon != null ? el.lon : el.center && el.center.lon;
  if (!t.name || lat == null || lon == null || !OSM_KIND[t.amenity]) return null;
  const k = km(home.lat, home.lon, lat, lon);
  const yes = (v) => (v == null ? null : /^(yes|only)$/i.test(v) ? true : /^no$/i.test(v) ? false : null);
  const street = [t["addr:housenumber"], t["addr:street"]].filter(Boolean).join(" ");
  return {
    id: `osm:${el.type}/${el.id}`, name: text(t.name, 80), kind: OSM_KIND[t.amenity],
    cuisine: [...new Set(String(t.cuisine || "").split(/[;,]/).map(cuisineName).filter(Boolean))].slice(0, 4),
    lat, lon, km: Math.round(k * 10) / 10, minutes: minutes(k),
    address: text([street, t["addr:city"]].filter(Boolean).join(", "), 120),
    phone: text(t.phone || t["contact:phone"], 40), website: url(t.website || t["contact:website"]),
    takeout: yes(t.takeaway), delivery: yes(t.delivery), dineIn: t.takeaway === "only" ? false : null,
    hours: Hours.fromOsm(t.opening_hours), hoursText: text(t.opening_hours, 200), rating: null, ratings: null, price: null
  };
}

async function fetchOsm(home, radiusKm) {
  const r = Math.round(radiusKm * 1000);
  const q = `[out:json][timeout:60];nwr["amenity"~"^(restaurant|fast_food|food_court|cafe|bar|pub|biergarten|ice_cream)$"]["name"](around:${r},${home.lat},${home.lon});out center tags ${MAX_PLACES};`;
  let last = null;
  for (const server of OVERPASS()) {   // a busy server → the next one
    try {
      const res = await get(server, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "OpenSky family calendar (github.com/CosmoJM/OpenSky)" },
        body: `data=${encodeURIComponent(q)}`, signal: AbortSignal.timeout(75000) }, "OpenStreetMap");
      if (res.status === 429 || res.status >= 500) throw fail("busy", `OpenStreetMap is busy (${res.status})`);
      if (!res.ok) throw fail("other", `OpenStreetMap answered ${res.status}`);
      let j; try { j = await res.json(); } catch (e) { throw fail("busy", "OpenStreetMap sent an incomplete answer"); }
      if (/runtime error|timed out|out of memory/i.test(String(j.remark || ""))) throw fail("busy", "OpenStreetMap is busy");   // a query cut short by load
      return (Array.isArray(j.elements) ? j.elements : []).map((e) => fromOsm(e, home)).filter(Boolean);
    } catch (e) {
      last = CODES.includes(e.code) ? e : fail("other", e.message);
      if (last.code === "offline") break;   // no point trying the others
    }
  }
  throw last;
}

/* ---------------- Google Places (New) ---------------- */
// Google's type → our kind. Checked against real answers: "pastry_shop", "coffee_shop", "irish_pub", "brewery",
// "oyster_bar_restaurant" (a restaurant, not a bar), and places whose main type isn't food ("live_music_venue").
const ONE_KIND = (t) => (/^(fast_food|hamburger|sandwich|hot_dog|chicken_wings|meal_takeaway|pizza_delivery)/.test(t) ? "fast"
  : /^(ice_cream|dessert|bakery|pastry|cake|donut|confectionery|chocolate|candy|frozen_yogurt|juice)/.test(t) ? "dessert"
  : /^(cafe|coffee|tea_house|cafeteria)/.test(t) ? "cafe"
  : /_restaurant$|^restaurant$|^diner$|^steak_house$|^food_court$/.test(t) ? "restaurant"
  : /^(bar|pub|wine_bar|cocktail_bar|irish_pub|sports_bar|beer|brewery|brewpub|winery|night_club|lounge)/.test(t) || /_pub$|_bar$/.test(t) ? "bar" : null);
const G_KIND = (primary, types = []) => ONE_KIND(String(primary || "")) || [...types].map(String).map(ONE_KIND).find(Boolean) || "restaurant";
const PRICE = { PRICE_LEVEL_FREE: 1, PRICE_LEVEL_INEXPENSIVE: 1, PRICE_LEVEL_MODERATE: 2, PRICE_LEVEL_EXPENSIVE: 3, PRICE_LEVEL_VERY_EXPENSIVE: 4 };
function fromGoogle(p, home) {
  if (!p || !p.id || !p.displayName || !p.location) return null;
  const type = p.primaryType || (p.types || [])[0] || "restaurant", types = Array.isArray(p.types) ? p.types : [];
  const k = km(home.lat, home.lon, p.location.latitude, p.location.longitude);
  // cuisine: the main type first ("italian_restaurant"), then other specific ones; not the broad or not-a-cuisine ones
  const NOT = /^(fast_food|restaurant|fine_dining|family|european|asian|brunch|breakfast|buffet|dessert|bar_and_grill|oyster_bar|hamburger|sandwich)_restaurant$/;
  const cuisine = [...new Set([type, ...types].filter((t) => /_restaurant$/.test(t) && !NOT.test(t)).map((t) => cuisineName(t.replace(/_restaurant$/, ""))))].slice(0, 2);
  return {
    id: `g:${text(p.id, 200)}`, name: text(p.displayName.text, 80), kind: G_KIND(type, types), cuisine: cuisine.filter(Boolean),
    lat: p.location.latitude, lon: p.location.longitude, km: Math.round(k * 10) / 10, minutes: minutes(k),
    address: text(p.formattedAddress, 120), phone: text(p.nationalPhoneNumber, 40), website: url(p.websiteUri),
    takeout: typeof p.takeout === "boolean" ? p.takeout : null, delivery: typeof p.delivery === "boolean" ? p.delivery : null, dineIn: typeof p.dineIn === "boolean" ? p.dineIn : null,
    hours: Hours.fromGoogle(p.regularOpeningHours && p.regularOpeningHours.periods), hoursText: "",
    rating: Number.isFinite(p.rating) ? p.rating : null, ratings: Number.isFinite(p.userRatingCount) ? p.userRatingCount : null, price: PRICE[p.priceLevel] || null
  };
}

async function fetchGoogle(home, radiusKm, key) {
  if (!key) throw fail("setup", "Add a Google Places API key (phone setup → Food), or use OpenStreetMap");
  const fields = ["id", "displayName", "primaryType", "types", "location", "formattedAddress", "nationalPhoneNumber", "websiteUri", "regularOpeningHours", "rating", "userRatingCount", "priceLevel", "takeout", "delivery", "dineIn"].map((f) => `places.${f}`).join(",");
  // a 3×3 grid of circles covering the area
  const step = radiusKm / 1.5, dLat = step / 111, dLon = step / (111 * Math.cos((home.lat * Math.PI) / 180));
  const seen = new Map();
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
    const res = await get(PLACES(), { method: "POST", signal: AbortSignal.timeout(30000),
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": fields },
      body: JSON.stringify({ includedTypes: ["restaurant", "cafe", "bar", "meal_takeaway", "ice_cream_shop", "bakery"], maxResultCount: 20,
        locationRestriction: { circle: { center: { latitude: home.lat + i * dLat, longitude: home.lon + j * dLon }, radius: Math.min(50000, Math.round(step * 1000 * 0.75)) } } }) }, "Google Places");
    if (res.status === 400 || res.status === 403) { let m = ""; try { m = (await res.json()).error.message; } catch (e) { /* ignore */ } throw fail("setup", `Google refused the key${m ? `: ${text(m, 120)}` : ""}`); }
    if (res.status === 429 || res.status >= 500) throw fail("busy", `Google Places is busy (${res.status})`);
    if (!res.ok) throw fail("other", `Google Places answered ${res.status}`);
    const j2 = await res.json();
    for (const p of j2.places || []) { const x = fromGoogle(p, home); if (x && x.km <= radiusKm * 1.05) seen.set(x.id, x); }
  }
  return [...seen.values()];
}

/* ---------------- cache + the family's own ---------------- */
function cached() { return readJson(CACHE(), null); }

/** The places: from the cache, or fetched when it's old or home / radius / provider changed (force = now). */
async function places(opts, force = false) {
  const home = { lat: Number(opts.lat), lon: Number(opts.lon) };
  if (!Number.isFinite(home.lat) || !Number.isFinite(home.lon)) throw fail("setup", "Set your town first (phone setup → Family)");
  const radiusKm = Math.max(1, Math.min(40, Number(opts.radiusKm) || 8));
  const provider = opts.provider === "google" ? "google" : "osm";
  const c = cached();
  const same = c && c.provider === provider && c.radiusKm === radiusKm && Math.abs(c.home.lat - home.lat) < 0.001 && Math.abs(c.home.lon - home.lon) < 0.001;
  if (same && !force && Date.now() - Date.parse(c.fetchedAt) < MAX_AGE_DAYS * 864e5) return c;
  try {
    const list = provider === "google" ? await fetchGoogle(home, radiusKm, opts.apiKey) : await fetchOsm(home, radiusKm);
    const out = { provider, home, radiusKm, fetchedAt: new Date().toISOString(), places: list.sort((a, b) => a.km - b.km).slice(0, MAX_PLACES) };
    writeJson(CACHE(), out);
    return out;
  } catch (e) {
    if (same) return { ...c, error: e.message, errorCode: CODES.includes(e.code) ? e.code : "other" };   // keep what we had
    throw e;
  }
}

function family() {
  const f = readJson(FAMILY(), {});
  return { favorites: f.favorites && typeof f.favorites === "object" ? f.favorites : {}, chosen: f.chosen && typeof f.chosen === "object" ? f.chosen : {}, notes: f.notes && typeof f.notes === "object" ? f.notes : {} };
}
const okId = (id) => { const s = String(id || ""); if (!/^(osm|g):[\w/:.-]{1,200}$/.test(s)) throw new Error("Bad place"); return s; };
function favorite(id, on) { const f = family(); id = okId(id); if (on) f.favorites[id] = true; else delete f.favorites[id]; writeJson(FAMILY(), f); return f; }
/** "We chose this!": today's date added once (a tally, and when it was last chosen) */
function chose(id, day) {
  const f = family(); id = okId(id);
  const d = /^\d{4}-\d\d-\d\d$/.test(day) ? day : new Date().toISOString().slice(0, 10);
  const list = Array.isArray(f.chosen[id]) ? f.chosen[id] : [];
  if (!list.includes(d)) list.push(d);
  f.chosen[id] = list.slice(-200);
  writeJson(FAMILY(), f);
  return f;
}
function unchose(id, day) { const f = family(); id = okId(id); f.chosen[id] = (f.chosen[id] || []).filter((x) => x !== day); if (!f.chosen[id].length) delete f.chosen[id]; writeJson(FAMILY(), f); return f; }
function note(id, value) { const f = family(); id = okId(id); const t = text(value, 300); if (t) f.notes[id] = t; else delete f.notes[id]; writeJson(FAMILY(), f); return f; }

module.exports = { CODES, places, cached, family, favorite, chose, unchose, note, km, minutes, fromOsm, fromGoogle, files: { cache: CACHE, family: FAMILY } };
