/* The family passcode (Docker): who may open the screen.
 *
 * On a Pi the screen is only reachable from the Pi itself, so there is no passcode. In Docker any device on the network
 * can reach port 8080, so each browser (tablet, PC) enters the family passcode once and is remembered by a cookie.
 *
 *   <data>/access.json (chmod 600):  { passcode: "s1$<salt>$<hash>" | null, open: bool, generation: n, secret: "…" }
 *     passcode    scrypt hash (never the passcode itself)
 *     open        true = no passcode (the family chose "anyone on our network")
 *     generation  bumped by "Sign out every screen" and by a new passcode: older cookies stop working
 *     secret      signs the cookies (random, made on first use)
 *   OPENSKY_PASSCODE (compose): a passcode set by the person running the container ("off" = open). It wins over the
 *     file, and Settings then can't change it (it says where it comes from).
 *
 * Cookie "opensky_screen" = <screen id>.<generation>.<signature>: the screen id also tells OpenSky which screen is
 * which (each screen's own brightness, sleep and text size).
 */
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const COOKIE = "opensky_screen";
const MAX_AGE_DAYS = 400;            // the longest a browser keeps a cookie; renewed on every visit
const MIN_LENGTH = 4;
const SCRYPT = { N: 16384, r: 8, p: 1, len: 32 };

const b64u = (buf) => Buffer.from(buf).toString("base64url");

function fileOf(data) { return path.join(data, "access.json"); }

function envPasscode() {
  const v = process.env.OPENSKY_PASSCODE;
  if (v == null || v === "") return null;
  if (/^(off|none|open|no|false)$/i.test(v.trim())) return { open: true };
  return { passcode: v };
}

function read(data) {
  let a = {};
  try { a = JSON.parse(fs.readFileSync(fileOf(data), "utf8")) || {}; } catch (e) { /* none yet, or damaged: start again */ }
  return {
    passcode: typeof a.passcode === "string" ? a.passcode : null,
    open: a.open === true,
    generation: Number.isInteger(a.generation) ? a.generation : 1,
    secret: typeof a.secret === "string" && a.secret.length >= 32 ? a.secret : null
  };
}

function write(data, a) {
  const f = fileOf(data);
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(a, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(`${f}.tmp`, f);
  try { fs.chmodSync(f, 0o600); } catch (e) { /* a share that doesn't keep permissions */ }
}

function hash(passcode) {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(String(passcode).normalize("NFC"), salt, SCRYPT.len, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `s1$${b64u(salt)}$${b64u(h)}`;
}

function matches(passcode, stored) {
  const m = /^s1\$([\w-]+)\$([\w-]+)$/.exec(stored || "");
  if (!m) return false;
  const want = Buffer.from(m[2], "base64url");
  const got = crypto.scryptSync(String(passcode).normalize("NFC"), Buffer.from(m[1], "base64url"), want.length, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return crypto.timingSafeEqual(want, got);
}

/* Problems with a new passcode, in plain words (null = fine). */
function problem(passcode) {
  const p = String(passcode || "");
  if (p.trim().length < MIN_LENGTH) return `Use at least ${MIN_LENGTH} characters (4 digits are fine)`;
  if (p.length > 64) return "That's too long — 64 characters at most";
  return null;
}

/* The state a gate or Settings works from: where the rule comes from, and whether a passcode is needed. */
class Access {
  constructor(data) { this.data = data; this.load(); }

  load() {
    this.mtime = this.fileTime();
    const a = read(this.data);
    if (!a.secret) { a.secret = b64u(crypto.randomBytes(32)); write(this.data, a); this.mtime = this.fileTime(); }
    this.a = a;
    const env = envPasscode();
    this.source = env ? "compose" : "screen";
    if (env && env.open) { this.open = true; this.stored = null; this.gen = a.generation; }
    else if (env) {
      this.open = false;
      // the generation follows the passcode, so a new OPENSKY_PASSCODE signs every screen out
      this.envHash = crypto.createHash("sha256").update(env.passcode).digest();
      this.gen = a.generation * 1000003 + this.envHash.readUInt32BE(0) % 1000003;
    } else { this.open = a.open; this.stored = a.passcode; this.gen = a.generation; }
    this.envPass = env && !env.open ? env.passcode : null;
  }

  fileTime() { try { return fs.statSync(fileOf(this.data)).mtimeMs; } catch (e) { return 0; } }
  /* Settings (another process) may have changed the file: cheap to check on each request */
  fresh() { if (this.fileTime() !== this.mtime) this.load(); return this; }

  /* Nothing chosen yet: the first visit asks (unless the compose file decided). */
  needsChoice() { return this.source === "screen" && !this.open && !this.stored; }
  needsPasscode() { return !this.open; }

  /* The same, without holding up everything else while scrypt works (the gate answers other screens meanwhile). */
  checkAsync(passcode) {
    if (this.envPass != null) return Promise.resolve(this.check(passcode));
    const m = /^s1\$([\w-]+)\$([\w-]+)$/.exec(this.stored || "");
    if (!m) return Promise.resolve(false);
    const want = Buffer.from(m[2], "base64url");
    return new Promise((resolve) => crypto.scrypt(String(passcode).normalize("NFC"), Buffer.from(m[1], "base64url"), want.length, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p },
      (e, got) => resolve(!e && crypto.timingSafeEqual(want, got))));
  }

  check(passcode) {
    if (this.envPass != null) {
      const a = crypto.createHash("sha256").update(String(passcode)).digest();
      return crypto.timingSafeEqual(a, this.envHash);
    }
    return matches(passcode, this.stored);
  }

  /* The family's choice (first visit, or Settings): a passcode, or open (passcode null). Signs every screen out. */
  choose(passcode) {
    if (this.source === "compose") throw new Error("The passcode is set in the container's settings (OPENSKY_PASSCODE) — change it there");
    if (passcode != null) { const p = problem(passcode); if (p) throw new Error(p); }
    const a = read(this.data);
    a.secret = a.secret || this.a.secret;
    a.passcode = passcode == null ? null : hash(passcode);
    a.open = passcode == null;
    a.generation = (a.generation || 1) + 1;
    write(this.data, a);
    this.load();
  }

  signOutAll() {
    const a = read(this.data);
    a.secret = a.secret || this.a.secret;
    a.generation = (a.generation || 1) + 1;
    write(this.data, a);
    this.load();
  }

  sign(id, gen) { return crypto.createHmac("sha256", this.a.secret).update(`${id}.${gen}`).digest("base64url").slice(0, 32); }

  /* A cookie value for a screen (a new id unless it already has one). */
  cookieFor(id) {
    id = /^[\w-]{16,32}$/.test(id || "") ? id : b64u(crypto.randomBytes(12));
    return { id, value: `${id}.${this.gen}.${this.sign(id, this.gen)}` };
  }

  /* The screen a cookie value belongs to: { id, valid } — valid = signed and from the current generation.
   * An open screen only needs a well-formed id (it's how OpenSky tells screens apart, not a lock). */
  read(value) {
    const m = /^([\w-]{16,32})\.(\d+)\.([\w-]{32})$/.exec(value || "");
    if (!m) return { id: null, valid: this.open };
    const ok = Number(m[2]) === this.gen && crypto.timingSafeEqual(Buffer.from(m[3]), Buffer.from(this.sign(m[1], Number(m[2]))));
    return { id: m[1], valid: ok || this.open };
  }
}

function cookieHeader(value, { secure }) {
  return `${COOKIE}=${value}; Path=/; Max-Age=${MAX_AGE_DAYS * 86400}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}

function parseCookies(header) {
  const out = {};
  // the first of two cookies with one name counts (as browsers list the closest match first, and as lib/screens.js reads it)
  String(header || "").split(";").forEach((p) => { const i = p.indexOf("="), k = i > 0 ? p.slice(0, i).trim() : ""; if (k && !Object.prototype.hasOwnProperty.call(out, k)) out[k] = p.slice(i + 1).trim(); });
  return out;
}

module.exports = { Access, COOKIE, MIN_LENGTH, problem, cookieHeader, parseCookies, envPasscode, fileOf };
