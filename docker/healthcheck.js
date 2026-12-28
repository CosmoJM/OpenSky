/* Docker's health check: healthy when the gate answers and MagicMirror behind it is up. */
"use strict";
const http = require("http");
const port = Number(process.env.OPENSKY_LISTEN_PORT) || 8080;
const req = http.get({ host: "127.0.0.1", port, path: "/opensky-gate/health", timeout: 4000 }, (r) => { r.resume(); process.exit(r.statusCode === 200 ? 0 : 1); });
req.on("timeout", () => { req.destroy(); process.exit(1); });
req.on("error", () => process.exit(1));
