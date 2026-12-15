// Unit test for lib/food.js against fake OpenStreetMap (Overpass) and Google Places servers. Run: node tools/test-food.js
const os = require("os"), path = require("path"), fs = require("fs"), http = require("http");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-food-"));
let osmCalls = 0, googleCalls = 0, osmStatus = 200, lastKey = null, lastQuery = "";
const HOME = { lat: 41.6362, lon: -70.9342 };
const off = (dLatKm, dLonKm) => ({ lat: HOME.lat + dLatKm / 111, lon: HOME.lon + dLonKm / (111 * Math.cos(HOME.lat * Math.PI / 180)) });
const fake = http.createServer((req, res) => {
  let raw = ""; req.on("data", (c) => { raw += c; });
  req.on("end", () => {
    if (req.url === "/osm-down") { res.writeHead(502); return res.end("<html>502 Bad Gateway</html>"); }   // a public server that's down
    if (req.url.startsWith("/osm")) {
      osmCalls++; lastQuery = decodeURIComponent(raw.replace(/^data=/, ""));
      if (osmStatus !== 200) { res.writeHead(osmStatus); return res.end(); }
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ elements: [
        { type: "node", id: 1, ...off(1, 0), tags: { amenity: "restaurant", name: "Tony's Pizza", cuisine: "pizza;italian", takeaway: "yes", delivery: "no", opening_hours: "Mo-Su 11:00-22:00", phone: "+1 508 555 0100", website: "tonys.example", "addr:housenumber": "12", "addr:street": "Main St", "addr:city": "Town" } },
        { type: "way", id: 2, center: off(0.3, 0.3), tags: { amenity: "cafe", name: "Corner Café", cuisine: "coffee_shop", opening_hours: "Jan-Mar Mo-Fr 08:00-17:00" } },
        { type: "node", id: 3, ...off(3, 3), tags: { amenity: "pub", name: "The Anchor", website: "javascript:alert(1)" } },
        { type: "node", id: 4, ...off(0.1, 0), tags: { amenity: "restaurant" } },                     // no name → skipped
        { type: "node", id: 5, ...off(0.2, 0), tags: { amenity: "bank", name: "Bank" } },             // not food → skipped
        { type: "node", id: 6, ...off(2, -1), tags: { amenity: "fast_food", name: "Burger <b>Barn</b>\u0007", takeaway: "only", cuisine: "burger" } }
      ] }));
    }
    if (req.url.startsWith("/places")) {
      googleCalls++; lastKey = req.headers["x-goog-api-key"];
      if (lastKey === "bad") { res.writeHead(403, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ error: { message: "API key not valid" } })); }
      const b = JSON.parse(raw), c = b.locationRestriction.circle.center;
      res.writeHead(200, { "Content-Type": "application/json" });
      // every search returns the same two places (the grid overlaps) + one only this cell sees
      return res.end(JSON.stringify({ places: [
        { id: "AAA", displayName: { text: "Taqueria Sol" }, primaryType: "mexican_restaurant", location: { latitude: off(1, 1).lat, longitude: off(1, 1).lon }, rating: 4.6, userRatingCount: 321, priceLevel: "PRICE_LEVEL_INEXPENSIVE", takeout: true, delivery: true, dineIn: true,
          regularOpeningHours: { periods: [{ open: { day: 5, hour: 17, minute: 0 }, close: { day: 6, hour: 1, minute: 0 } }] } },
        { id: "BBB", displayName: { text: "Bean There" }, primaryType: "coffee_shop", location: { latitude: off(0.5, 0).lat, longitude: off(0.5, 0).lon } },
        { id: `C${c.latitude.toFixed(4)}`, displayName: { text: "Far Away Diner" }, primaryType: "diner", location: { latitude: c.latitude, longitude: c.longitude } }
      ] }));
    }
    res.writeHead(404); res.end();
  });
});

(async () => {
  await new Promise((r) => fake.listen(0, "127.0.0.1", r));
  const port = fake.address().port;
  Object.assign(process.env, { OPENSKY_FOOD_CACHE: path.join(dir, "food-cache.json"), OPENSKY_FOOD: path.join(dir, "food.json"), OPENSKY_OVERPASS_URL: `http://127.0.0.1:${port}/osm`, OPENSKY_PLACES_URL: `http://127.0.0.1:${port}/places` });
  const F = require("../lib/food.js");
  let pass = 0, fail = 0; const ok = (k, v, i = "") => { v ? pass++ : fail++; console.log(`${v ? "PASS" : "FAIL"}  ${k} ${typeof i === "string" ? i : JSON.stringify(i)}`); };
  const rejects = async (p, re) => { try { await p; return false; } catch (e) { return re.test(e.message); } };

  let r = await F.places({ provider: "osm", ...HOME, radiusKm: 5 });
  const by = (n) => r.places.find((p) => p.name === n);
  ok("1 OSM: food places only, with names; nearest first", JSON.stringify(r.places.map((p) => p.name)) === '["Corner Café","Tony\'s Pizza","Burger <b>Barn</b>","The Anchor"]', r.places.map((p) => p.name));
  ok("2 the query asks around home within the radius", /around:5000,41\.6362,-70\.9342/.test(lastQuery));
  const t = by("Tony's Pizza");
  ok("3 a place: kind, cuisines, distance + rough drive, address, phone, website (https added), takeout / delivery, hours",
    t.kind === "restaurant" && JSON.stringify(t.cuisine) === '["Pizza","Italian"]' && t.km === 1 && t.minutes >= 3 && t.minutes <= 5 && t.address === "12 Main St, Town" && t.phone === "+1 508 555 0100" && t.website === "https://tonys.example/" && t.takeout === true && t.delivery === false && t.hours[1][0][1] === 1320, t);
  ok("4 hours it can't read → null (the text kept)", by("Corner Café").hours === null && /Jan-Mar/.test(by("Corner Café").hoursText) && by("Corner Café").cuisine[0] === "Coffee");
  ok("5 a website that isn't http(s) is dropped; control characters removed (the page shows text, not HTML)", by("The Anchor").website === "" && by("The Anchor").kind === "bar" && by("Burger <b>Barn</b>").name === "Burger <b>Barn</b>");
  ok("6 takeaway=only → takeout, no dine-in; fast food", by("Burger <b>Barn</b>").kind === "fast" && by("Burger <b>Barn</b>").takeout === true && by("Burger <b>Barn</b>").dineIn === false);

  const calls = osmCalls;
  r = await F.places({ provider: "osm", ...HOME, radiusKm: 5 });
  ok("7 cached: no new request within 30 days", osmCalls === calls && r.places.length === 4);
  await F.places({ provider: "osm", ...HOME, radiusKm: 8 });
  ok("8 a new radius fetches again", osmCalls === calls + 1);
  osmStatus = 504;
  r = await F.places({ provider: "osm", ...HOME, radiusKm: 8 }, true);
  ok("9 OpenStreetMap busy: the cached list stays, with a message", r.places.length === 4 && /busy/.test(r.error), r.error);
  ok("10 busy and nothing cached for that area → the error", await rejects(F.places({ provider: "osm", lat: 10, lon: 10, radiusKm: 8 }), /busy/));
  osmStatus = 200;
  ok("11 no home → says to set the town", await rejects(F.places({ provider: "osm", radiusKm: 5 }), /town/));

  ok("12 Google without a key → says how", await rejects(F.places({ provider: "google", ...HOME, radiusKm: 6 }), /API key/));
  ok("13 Google: a refused key → a clear message", await rejects(F.places({ provider: "google", ...HOME, radiusKm: 6, apiKey: "bad" }), /refused the key: API key not valid/));
  googleCalls = 0;
  r = await F.places({ provider: "google", ...HOME, radiusKm: 6, apiKey: "k-123" });
  const sol = r.places.find((p) => p.name === "Taqueria Sol");
  ok("14 Google: a 3×3 grid of searches, places merged (no repeats), the key sent as a header", googleCalls === 9 && r.places.filter((p) => p.name === "Taqueria Sol").length === 1 && lastKey === "k-123", { googleCalls, n: r.places.length });
  ok("15 Google place: cuisine from its type, rating, price, takeout / delivery, hours past midnight", JSON.stringify(sol.cuisine) === '["Mexican"]' && sol.rating === 4.6 && sol.ratings === 321 && sol.price === 1 && sol.delivery === true && sol.hours[5][0][1] === 1500 && r.places.find((p) => p.name === "Bean There").kind === "cafe", sol);
  ok("16 places outside the radius are left out", r.places.every((p) => p.km <= 6.3));

  F.favorite("osm:node/1", true); F.chose("osm:node/1", "2026-12-10"); F.chose("osm:node/1", "2026-12-10"); F.chose("osm:node/1", "2026-12-12"); F.note("osm:node/1", "  Ask for the  corner booth ");
  let f = F.family();
  ok("17 favorites, 'We chose this!' (once a day), notes", f.favorites["osm:node/1"] === true && JSON.stringify(f.chosen["osm:node/1"]) === '["2026-12-10","2026-12-12"]' && f.notes["osm:node/1"] === "Ask for the corner booth");
  F.favorite("osm:node/1", false); F.unchose("osm:node/1", "2026-12-12"); F.note("osm:node/1", "");
  f = F.family();
  ok("18 and undone", !f.favorites["osm:node/1"] && f.chosen["osm:node/1"].length === 1 && !f.notes["osm:node/1"]);
  ok("19 a made-up id is refused", (() => { try { F.favorite("../../etc", true); return false; } catch (e) { return /Bad place/.test(e.message); } })());

  // Google's real types (Boston, Dec 2026): kind + cuisine
  const G = (primaryType, types) => F.fromGoogle({ id: "x", displayName: { text: "x" }, location: { latitude: 42.36, longitude: -71.06 }, primaryType, types }, { lat: 42.36, lon: -71.06 });
  const real = [
    ["pastry_shop", ["pastry_shop", "cake_shop", "dessert_shop", "bakery", "store"], "dessert", []],
    ["coffee_shop", ["coffee_shop", "cafe", "food_store"], "cafe", []],
    ["irish_pub", ["irish_pub", "bar_and_grill", "european_restaurant", "restaurant", "pub", "bar"], "bar", []],
    ["brewery", ["brewery", "restaurant", "bar"], "bar", []],
    ["seafood_restaurant", ["seafood_restaurant", "oyster_bar_restaurant", "restaurant"], "restaurant", ["Seafood"]],
    ["live_music_venue", ["live_music_venue", "winery", "wine_bar", "restaurant", "bar"], "bar", []],
    ["italian_restaurant", ["italian_restaurant", "pizza_restaurant", "european_restaurant", "restaurant"], "restaurant", ["Italian", "Pizza"]],
    ["hamburger_restaurant", ["hamburger_restaurant", "fast_food_restaurant", "restaurant"], "fast", []],
    ["vegan_restaurant", ["vegan_restaurant", "restaurant"], "restaurant", ["Vegan"]]
  ];
  const wrong = real.map(([p, t, kind, cuis]) => { const x = G(p, t); return x.kind === kind && JSON.stringify(x.cuisine) === JSON.stringify(cuis) ? null : `${p}: ${x.kind} ${JSON.stringify(x.cuisine)}`; }).filter(Boolean);
  ok("20 Google's real types: pastry shop = dessert, pub/brewery = bar, oyster bar restaurant = restaurant, cuisines from the types", !wrong.length, wrong);

  // errors the screen can explain (code) + other OpenStreetMap servers when one is down
  const code = async (p) => { try { await p; return "ok"; } catch (e) { return e.code; } };
  const base = `http://127.0.0.1:${port}`, servers = process.env.OPENSKY_OVERPASS_URL;
  ok("21 error codes: busy (504) · setup (no town, no Google key, refused key)", await code(F.places({ provider: "osm", lat: 10, lon: 10, radiusKm: 8 })) === "ok"
    && (osmStatus = 504, await code(F.places({ provider: "osm", lat: 11, lon: 11, radiusKm: 8 }))) === "busy" && (osmStatus = 200, true)
    && await code(F.places({ provider: "osm", radiusKm: 5 })) === "setup" && await code(F.places({ provider: "google", lat: 12, lon: 12, radiusKm: 6 })) === "setup"
    && await code(F.places({ provider: "google", lat: 12, lon: 12, radiusKm: 6, apiKey: "bad" })) === "setup");
  process.env.OPENSKY_OVERPASS_URL = `${base}/osm-down`;
  ok("22 a server answering 502 (seen for real, Dec 2026) → busy, not a bare code", await code(F.places({ provider: "osm", lat: 13, lon: 13, radiusKm: 8 })) === "busy"
    && await rejects(F.places({ provider: "osm", lat: 13, lon: 13, radiusKm: 8 }), /^OpenStreetMap is busy \(502\)$/));
  process.env.OPENSKY_OVERPASS_URL = servers; await F.places({ provider: "osm", ...HOME, radiusKm: 8 }, true); process.env.OPENSKY_OVERPASS_URL = `${base}/osm-down`;
  r = await F.places({ provider: "osm", ...HOME, radiusKm: 8 }, true);
  ok("23 busy with a list kept → the list + error + errorCode", r.places.length === 4 && r.errorCode === "busy", r.errorCode);
  process.env.OPENSKY_OVERPASS_URL = `${base}/osm-down,${base}/osm`;
  let n = osmCalls;
  r = await F.places({ provider: "osm", lat: 14, lon: 14, radiusKm: 8 });
  ok("24 the first server down → the next one answers", !r.error && osmCalls === n + 1, r.error);
  process.env.OPENSKY_OVERPASS_URL = "http://opensky-test.invalid/api";
  ok("25 no internet (name not found) → offline", await code(F.places({ provider: "osm", lat: 15, lon: 15, radiusKm: 8 })) === "offline");
  process.env.OPENSKY_OVERPASS_URL = "http://127.0.0.1:9/api";
  ok("26 server unreachable → busy ('Couldn't reach OpenStreetMap')", await rejects(F.places({ provider: "osm", lat: 16, lon: 16, radiusKm: 8 }), /^Couldn't reach OpenStreetMap$/));
  process.env.OPENSKY_OVERPASS_URL = servers;

  console.log(`SUMMARY pass=${pass} fail=${fail}`);
  fake.close();
  process.exit(fail ? 1 : 0);
})();
