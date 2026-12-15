/* MMM-OpenSky-Meals — node helper: the meal plan on the Pi (lib/meals.js), shared with Home and the phone setup page.
 *   OS_ML_WEEK {day}           → OS_ML_STATE {start, days, saved}
 *   OS_ML_PLAN {day, slot, name, mealId, remember, ingredients} · OS_ML_MOVE {from, to, slot}
 *   OS_ML_SAVE_MEAL {meal} · OS_ML_REMOVE_MEAL {id}   → OS_ML_DONE, or OS_ML_ERROR {message}
 *   OS_ML_HOME {from, days}    → OS_ML_HOME {from, meals: {"YYYY-MM-DD": {slot: name}}} (Home's week tiles)
 * Any change (here or from the phone) sends the shown week and Home's days again.
 */
const NodeHelper = require("node_helper");
const path = require("path");
const meals = require(path.join(global.root_path, "modules", "opensky-lib", "meals.js"));

module.exports = NodeHelper.create({
  start() {
    this.firstDay = 0;
    this.shown = null;
    this.home = null;
    meals.onChange(() => { this.sendWeek(); this.sendHome(); });
  },

  sendWeek() { if (this.shown) try { this.sendSocketNotification("OS_ML_STATE", meals.week(this.shown, this.firstDay)); } catch (e) { this.fail(e); } },
  sendHome() { if (this.home) try { this.sendSocketNotification("OS_ML_HOME", { from: this.home.from, meals: meals.range(this.home.from, this.home.days) }); } catch (e) { /* Home just shows nothing */ } },
  fail(e) { this.sendSocketNotification("OS_ML_ERROR", { message: e && e.message ? e.message : "Something went wrong" }); },

  socketNotificationReceived(n, p) {
    p = p || {};
    try {
      if (n === "OS_ML_INIT") { this.firstDay = p.firstDay === 1 ? 1 : 0; return; }
      if (n === "OS_ML_WEEK") { this.shown = String(p.day || ""); this.sendWeek(); return; }
      if (n === "OS_ML_HOME") { this.home = { from: String(p.from || ""), days: Math.max(1, Math.min(14, Number(p.days) || 8)) }; this.sendHome(); return; }
      if (n === "OS_ML_PLAN") { meals.plan(p); this.sendSocketNotification("OS_ML_DONE", {}); return; }
      if (n === "OS_ML_MOVE") { meals.move(String(p.from), String(p.to), String(p.slot)); this.sendSocketNotification("OS_ML_DONE", {}); return; }
      if (n === "OS_ML_SAVE_MEAL") { meals.saveMeal(p.meal); this.sendSocketNotification("OS_ML_DONE", { keepOpen: true }); return; }
      if (n === "OS_ML_REMOVE_MEAL") { meals.removeMeal(String(p.id)); this.sendSocketNotification("OS_ML_DONE", { keepOpen: true }); }
    } catch (e) {
      this.fail(e);
    }
  }
});
