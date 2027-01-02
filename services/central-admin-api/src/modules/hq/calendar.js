"use strict";

// Time rules: working-time deadlines on an immutable calendar revision, and
// recurrence by local slot with explicit daylight-saving behaviour.

const { hqError } = require("../../shared/hq/request-errors");

const formatters = new Map();
function parts(instant, zone) {
  if (!formatters.has(zone)) formatters.set(zone, new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }));
  const p = Object.fromEntries(formatters.get(zone).formatToParts(instant).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, min: +p.minute, s: +p.second };
}
const asUtc = (p) => Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s || 0);
const offset = (instant, zone) => asUtc(parts(instant, zone)) - Math.floor(instant.getTime() / 1000) * 1000;
const pad = (n) => String(n).padStart(2, "0");
const localDate = (instant, zone) => { const p = parts(instant, zone); return `${p.y}-${pad(p.m)}-${pad(p.d)}`; };

// Local wall time -> UTC. Ambiguous hour: the earlier instant. Missing hour:
// the next valid minute after the gap.
function zoned(date, time, zone) {
  const [y, m, d] = date.split("-").map(Number);
  const [h, min] = time.split(":").map(Number);
  const wall = Date.UTC(y, m - 1, d, h, min);
  const candidates = [...new Set([offset(new Date(wall - 86_400_000), zone), offset(new Date(wall + 86_400_000), zone)])]
    .map((o) => new Date(wall - o)).filter((i) => asUtc(parts(i, zone)) === wall).sort((a, b) => a - b);
  if (candidates.length) return candidates[0];
  const before = wall - offset(new Date(wall - 86_400_000), zone);
  let low = before - 3 * 3_600_000;
  let high = before + 3 * 3_600_000;
  const start = offset(new Date(low), zone);
  while (high - low > 60_000) { // the transition minute
    const mid = Math.floor((low + high) / 2 / 60_000) * 60_000;
    if (offset(new Date(mid), zone) === start) low = mid; else high = mid;
  }
  return new Date(high);
}

// Is the local time inside { from, to }? The period may cross midnight.
function isQuiet(hours, instant, zone) {
  if (!hours?.from || !hours?.to || hours.from === hours.to) return false;
  const p = parts(instant, zone);
  const now = `${pad(p.h)}:${pad(p.min)}`;
  return hours.from < hours.to ? now >= hours.from && now < hours.to : now >= hours.from || now < hours.to;
}

const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const weekdayOf = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();

// Next local slot strictly after `after`. Returns { slot, at }.
function nextOccurrence(schedule, after) {
  const { zone, frequency, interval, localTime, weekday, monthDay, startsAt, stopAt } = schedule;
  const anchor = localDate(startsAt, zone);
  const floor = new Date(Math.max(after.getTime(), startsAt.getTime() - 1));
  let date = localDate(floor, zone);
  for (let i = 0; i < 3700; i += 1, date = addDays(date, 1)) {
    if (date < anchor) continue;
    let due;
    if (frequency === "DAILY") due = Math.round((Date.parse(date) - Date.parse(anchor)) / 86_400_000) % interval === 0;
    else if (frequency === "WEEKLY") {
      const week = (d) => Math.floor((Date.parse(d) / 86_400_000 + 3) / 7);
      due = weekdayOf(date) === weekday && (week(date) - week(anchor)) % interval === 0;
    } else {
      const [y, m, d] = date.split("-").map(Number);
      const [ay, am] = anchor.split("-").map(Number);
      const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
      due = d === Math.min(monthDay, last) && ((y - ay) * 12 + m - am) % interval === 0;
    }
    if (!due) continue;
    const at = zoned(date, localTime, zone);
    if (at <= floor) continue;
    if (stopAt && at >= stopAt) return null;
    return { slot: `${date}T${localTime}`, at };
  }
  return null;
}

// periods: { "1": [["09:00","17:00"]], ... } keyed by weekday 0-6.
function workingDeadline(version, start, minutes) {
  let left = minutes * 60_000;
  let date = localDate(start, version.zone);
  const holidays = new Set(version.holidays.map((h) => h.date || h));
  for (let i = 0; i < 800; i += 1, date = addDays(date, 1)) {
    if (holidays.has(date)) continue;
    for (const { from, to } of version.weekdayPeriods[String(weekdayOf(date))] || []) {
      const open = Math.max(zoned(date, from, version.zone).getTime(), start.getTime());
      const close = zoned(date, to, version.zone).getTime();
      if (close <= open) continue;
      if (close - open >= left) return new Date(open + left);
      left -= close - open;
    }
  }
  throw hqError("ROUTE_UNAVAILABLE", "The business calendar has no working time");
}

async function calendarAt(hq, calendarId, at) {
  return hq.db.hqCalendarVersion.findFirst({ where: { entityId: hq.entityId, calendarId, validFrom: { lte: at }, OR: [{ validTo: null }, { validTo: { gt: at } }] }, orderBy: { revision: "desc" } });
}

// Deadlines are stored in UTC and never recomputed when a calendar changes.
async function addWorkingMinutes(hq, calendarId, start, minutes) {
  if (!calendarId) return new Date(start.getTime() + minutes * 60_000);
  const version = await calendarAt(hq, calendarId, start);
  if (!version) throw hqError("ROUTE_UNAVAILABLE", "No business calendar is in force");
  return workingDeadline(version, start, minutes);
}

module.exports = { isQuiet, zoned, parts, localDate, nextOccurrence, workingDeadline, addWorkingMinutes, calendarAt, addDays };
