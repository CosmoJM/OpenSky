/* First-run settings, shared by the Pi's installer (tools/first-run.js) and the container's first visit (docker/gate.js):
 * the example settings, a town lookup (Open-Meteo's free geocoding: no key, no account) and the defaults that follow
 * from the town's country (units, clock, first day of the week, public holidays, time zone).
 */
"use strict";
const fs = require("fs");
const path = require("path");

const REPO = path.resolve(__dirname, "..");
const GEOCODE = process.env.OPENSKY_GEOCODE_URL || "https://geocoding-api.open-meteo.com/v1/search";

// Countries that mostly use °F / miles and a 12-hour clock
const IMPERIAL = ["US", "LR", "MM"];
const CLOCK12 = ["US", "CA", "AU", "NZ", "PH", "IN", "PK", "EG", "SA", "MX", "CO"];
const SUNDAY_FIRST = ["US", "CA", "MX", "BR", "JP", "PH", "IL", "SA", "IN", "ZA", "AU"];

async function findPlace(name) {
  const res = await fetch(`${GEOCODE}?name=${encodeURIComponent(name)}&count=5&language=en&format=json`, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return ((await res.json()).results || []).map((r) => ({
    label: [r.name, r.admin1, r.country].filter(Boolean).join(", "),
    name: r.admin1 && r.country_code === "US" ? `${r.name}, ${usState(r.admin1)}` : [r.name, r.country].filter(Boolean).join(", "),
    latitude: Math.round(r.latitude * 10000) / 10000, longitude: Math.round(r.longitude * 10000) / 10000,
    country: r.country_code, timezone: r.timezone
  }));
}

const STATES = { Alabama: "AL", Alaska: "AK", Arizona: "AZ", Arkansas: "AR", California: "CA", Colorado: "CO", Connecticut: "CT", Delaware: "DE", Florida: "FL", Georgia: "GA", Hawaii: "HI", Idaho: "ID", Illinois: "IL", Indiana: "IN", Iowa: "IA", Kansas: "KS", Kentucky: "KY", Louisiana: "LA", Maine: "ME", Maryland: "MD", Massachusetts: "MA", Michigan: "MI", Minnesota: "MN", Mississippi: "MS", Missouri: "MO", Montana: "MT", Nebraska: "NE", Nevada: "NV", "New Hampshire": "NH", "New Jersey": "NJ", "New Mexico": "NM", "New York": "NY", "North Carolina": "NC", "North Dakota": "ND", Ohio: "OH", Oklahoma: "OK", Oregon: "OR", Pennsylvania: "PA", "Rhode Island": "RI", "South Carolina": "SC", "South Dakota": "SD", Tennessee: "TN", Texas: "TX", Utah: "UT", Vermont: "VT", Virginia: "VA", Washington: "WA", "West Virginia": "WV", Wisconsin: "WI", Wyoming: "WY", "District of Columbia": "DC" };
const usState = (s) => STATES[s] || s;

// Do two time zones show the same time all year (e.g. America/Toronto and America/New_York)?
function sameClock(a, b) {
  const offset = (tz, d) => new Date(d.toLocaleString("en-US", { timeZone: tz })).getTime();
  try {
    const y = new Date().getFullYear();
    return [new Date(y, 0, 15), new Date(y, 6, 15)].every((d) => offset(a, d) === offset(b, d));
  } catch (e) { return a === b; }
}

function applyPlace(s, place) {
  s.location = { name: place.name, latitude: place.latitude, longitude: place.longitude };
  const c = place.country;
  s.locale.units = IMPERIAL.includes(c) ? "imperial" : "metric";
  s.locale.timeFormat = CLOCK12.includes(c) ? 12 : 24;
  s.locale.firstDayOfWeek = SUNDAY_FIRST.includes(c) ? 0 : 1;
  s.locale.country = c;
  if (place.timezone) s.locale.timezone = place.timezone;   // the container's clock follows it (docker/supervisor.js)
  s.calendar.holidays = c;   // public holidays of that country (US: Google's list; others: Nager.Date)
  if (c !== "US") {
    s.header.sports = { league: "nfl", team: "" };
    s.locale.locale = c === "GB" ? "en-GB" : c === "CA" ? "en-CA" : c === "AU" ? "en-AU" : "en-US";
  }
}

/* A new settings object from the example (never written here). */
function exampleSettings() {
  const s = JSON.parse(fs.readFileSync(path.join(REPO, "config", "opensky.example.json"), "utf8"));
  s._readme = "OpenSky settings — edit freely (see docs/configure.md), then: opensky restart. No passwords or API keys here — those go in secrets.json.";
  return s;
}

module.exports = { GEOCODE, findPlace, applyPlace, sameClock, exampleSettings, usState };
