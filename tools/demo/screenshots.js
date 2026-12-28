// README screenshots with a fictional demo family (run: node tools/harness.js tools/demo/screenshots.js).
// Writes docs/assets/screenshots/*.jpg. Not part of the test suite.
const fs = require("fs"), path = require("path");
const OUT = path.join(__dirname, "..", "out"), SHOTS = path.join(__dirname, "..", "..", "docs", "assets", "screenshots");
const at = (dd, h, m = 0) => { const t = new Date(); return new Date(t.getFullYear(), t.getMonth(), t.getDate() + dd, h, m); };
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const ev = (calendar, title, dd, h1, m1, h2, m2) => ({ uid: `${title}-${dd}`, calendar, title, start: at(dd, h1, m1).toISOString(), end: at(dd, h2, m2).toISOString(), allDay: false, description: "", location: "" });
const allDay = (calendar, title, dd) => ({ uid: `${title}-${dd}`, calendar, title, start: ymd(at(dd, 0)), end: ymd(at(dd, 0)), allDay: true, description: "", location: "" });
// the harness has just written fresh test data; the demo replaces it (before MagicMirror starts)
fs.writeFileSync(path.join(OUT, "local-calendar.test.json"), JSON.stringify({ version: 1, events: [
  ev("Testers", "Soccer practice", 0, 17, 0, 18, 30), ev("Mom", "Yoga", 0, 8, 0, 9, 0),
  ev("Testers", "Piano lesson", 1, 16, 0, 16, 45), ev("Dad", "Dentist", 1, 9, 30, 10, 30),
  ev("Mom", "Book club", 2, 19, 0, 21, 0), ev("Testers", "Swim class", 3, 10, 0, 11, 0), ev("Testers", "Grandma's visit", 3, 12, 0, 15, 0),
  allDay("Testers", "Science fair", 4), ev("Dad", "Haircut", 4, 11, 0, 11, 30), ev("Testers", "Movie night", 5, 19, 0, 21, 0),
  ev("Mom", "Farmers market", 6, 9, 0, 10, 30), ev("Testers", "Soccer game", 6, 13, 0, 14, 30), ev("Dad", "Oil change", 2, 7, 30, 8, 30)
] }));
fs.writeFileSync(path.join(OUT, "lists.test.json"), JSON.stringify({ version: 1, lists: {
  Groceries: ["Milk", "Eggs", "Strawberries", "Pasta", "Coffee beans", "Bananas"].map((text, i) => ({ id: `g${i}`, text })),
  "To do": ["Call the plumber", "Sign permission slip", "Return library books"].map((text, i) => ({ id: `c${i}`, text }))
} }));
// 2.0 pages: chores, meals and places to eat (made-up names) for the same family
const today = new Date().getDay();
fs.writeFileSync(path.join(OUT, "chores.test.json"), JSON.stringify({ version: 1, chores: [
  { id: "d-bed-00001", name: "Make your bed", who: "Leo", icon: "bed", days: [], time: "morning", stars: 1 },
  { id: "d-teeth-0001", name: "Brush teeth", who: "Leo", icon: "teeth", days: [], time: "evening", stars: 1 },
  { id: "d-pet-00001", name: "Feed the dog", who: "Leo", icon: "pet", days: [], time: "afternoon", stars: 2 },
  { id: "d-book-0001", name: "Read 20 minutes", who: "Sofia", icon: "book", days: [], time: "evening", stars: 2 },
  { id: "d-plant-0001", name: "Water the plants", who: "Sofia", icon: "plant", days: [today], time: "", stars: 1 },
  { id: "d-dish-0001", name: "Unload dishwasher", who: "Sofia", icon: "dishes", days: [], time: "morning", stars: 1 },
  { id: "d-trash-0001", name: "Trash out", who: "Maria", icon: "trash", days: [today], time: "evening", stars: 1 },
  { id: "d-laund-0001", name: "Fold laundry", who: "", icon: "laundry", days: [], weekly: true, time: "", stars: 3 }
], done: { [ymd(new Date())]: { "d-bed-00001": { by: "Leo", stars: 1, at: new Date().toISOString() }, "d-dish-0001": { by: "Sofia", stars: 1, at: new Date().toISOString() } } },
rewards: { Leo: { goal: 20, text: "Pizza night" }, Sofia: { goal: 15, text: "Movie pick" } } }));
const saved = [["meal-1", "Tacos", ["Tortillas", "Ground beef", "Cheddar", "Salsa", "Lettuce"]], ["meal-2", "Spaghetti & meatballs", ["Spaghetti", "Meatballs", "Marinara"]],
  ["meal-3", "Sheet-pan chicken", ["Chicken thighs", "Potatoes", "Broccoli"]], ["meal-4", "Homemade pizza", ["Pizza dough", "Mozzarella", "Tomato sauce", "Pepperoni"]],
  ["meal-5", "Salmon & rice", ["Salmon", "Rice", "Green beans"]], ["meal-6", "Breakfast for dinner", ["Eggs", "Pancake mix", "Bacon"]], ["meal-7", "Chili", ["Beans", "Ground turkey", "Tomatoes"]]];
const plan = {};
for (let i = -today; i < 7 - today; i++) plan[ymd(at(i, 12))] = { dinner: { name: saved[(i + today) % 7][1], mealId: saved[(i + today) % 7][0] } };
plan[ymd(at(0, 12))].lunch = { name: "Turkey sandwiches" };
fs.writeFileSync(path.join(OUT, "meals.test.json"), JSON.stringify({ version: 1, plan, saved: saved.map(([id, name, ingredients]) => ({ id, name, ingredients })) }));
const Hours = require("../../lib/client/opening-hours.js"), F = require("../../lib/food.js");
const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "fixtures", "opensky.test.json"), "utf8"));
const home = { lat: fixture.location.latitude, lon: fixture.location.longitude };
const place = (n, name, kind, cuisine, dLat, dLon, hours, extra = {}) => { const lat = home.lat + dLat, lon = home.lon + dLon, km = F.km(home.lat, home.lon, lat, lon);
  return { id: `n:demo${n}`, name, kind, cuisine, lat, lon, km: Math.round(km * 10) / 10, minutes: F.minutes(km), address: `${10 + n * 7} Main Street`, phone: "", website: "", takeout: true, delivery: n % 2 === 0, dineIn: true, hours: Hours.fromOsm(hours), hoursText: hours, rating: null, ratings: null, price: null, ...extra }; };
fs.writeFileSync(path.join(OUT, "food-cache.test.json"), JSON.stringify({ provider: "osm", home, radiusKm: 8, fetchedAt: new Date().toISOString(), places: [
  place(1, "Luna Pizzeria", "restaurant", ["Pizza"], 0.004, 0.003, "Mo-Su 11:00-23:00"), place(2, "Golden Lotus", "restaurant", ["Chinese"], -0.006, 0.008, "Tu-Su 11:30-22:00"),
  place(3, "Morning Bird Café", "cafe", ["Coffee shop"], 0.009, -0.004, "Mo-Fr 06:30-15:00; Sa,Su 07:00-14:00"), place(4, "Casa Verde", "restaurant", ["Mexican"], -0.011, -0.006, "Mo-Su 11:00-22:00"),
  place(5, "The Burger Barn", "fast", ["Burger"], 0.014, 0.012, "Mo-Su 10:30-23:30"), place(6, "Sweet Scoops", "dessert", ["Ice cream"], -0.003, -0.015, "Mo-Su 12:00-22:00"),
  place(7, "Harbor Fish House", "restaurant", ["Seafood"], 0.02, -0.01, "Mo-Su 16:00-22:00"), place(8, "Bella Notte", "restaurant", ["Italian"], -0.018, 0.016, "Tu-Su 17:00-22:00"),
  place(9, "Saffron Kitchen", "restaurant", ["Indian"], 0.025, 0.02, "Mo-Su 11:30-21:30"), place(10, "Corner Pub", "bar", [], -0.024, -0.02, "Mo-Su 12:00-01:00")
] }));
fs.writeFileSync(path.join(OUT, "food.test.json"), JSON.stringify({ favorites: { "n:demo1": true, "n:demo4": true }, chosen: { "n:demo1": [ymd(at(-3, 12)), ymd(at(-10, 12))], "n:demo4": [ymd(at(-6, 12))] }, notes: {} }));

module.exports = async (page, h, app) => {
  const shot = (name) => page.screenshot({ path: path.join(SHOTS, `${name}.jpg`), type: "jpeg", quality: 86 });
  const until = async (fn, tries = 60) => { for (let i = 0; i < tries && !(await fn()); i++) await h.sleep(250); return fn(); };
  await until(async () => page.evaluate(() => document.querySelectorAll(".hd-ph-layer.shown img").length > 0 && document.querySelectorAll(".hd-day-wx span").length > 3));
  await h.sleep(2500);
  await shot("home"); h.log("home");
  await h.tap(".os-page-calendar"); await h.sleep(2500); await shot("calendar"); h.log("calendar");
  await h.tap(".os-page-lists"); await h.sleep(1500); await shot("lists"); h.log("lists");
  await page.evaluate(() => document.querySelector(".os-view-agenda")?.click());
  await h.tap(".os-page-calendar"); await h.sleep(500); await page.evaluate(() => document.querySelector(".os-view-agenda")?.click()); await h.sleep(1500); await shot("agenda"); h.log("agenda");
  await page.evaluate(() => document.querySelector(".os-view-month")?.click());
  await h.tap(".os-page-chores"); await h.sleep(1800); await shot("chores"); h.log("chores");
  await h.tap(".os-page-meals"); await h.sleep(1800); await shot("meals"); h.log("meals");
  await h.tap(".os-page-food"); await h.sleep(2500); await shot("food"); h.log("food");
  await h.tap(".os-page-home"); await h.sleep(500);
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Home")[0].sendNotification("OPENSKY_LOOK", { theme: "dark" }));
  await h.sleep(1500); await shot("home-dark"); h.log("home dark");
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Home")[0].sendNotification("OPENSKY_LOOK", { theme: "light" }));
  await h.sleep(800);
  await h.tap(".os-page-home"); await h.sleep(800);
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification("OPENSKY_SETTINGS_OPEN"));
  await h.sleep(1500); await shot("settings"); h.log("settings");
  await page.evaluate(() => document.querySelector(".ost-x").click());
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification("OPENSKY_SETUP_OPEN"));
  await until(async () => page.evaluate(() => document.querySelectorAll(".osu-code span").length === 6));
  await h.sleep(800); await shot("phone-setup-screen"); h.log("pair card");
  const code = await page.evaluate(() => [...document.querySelectorAll(".osu-code span")].map((s) => s.textContent).join(""));
  await app.evaluate(({ BrowserWindow }) => { const w = new BrowserWindow({ width: 390, height: 844, show: true }); w.loadURL("http://localhost:8091/"); });
  const phone = await app.waitForEvent("window", { timeout: 20000 });
  await phone.waitForLoadState();
  await until(() => phone.evaluate(() => !!document.querySelector(".code-input")));
  await phone.fill(".code-input", code);
  await until(() => phone.evaluate(() => !!document.querySelector("#family")));
  await h.sleep(800);
  await phone.screenshot({ path: path.join(SHOTS, "phone-setup.jpg"), type: "jpeg", quality: 86 }); h.log("phone");
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Setup")[0].close(true));
  h.log("SUMMARY: ALL CHECKS PASSED (screenshots)");
};
module.exports.patchSettings = (s) => {
  s.family.name = "The Rivera Family";
  s.calendar.sources = [{ name: "Testers", type: "local", color: "blue" }, { name: "Mom", type: "local", color: "pink" }, { name: "Dad", type: "local", color: "green" }, { name: "School", color: "teal" }];
  s.calendar.colors = { calendars: {}, rules: [{ match: "dentist", color: "indigo" }, { match: "soccer", color: "orange" }] };
  s.photos = { provider: "folder", folder: path.join(__dirname, "..", "fixtures", "demo-photos"), usb: false, intervalSeconds: 600 };
  s.header.occasions = [{ name: "Grandma's birthday", month: new Date().getMonth() + 1, day: Math.min(28, new Date().getDate() + 9) }];
  s.pages = ["home", "calendar", "lists", "chores", "meals", "food", "timer"];
  s.profiles = [{ name: "Maria", color: "pink" }, { name: "Dan", color: "green" }, { name: "Leo", color: "orange" }, { name: "Sofia", color: "purple" }];
  s.calendar.sources.find((c) => c.name === "Mom").profiles = ["Maria"]; s.calendar.sources.find((c) => c.name === "Dad").profiles = ["Dan"];
  s.lists.lists = [{ name: "Groceries", color: "green" }, { name: "To do", color: "blue" }];
  s.food = { radiusKm: 8 };
  s.meals = { slots: ["lunch", "dinner"] };
  delete s.embeds.vault;
};
