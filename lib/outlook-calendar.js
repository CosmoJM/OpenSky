/* OpenSky Outlook / Microsoft 365 calendars (server side) — read AND change them through Microsoft Graph.
 *
 * Sign-in: Microsoft's "enter a code" sign-in (device code), guided from the phone setup page:
 *   1. the family registers their own app in Microsoft Entra (portal.azure.com → App registrations; personal and work
 *      accounts; "Allow public client flows" = Yes; permission Calendars.ReadWrite) — docs/outlook-calendar.md;
 *   2. phone setup: paste its Application (client) ID → OpenSky shows a code and microsoft.com/devicelogin → sign in
 *      on any phone or computer → the phone page waits (pollSignIn) → the refresh token is saved in secrets.json.
 *   Microsoft hands out a new refresh token every time one is used; OpenSky saves it each time (lib/secrets.js).
 * Scopes: Calendars.ReadWrite (and offline_access to stay signed in) — nothing else.
 *
 * secrets.json → outlook: { clientId, tenant?, refreshToken }   (one Microsoft account, any number of its calendars)
 * Calendar sources (opensky.json): { name, type: "outlook", calendarId: "<id>" | "default" }
 */
const path = require("path");
const { secret, setSecret } = require(path.join(__dirname, "secrets.js"));

const LOGIN = () => process.env.OPENSKY_MS_LOGIN_URL || "https://login.microsoftonline.com";
const GRAPH = () => process.env.OPENSKY_MS_GRAPH_URL || "https://graph.microsoft.com/v1.0";
const SCOPE = "offline_access Calendars.ReadWrite";

class OutlookError extends Error { constructor(m, status) { super(m); this.status = status; } }
const tenantOf = (t) => (/^(common|consumers|organizations|[0-9a-f-]{36}|[\w.-]+\.onmicrosoft\.com)$/i.test(String(t || "")) ? String(t) : "common");
const okClient = (id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id || "").trim());

async function form(url, body) {
  let r;
  try { r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body), signal: AbortSignal.timeout(15000) }); }
  catch (e) { throw new OutlookError("Can't reach Microsoft. Check the internet and try again.", 502); }
  return { status: r.status, d: await r.json().catch(() => ({})) };
}

/* ---------------- sign-in (device code) ---------------- */
/** Start: { userCode, verificationUri, expiresIn, interval, deviceCode } — keep deviceCode on the Pi. */
async function startSignIn(clientId, tenant) {
  if (!okClient(clientId)) throw new OutlookError("That doesn't look like an Application (client) ID — it's like 1a2b3c4d-…-…", 400);
  const { status, d } = await form(`${LOGIN()}/${tenantOf(tenant)}/oauth2/v2.0/devicecode`, { client_id: clientId.trim(), scope: SCOPE });
  if (status !== 200 || !d.device_code) {
    if (/AADSTS7000218|public client/i.test(d.error_description || "")) throw new OutlookError("Turn on \"Allow public client flows\" for your app (Authentication page), then try again", 400);
    if (/AADSTS700016|not found/i.test(d.error_description || "")) throw new OutlookError("Microsoft doesn't know that Application ID — check it in your app registration", 400);
    throw new OutlookError(`Microsoft sign-in couldn't start (${d.error || status})`, 502);
  }
  return { userCode: d.user_code, verificationUri: d.verification_uri || "https://microsoft.com/devicelogin", expiresIn: d.expires_in || 900, interval: d.interval || 5, deviceCode: d.device_code, clientId: clientId.trim(), tenant: tenantOf(tenant), started: Date.now() };
}

/** Ask once whether the person has finished: { done: true } (token saved), { waiting: true }, or an error. */
async function pollSignIn(pending) {
  if (!pending) throw new OutlookError("Start the Microsoft sign-in first", 400);
  if (Date.now() - pending.started > pending.expiresIn * 1000) throw new OutlookError("The code has expired — start again", 410);
  const { status, d } = await form(`${LOGIN()}/${pending.tenant}/oauth2/v2.0/token`, { grant_type: "urn:ietf:params:oauth:grant-type:device_code", client_id: pending.clientId, device_code: pending.deviceCode });
  if (status === 200 && d.refresh_token) {
    setSecret("outlook.clientId", pending.clientId);
    setSecret("outlook.tenant", pending.tenant);
    setSecret("outlook.refreshToken", d.refresh_token);
    cache = { token: d.access_token, until: Date.now() + (d.expires_in || 3000) * 1000 - 60000, key: d.refresh_token };
    return { done: true };
  }
  if (d.error === "authorization_pending" || d.error === "slow_down") return { waiting: true };
  if (d.error === "authorization_declined" || d.error === "access_denied") throw new OutlookError("The sign-in was declined — start again and accept", 403);
  if (d.error === "expired_token") throw new OutlookError("The code has expired — start again", 410);
  if (status === 200) throw new OutlookError("Microsoft didn't give a lasting sign-in — check that the app may use offline access", 400);
  throw new OutlookError(`Microsoft sign-in failed (${d.error || status})`, 502);
}

/* ---------------- API calls ---------------- */
let cache = { token: null, until: 0, key: null };

async function accessToken() {
  const refreshToken = secret("outlook.refreshToken"), clientId = secret("outlook.clientId");
  if (!refreshToken || !clientId) throw new OutlookError("Outlook isn't signed in yet — use phone setup → Calendars → Outlook", 401);
  if (cache.token && cache.key === refreshToken && Date.now() < cache.until) return cache.token;
  const { status, d } = await form(`${LOGIN()}/${tenantOf(secret("outlook.tenant"))}/oauth2/v2.0/token`, { grant_type: "refresh_token", refresh_token: refreshToken, client_id: clientId, scope: SCOPE });
  if (status !== 200) {
    if (d.error === "invalid_grant") throw new OutlookError("The Outlook sign-in has expired — sign in again from phone setup → Calendars", 401);
    throw new OutlookError(`Outlook sign-in failed (${d.error || status})`, 502);
  }
  // Microsoft replaces the refresh token: keep the new one (or the next restart can't sign in)
  if (d.refresh_token && d.refresh_token !== refreshToken) { try { setSecret("outlook.refreshToken", d.refresh_token); } catch (e) { console.error(`[OpenSky] Outlook: couldn't save the new sign-in (${e.message})`); } }
  cache = { token: d.access_token, until: Date.now() + (d.expires_in || 3000) * 1000 - 60000, key: d.refresh_token || refreshToken };
  return cache.token;
}

async function api(method, url, body, retried) {
  const token = await accessToken();
  const full = url.startsWith("http") ? url : `${GRAPH()}${url}`;
  if (!full.startsWith(GRAPH())) throw new OutlookError("Unexpected address from Microsoft", 502);   // (next pages come as full addresses)
  let r;
  try {
    r = await fetch(full, { method, signal: AbortSignal.timeout(25000),
      headers: { Authorization: `Bearer ${token}`, Prefer: 'outlook.timezone="UTC"', ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  } catch (e) { throw new OutlookError("Can't reach Outlook. Check the internet and try again.", 502); }
  if (r.status === 401 && !retried) { cache.until = 0; return api(method, url, body, true); }
  if (r.status === 204) return null;
  const d = await r.json().catch(() => ({}));
  if (r.status === 403) throw new OutlookError("Outlook refused that (check the app's Calendars.ReadWrite permission, and that this calendar can be changed)", 403);
  if (r.status === 404) throw new OutlookError("That calendar or event wasn't found in Outlook (it may have just been changed)", 404);
  if (r.status === 429) throw new OutlookError("Outlook asked to slow down — try again in a minute", 429);
  if (!r.ok) throw new OutlookError(`Outlook error (${(d.error && d.error.message) || r.status})`, 502);
  return d;
}

const calPath = (id) => (!id || id === "default" ? "/me/calendar" : `/me/calendars/${encodeURIComponent(id)}`);

async function listCalendars() {
  const out = [];
  let next = "/me/calendars?$top=100&$select=id,name,canEdit,hexColor,isDefaultCalendar", pages = 0;
  while (next && pages++ < 10) {
    const d = await api("GET", next);
    out.push(...(d.value || []).map((c) => ({ id: c.id, name: c.name, canEdit: c.canEdit !== false, color: c.hexColor && /^#[0-9a-f]{6}$/i.test(c.hexColor) ? c.hexColor : null, primary: !!c.isDefaultCalendar })));
    next = d["@odata.nextLink"] || null;
  }
  return out;
}

// Graph gives "2026-12-14T17:00:00.0000000" in UTC (Prefer header); an all-day event: midnight to midnight
const utc = (s) => new Date(/Z$|[+-]\d\d:\d\d$/.test(s) ? s : `${s}Z`).getTime();
const localDay = (s) => { const [y, m, d] = String(s).slice(0, 10).split("-").map(Number); return new Date(y, m - 1, d).getTime(); };

function toMM(e) {
  const allDay = !!e.isAllDay;
  const start = allDay ? localDay(e.start.dateTime) : utc(e.start.dateTime), end = allDay ? localDay(e.end.dateTime) : utc(e.end.dateTime);
  const where = e.location && e.location.displayName;
  return { title: e.subject || "(no title)", startDate: String(start), endDate: String(end), fullDayEvent: allDay, recurringEvent: e.type === "occurrence" || e.type === "exception",
    class: "PUBLIC", firstYear: new Date(start).getFullYear(), location: where || false, geo: false, description: e.bodyPreview || false };
}

async function events(calendarId, from, to) {
  const out = [];
  const q = new URLSearchParams({ startDateTime: new Date(from).toISOString(), endDateTime: new Date(to).toISOString(), $top: "500", $select: "id,subject,start,end,isAllDay,location,bodyPreview,type,isCancelled" });
  let next = `${calPath(calendarId)}/calendarView?${q}`, pages = 0;
  while (next && pages++ < 20) {
    const d = await api("GET", next);
    out.push(...(d.value || []).filter((e) => !e.isCancelled && e.start && e.end));
    next = d["@odata.nextLink"] || null;
  }
  return out;
}

async function mmEvents(calendarId, from, to) { return (await events(calendarId, from, to)).map(toMM); }

/* ---------------- changes (the event editor) ---------------- */
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const graphTime = (d) => d.toISOString().replace(/\.\d{3}Z$/, "");

function body(data) {
  const title = String(data.title || "").trim();
  if (!title) throw new OutlookError("Please add a title", 400);
  const b = { subject: title };
  if ("description" in data) b.body = { contentType: "text", content: String(data.description || "") };
  if (data.allDay) {
    const s = String(data.startDate || "").slice(0, 10), e = String(data.endDate || "").slice(0, 10);
    if (!/^\d{4}-\d\d-\d\d$/.test(s) || !/^\d{4}-\d\d-\d\d$/.test(e) || e < s) throw new OutlookError("Please pick a start and end date", 400);
    const [y, m, d] = e.split("-").map(Number);
    // all day: midnight to midnight; the end is the day after the last day
    b.isAllDay = true;
    b.start = { dateTime: `${s}T00:00:00`, timeZone: "UTC" };
    b.end = { dateTime: `${ymd(new Date(y, m - 1, d + 1))}T00:00:00`, timeZone: "UTC" };
  } else {
    const s = new Date(data.startDate), e = new Date(data.endDate);
    if (isNaN(s) || isNaN(e)) throw new OutlookError("Please pick a start and end time", 400);
    if (e <= s) throw new OutlookError("End time must be after start time", 400);
    b.isAllDay = false;
    b.start = { dateTime: graphTime(s), timeZone: "UTC" }; b.end = { dateTime: graphTime(e), timeZone: "UTC" };
  }
  return b;
}

async function find(calendarId, ref) {
  const raw = ref.originalStart, want = /^\d+$/.test(String(raw)) ? Number(raw) : new Date(raw).getTime(), title = String(ref.originalTitle || "").trim();
  if (!title || isNaN(want)) throw new OutlookError("Which event?", 400);
  const around = await events(calendarId, want - 36 * 3600e3, want + 36 * 3600e3);
  const hit = around.find((e) => (e.subject || "").trim() === title && Math.abs(Number(toMM(e).startDate) - want) < 60000);
  if (!hit) throw new OutlookError("Event not found (it may have just been changed in Outlook)", 404);
  if (hit.type === "occurrence" || hit.type === "exception") throw new OutlookError("Repeating events can only be changed in Outlook", 409);
  return hit;
}

async function create(calendarId, data) { await api("POST", `${calPath(calendarId)}/events`, body(data)); }
async function update(calendarId, ref, data) { const e = await find(calendarId, ref); await api("PATCH", `/me/events/${encodeURIComponent(e.id)}`, body(data)); }
async function remove(calendarId, ref) { const e = await find(calendarId, ref); await api("DELETE", `/me/events/${encodeURIComponent(e.id)}`); }

module.exports = { startSignIn, pollSignIn, listCalendars, mmEvents, create, update, remove, OutlookError, toMM, body };
