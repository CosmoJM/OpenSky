/* MMM-OpenSky-Home node helper: the photo card.
 * - PHOTO_INIT → sets up the photo source (folder/USB by default, or Immich) from the server's own settings: never from
 *   what the browser sends (a tablet could otherwise point it at its own address and receive the Immich key)
 * - PHOTO_NEXT → PHOTO {photos: [{id, date, place, portrait}]} | PHOTO_ERROR {message} — to the screen that asked
 *   (lib/screens.js: each tablet has its own slideshow; they share the source, so they don't show the same photos)
 * - GET /opensky-photo/<id> → the image (ids are opaque; file paths and Immich keys never reach the screen)
 */
const NodeHelper = require("node_helper");
const path = require("path");
const lib = (f) => require(path.join(global.root_path, "modules", "opensky-lib", f));
const { createPhotoSource } = lib("photos.js");
const { secret } = lib("secrets.js");
const { withScreens } = lib("screens.js");
const { DOCKER } = lib("runtime.js");
const { moduleConfig } = lib("served-config.js");

module.exports = NodeHelper.create(withScreens({
  start() {
    this.source = null;
    this.sourceKey = "";
    this.expressApp.get("/opensky-photo/:id", async (req, res) => {
      if (!this.source || !/^[A-Za-z0-9-]{8,64}$/.test(req.params.id)) return res.sendStatus(404);
      try {
        const img = await this.source.image(req.params.id);
        if (!img) return res.sendStatus(404);
        res.set("Content-Type", img.type);
        res.set("Cache-Control", "max-age=3600");
        res.send(img.body);
      } catch (e) {
        res.sendStatus(504);
      }
    });
  },

  // where photos go, in words for the empty card (Pi: a folder on the Pi or a USB stick; Docker: the photos folder)
  noPhotosMessage() {
    const s = this.settings || {};
    if (DOCKER) return `Add photos from your phone\nSettings → Set up from your phone → Photos\nor put them in the photos folder next to your OpenSky settings`;
    const folder = s.folder || "~/Pictures";
    return `Add photos from your phone\nSettings → Set up from your phone → Photos\nor put them in ${folder} on the Pi${s.usb !== false ? ", or a folder named OpenSky on a USB stick" : ""}`;
  },

  async socketNotificationReceived(n, p, screen) {
    if (n === "PHOTO_INIT") {
      // every screen sends this when it starts: the source is made once (it remembers what was shown lately)
      const c = moduleConfig("MMM-OpenSky-Home").photos || {};
      const settings = { provider: c.provider, folder: c.folder, usb: c.usb, url: c.url };
      const key = JSON.stringify(settings);
      if (key !== this.sourceKey || !this.source) {
        this.settings = settings;
        this.sourceKey = key;
        this.source = createPhotoSource(this.settings, secret);
      }
    } else if (n === "PHOTO_NEXT") {
      if (!this.source) return this.reply(screen, "PHOTO_ERROR", { message: "Photos aren't set up" });
      try {
        this.reply(screen, "PHOTO", await this.source.next());
      } catch (e) {
        const message = /no photos/.test(e.message) && this.settings.provider !== "immich" ? this.noPhotosMessage() : e.message;
        this.reply(screen, "PHOTO_ERROR", { message });
      }
    }
  }
}));
