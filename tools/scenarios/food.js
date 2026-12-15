// Food page against a fake OpenStreetMap (Overpass): kinds, open now, takeout, cuisine (touch picker), cards with
// open / closed and distance, the detail (week hours, QR for directions), favorite, "We chose this!", a note, sorting,
// "Surprise me", and the idle reset. Home is Boston (fixture).
const http = require("http");
const PORT = 8094;
const HOME = { lat: 42.3601, lon: -71.0589 };
const off = (dLatKm, dLonKm) => ({ lat: HOME.lat + dLatKm / 111, lon: HOME.lon + dLonKm / (111 * Math.cos(HOME.lat * Math.PI / 180)) });
const D = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"], today = new Date().getDay();
const notToday = D.filter((_, i) => i !== today).join(",");
let calls = 0;
const fake = http.createServer((req, res) => {
  let raw = ""; req.on("data", (c) => { raw += c; });
  req.on("end", () => {
    calls++;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ elements: [
      { type: "node", id: 11, ...off(0.8, 0), tags: { amenity: "restaurant", name: "Tony's Pizza", cuisine: "pizza", takeaway: "yes", opening_hours: "24/7", phone: "+1 617 555 0100", "addr:housenumber": "12", "addr:street": "Main St", website: "https://tonys.example" } },
      { type: "node", id: 12, ...off(1.6, 1), tags: { amenity: "restaurant", name: "Golden Dragon", cuisine: "chinese", delivery: "yes", opening_hours: `${notToday} 11:00-21:00` } },
      { type: "node", id: 13, ...off(0.4, 0.2), tags: { amenity: "cafe", name: "Bean There", cuisine: "coffee_shop", opening_hours: "24/7" } },
      { type: "node", id: 14, ...off(3, 2), tags: { amenity: "pub", name: "The Anchor" } },
      { type: "node", id: 15, ...off(2.2, -1), tags: { amenity: "fast_food", name: "Pizza Barn", cuisine: "pizza;burger", takeaway: "only", opening_hours: "24/7" } }
    ] }));
  });
});
fake.listen(PORT, "127.0.0.1"); fake.unref();

module.exports = async (page, h) => {
  const R = {}; const ok = (k, v, i) => { R[k] = v; h.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
  const until = async (fn, n = 40) => { for (let i = 0; i < n && !(await fn()); i++) await h.sleep(250); return fn(); };
  const fs = require("fs"), path = require("path");
  const fam = () => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, "..", "out", "food.test.json"), "utf8")); } catch (e) { return {}; } };
  const names = () => page.evaluate(() => [...document.querySelectorAll(".fd-card .fd-name")].map((x) => x.textContent));
  const chip = (t) => page.evaluate((x) => [...document.querySelectorAll(".fd-chip")].find((b) => b.textContent.trim() === x).click(), t);
  await h.tap(".os-page-food");
  await until(() => page.evaluate(() => document.querySelectorAll(".fd-card").length === 5));
  const head = await page.evaluate(() => document.querySelector(".fd-count").textContent);
  ok("Food: the places nearby, closest first, '5 places within 5 mi' (8 km, US units)", JSON.stringify(await names()) === '["Bean There","Tony\'s Pizza","Golden Dragon","Pizza Barn","The Anchor"]' && head === "5 places within 5 mi", { names: await names(), head });
  const card = await page.evaluate(() => { const c = [...document.querySelectorAll(".fd-card")].find((x) => x.textContent.includes("Golden Dragon")); return { status: c.querySelector(".fd-status").textContent, closed: c.classList.contains("closed"), dist: c.querySelector(".fd-dist").textContent, what: c.querySelector(".fd-what").textContent }; });
  ok("a card: closed today → 'Closed · opens tomorrow …', greyed; distance in miles + a rough drive; kind and cuisine", /^Closed · opens tomorrow 11/.test(card.status) && card.closed && /mi · ~\d+ min/.test(card.dist) && card.what === "Restaurant · Chinese", card);
  ok("unknown hours say so", await page.evaluate(() => [...document.querySelectorAll(".fd-card")].find((x) => x.textContent.includes("The Anchor")).querySelector(".fd-status").textContent === "Hours not listed"));
  const kinds = await page.evaluate(() => [...document.querySelectorAll(".fd-kinds .fd-chip")].map((b) => b.textContent.trim()));
  ok("kind chips only for kinds that are there", JSON.stringify(kinds) === '["All","Restaurants","Fast food","Cafés","Bars"]', kinds);
  await chip("Cafés"); ok("Cafés → only the café", JSON.stringify(await names()) === '["Bean There"]');
  await chip("All"); await chip("Open now");
  ok("Open now → the closed one and the unknown one go", JSON.stringify(await names()) === '["Bean There","Tony\'s Pizza","Pizza Barn"]', await names());
  await chip("Takeout");
  ok("+ Takeout", JSON.stringify(await names()) === '["Tony\'s Pizza","Pizza Barn"]', await names());
  await chip("Open now"); await chip("Takeout");
  // cuisine with the touch picker
  await page.evaluate(() => document.querySelector(".fd-bar .fd-cuisine + .osp-field").click());
  await until(() => page.evaluate(() => !!document.querySelector(".osp-overlay")));
  const opts = await page.evaluate(() => [...document.querySelectorAll(".osp-option")].map((o) => o.textContent.trim()));
  await page.evaluate(() => [...document.querySelectorAll(".osp-option")].find((o) => o.textContent.startsWith("Pizza")).click()); await h.sleep(400);
  ok("cuisine list (most common first, with counts, as a touch picker) → Pizza", opts[0] === "Any cuisine" && opts[1] === "Pizza (2)" && JSON.stringify(await names()) === '["Tony\'s Pizza","Pizza Barn"]', opts);

  // detail
  await page.evaluate(() => [...document.querySelectorAll(".fd-card")].find((x) => x.textContent.includes("Tony's Pizza")).click());
  await until(() => page.evaluate(() => !!document.querySelector(".fd-pop")));
  const d = await page.evaluate(() => { const o = document.querySelector(".fd-pop"); return { title: o.querySelector(".os-pop-title").textContent, hours: [...o.querySelectorAll(".fd-h")].map((r) => r.textContent), qr: !!o.querySelector(".fd-qr svg"), info: o.querySelector(".fd-d-info").textContent, status: o.querySelector(".fd-status").textContent }; });
  ok("detail: hours (the same every day → one line), address, phone, takeout, website, a QR code for directions", d.title === "Tony's Pizza" && d.hours.length === 1 && d.hours[0] === "Every dayOpen 24 hours" && d.qr && /12 Main St/.test(d.info) && /555 0100/.test(d.info) && /Takeout/.test(d.info) && /tonys\.example/.test(d.info) && d.status === "Open 24 hours", d);
  await h.shot("food-detail");
  await page.evaluate(() => document.querySelector(".fd-act-fav").click());
  await until(() => page.evaluate(() => document.querySelector(".fd-act-fav").classList.contains("on")));
  await page.evaluate(() => document.querySelector(".fd-act-chose").click());
  await until(() => page.evaluate(() => /Chosen today/.test(document.querySelector(".fd-act-chose").textContent)));
  await page.evaluate(() => { const n = document.querySelector(".fd-note"); n.value = "Ask for extra cheese"; n.dispatchEvent(new Event("change")); });
  await h.sleep(500);
  await page.evaluate(() => [...document.querySelectorAll(".fd-pop .os-pop-btn")].find((b) => b.textContent === "Close").click());
  await h.sleep(500);
  const F = fam(), id = "osm:node/11";
  ok("♥, 'We chose this!' and the note are saved on the Pi; the card shows ♥ and 1×", F.favorites && F.favorites[id] && F.chosen[id].length === 1 && F.notes[id] === "Ask for extra cheese" &&
    await page.evaluate(() => { const c = [...document.querySelectorAll(".fd-card")].find((x) => x.textContent.includes("Tony's Pizza")); return !!c.querySelector(".fd-fav") && /1×/.test(c.querySelector(".fd-chosen").textContent); }), F);
  // favorites + sort by most chosen
  await page.evaluate(() => { const s = document.querySelector(".fd-cuisine"); s.value = ""; s.dispatchEvent(new Event("change")); }); await h.sleep(300);
  await chip("Favorites"); const favs = await names(); await chip("Favorites");
  await page.evaluate(() => { const s = document.querySelector(".fd-sort"); s.value = "chosen"; s.dispatchEvent(new Event("change")); }); await h.sleep(300);
  ok("Favorites shows only ♥ places; 'Most chosen' puts Tony's first", JSON.stringify(favs) === '["Tony\'s Pizza"]' && (await names())[0] === "Tony's Pizza", favs);
  // surprise me: an open place
  await page.evaluate(() => document.querySelector(".fd-surprise").click());
  await until(() => page.evaluate(() => !!document.querySelector(".fd-pop .fd-surprised")));
  const sp = await page.evaluate(() => ({ t: document.querySelector(".fd-pop .os-pop-title").textContent, another: [...document.querySelectorAll(".fd-pop .os-pop-btn")].some((b) => b.textContent === "Pick another") }));
  ok("Surprise me: 'How about…' an open place, with 'Pick another'", ["Bean There", "Tony's Pizza", "Pizza Barn"].includes(sp.t) && sp.another, sp);
  await h.shot("food");
  // idle reset
  await chip("Bars");
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification("OPENSKY_IDLE_RESET")); await h.sleep(600);
  ok("the auto-return closes the popup and clears the filters", !(await page.evaluate(() => !!document.querySelector(".fd-pop"))) && (await names()).length === 5);
  ok("fetched once, then cached on the Pi", calls === 1 && fs.existsSync(path.join(__dirname, "..", "out", "food-cache.test.json")), calls);

  const f = Object.entries(R).filter(([, v]) => !v).map(([k]) => k);
  h.log(`SUMMARY: ${f.length ? "FAILED: " + f.join("; ") : "ALL CHECKS PASSED"} (${Object.keys(R).length} checks)`);
};
module.exports.env = { OPENSKY_OVERPASS_URL: `http://127.0.0.1:${PORT}/interpreter` };
module.exports.patchSettings = (s) => { s.pages = ["home", "calendar", "lists", "food", "timer"]; s.food = { radiusKm: 8 }; };
