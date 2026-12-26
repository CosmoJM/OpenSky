/* Many screens at once: which screen (browser) sent a message to a node helper, and answering only that one.
 *
 * MagicMirror was made for one screen: a node helper's sendSocketNotification goes to every connected browser, and
 * socketNotificationReceived(notification, payload) doesn't say who asked. On a Pi that's always the Pi's own screen.
 * In Docker several tablets share one OpenSky, and an answer meant for one (a save that failed, a PIN that unlocked a
 * page, the next photo, the week it's looking at) must not land on the others.
 *
 *   module.exports = NodeHelper.create(withScreens({
 *     socketNotificationReceived(n, p, screen) {      // screen = { id, socket } — the browser that sent it
 *       this.reply(screen, "MY_ANSWER", …);            // only that browser
 *       this.sendSocketNotification("MY_STATE", …);    // every browser (shared things: lists, events, the game…)
 *       this.eachScreen((s) => this.reply(s, …));      // every browser, each its own answer
 *     },
 *     screenGone(screen) { … }                         // optional: a browser closed / disconnected
 *   }));
 *
 * screen.id: the gate's screen id in Docker (from its cookie, which comes with the connection), stable across reloads
 * and restarts; "local" on a Pi (one screen). A reload opens a new socket with the same id.
 *
 * OpenSky's messages never carry MagicMirror's ${SECRET_…} placeholders (secrets stay in secrets.json, read here on
 * the server), so this skips MagicMirror's placeholder filling, which is the only other thing its version does.
 */
"use strict";

const COOKIE = "opensky_screen";

function screenIdOf(socket) {
  const raw = (socket && socket.handshake && socket.handshake.headers && socket.handshake.headers.cookie) || "";
  const m = /(?:^|;\s*)opensky_screen=([\w-]{16,32})\./.exec(raw);
  return m ? m[1] : "local";
}

function withScreens(def) {
  return {
    ...def,

    setSocketIO(io) {
      this.io = io;
      this.sockets = new Set();
      io.of(this.name).on("connection", (socket) => {
        const screen = { id: screenIdOf(socket), socket };
        socket.openskyScreen = screen;
        this.sockets.add(socket);
        socket.onAny((n, p) => {
          let r;
          try { r = this.socketNotificationReceived(n, p, screen); } catch (e) { console.error(`[OpenSky] ${this.name}: ${e.stack || e.message}`); }
          if (r && typeof r.catch === "function") r.catch((e) => console.error(`[OpenSky] ${this.name}: ${e.stack || e.message}`));
        });
        socket.on("disconnect", () => {
          this.sockets.delete(socket);
          if (typeof this.screenGone === "function") { try { this.screenGone(screen); } catch (e) { console.error(`[OpenSky] ${this.name}: ${e.message}`); } }
        });
      });
    },

    /* Answer one screen. Without a screen (a timer, a file that changed) it goes to every screen. */
    reply(screen, notification, payload) {
      if (screen && screen.socket) { if (screen.socket.connected) screen.socket.emit(notification, payload); return; }
      this.sendSocketNotification(notification, payload);
    },

    /* Every connected screen, one at a time (each gets its own answer). */
    eachScreen(fn) { for (const s of this.sockets || []) if (s.connected && s.openskyScreen) fn(s.openskyScreen); },

    /* Is any other browser of the same screen (same id) still connected? (A reload overlaps the old socket.) */
    screenStillThere(id) { for (const s of this.sockets || []) if (s.connected && s.openskyScreen && s.openskyScreen.id === id) return true; return false; }
  };
}

module.exports = { withScreens, screenIdOf, COOKIE };
