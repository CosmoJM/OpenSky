// Drag to scroll on a screen OpenSky scales down (look.scale 0.75, like a smaller screen): the list still follows
// the finger 1:1. Same checks as drag-scroll.js.
module.exports = require("./drag-scroll.js");
module.exports.writableSettings = true;
module.exports.patchSettings = (s) => { s.look = { ...(s.look || {}), scale: 0.75 }; };
