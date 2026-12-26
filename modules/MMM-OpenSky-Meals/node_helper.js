/* MMM-OpenSky-Meals — node helper: the meal plan on the Pi (lib/meals.js), shared with Home and the phone setup page.
 *   OS_ML_WEEK {day}           → OS_ML_STATE {start, days, saved}
 *   OS_ML_PLAN {day, slot, name, mealId, remember, ingredients} · OS_ML_MOVE {from, to, slot}
 *   OS_ML_SAVE_MEAL {meal} · OS_ML_REMOVE_MEAL {id}   → OS_ML_DONE, or OS_ML_ERROR {message}
 *   OS_ML_HOME {from, days}    → OS_ML_HOME {from, meals: {"YYYY-MM-DD": {slot: name}}} (Home's week tiles)
 * Any change (here or from the phone) sends the shown week and Home's days again — to every screen, each its own
 * (lib/screens.js: tablets can show different weeks; the answer to one screen's action goes to that screen only).
 */
const NodeHelper = require("node_helper");
const path = require("path");
const meals = require(path.join(global.root_path, "modules", "opensky-lib", "meals.js"));
const { withScreens } = require(path.join(global.root_path, "modules", "opensky-lib", "screens.js"));

module.exports = NodeHelper.create(withScreens({
  start() {
    this.firstDay = 0;
    meals.onChange(() => this.eachScreen((sc) => { this.sendWeek(sc); this.sendHome(sc); }));
  },

  sendWeek(sc) { if (sc.mlShown) try { this.reply(sc, "OS_ML_STATE", meals.week(sc.mlShown, this.firstDay)); } catch (e) { this.fail(sc, e); } },
  sendHome(sc) { if (sc.mlHome) try { this.reply(sc, "OS_ML_HOME", { from: sc.mlHome.from, meals: meals.range(sc.mlHome.from, sc.mlHome.days) }); } catch (e) { /* Home just shows nothing */ } },
  fail(sc, e) { this.reply(sc, "OS_ML_ERROR", { message: e && e.message ? e.message : "Something went wrong" }); },

  socketNotificationReceived(n, p, screen) {
    p = p || {};
    try {
      if (n === "OS_ML_INIT") { this.firstDay = p.firstDay === 1 ? 1 : 0; return; }
      if (n === "OS_ML_WEEK") { screen.mlShown = String(p.day || ""); this.sendWeek(screen); return; }
      if (n === "OS_ML_HOME") { screen.mlHome = { from: String(p.from || ""), days: Math.max(1, Math.min(14, Number(p.days) || 8)) }; this.sendHome(screen); return; }
      if (n === "OS_ML_PLAN") { meals.plan(p); this.reply(screen, "OS_ML_DONE", {}); return; }
      if (n === "OS_ML_MOVE") { meals.move(String(p.from), String(p.to), String(p.slot)); this.reply(screen, "OS_ML_DONE", {}); return; }
      if (n === "OS_ML_SAVE_MEAL") { meals.saveMeal(p.meal); this.reply(screen, "OS_ML_DONE", { keepOpen: true }); return; }
      if (n === "OS_ML_REMOVE_MEAL") { meals.removeMeal(String(p.id)); this.reply(screen, "OS_ML_DONE", { keepOpen: true }); }
    } catch (e) {
      this.fail(screen, e);
    }
  }
}));
