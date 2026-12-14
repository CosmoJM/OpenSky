// REAL Google Places check for the Food page (not part of test-all; costs a few Places requests on the key's account):
//   OPENSKY_TEST_GOOGLE_KEY=<key> node tools/real/food-google-check.js [lat lon radiusKm]
// (the key comes from the environment so it isn't in the command line or any file; default place: central Boston)
// Fetches the places the way the screen does (lib/food.js, provider "google": a 3×3 grid of Nearby searches), then
// checks what came back is usable: names, kinds, distances, ratings, price, phone/website, opening hours read by
// lib/client/opening-hours.js. The cache goes to a temporary folder that is deleted at the end.
const fs = require("fs"), os = require("os"), path = require("path");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-food-real-"));
process.env.OPENSKY_FOOD_CACHE = path.join(dir, "food-cache.json");
process.env.OPENSKY_FOOD = path.join(dir, "food.json");
const F = require("../../lib/food.js");
const Hours = require("../../lib/client/opening-hours.js");
const [lat = 42.3601, lon = -71.0589, radiusKm = 3] = process.argv.slice(2).map(Number);
const key = process.env.OPENSKY_TEST_GOOGLE_KEY;
const step = (k, v, i = "") => { console.log(`${v ? "PASS" : "FAIL"}  ${k} ${i}`); if (!v) process.exitCode = 1; };
const pct = (n, d) => (d ? Math.round((100 * n) / d) : 0);

(async () => {
  try {
    if (!key) throw new Error("set OPENSKY_TEST_GOOGLE_KEY");
    const t0 = Date.now();
    const r = await F.places({ provider: "google", lat, lon, radiusKm, apiKey: key }, true);
    const P = r.places, n = P.length;
    console.log(`  ${n} places in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    step("Google answered with places (more than one search's 20: the grid works)", n > 20, `(${n})`);
    step("every place has an id, a name and a distance inside the radius", P.every((p) => p.id.startsWith("g:") && p.name && p.km <= radiusKm * 1.05));
    step("no duplicates across the grid", new Set(P.map((p) => p.id)).size === n);
    const kinds = {}; P.forEach((p) => { kinds[p.kind] = (kinds[p.kind] || 0) + 1; });
    console.log("  kinds:", JSON.stringify(kinds));
    step("several kinds (restaurants plus cafés / bars / takeout…)", Object.keys(kinds).length >= 2);
    const withHours = P.filter((p) => p.hours), rated = P.filter((p) => p.rating != null), priced = P.filter((p) => p.price), phone = P.filter((p) => p.phone), web = P.filter((p) => p.website), cuisine = P.filter((p) => p.cuisine.length);
    console.log(`  hours ${pct(withHours.length, n)}% · rating ${pct(rated.length, n)}% · price ${pct(priced.length, n)}% · phone ${pct(phone.length, n)}% · website ${pct(web.length, n)}% · cuisine ${pct(cuisine.length, n)}%`);
    step("most places have opening hours (read from Google's periods)", withHours.length >= n * 0.6);
    step("ratings come through (0–5, with a count)", rated.length >= n * 0.6 && rated.every((p) => p.rating >= 0 && p.rating <= 5 && p.ratings >= 0));
    step("websites are plain http(s) links", web.every((p) => /^https?:\/\//.test(p.website)));
    const now = new Date();
    let open = 0, bad = 0;
    for (const p of withHours) { try { if (Hours.isOpen(p.hours, now)) open++; Hours.closesIn(p.hours, now); Hours.opensNext(p.hours, now); Hours.dayText(p.hours, now.getDay()); } catch (e) { bad++; } }
    step("every place's hours can say open / closed now", bad === 0, `(${open} open now of ${withHours.length})`);
    console.log("  nearest:", P.slice(0, 5).map((p) => `${p.name} (${p.kind}, ${p.km} km${p.rating != null ? `, ${p.rating}★` : ""}${p.price ? `, ${p.price}` : ""})`).join("; "));
    const again = await F.places({ provider: "google", lat, lon, radiusKm, apiKey: key });
    step("asked again: from the cache (no new Google requests)", again.fetchedAt === r.fetchedAt);
  } catch (err) {
    step(`stopped: ${err.message}`, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
})();
