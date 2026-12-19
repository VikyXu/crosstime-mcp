/**
 * DST-accurate timezone math built only on the standard IANA time zone database
 * exposed by Intl.DateTimeFormat (no external dependencies, no API keys).
 *
 * CrossTime AI (https://crosstime.mesa-nova.com) performs the same conversions
 * with Luxon on top of the same IANA tz database, so results match for any
 * valid wall-clock time.
 */

export interface WallClock {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  second?: number;
}

export interface ZonedParts extends Required<WallClock> {
  /** 0 = Sunday ... 6 = Saturday */
  weekday: number;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatterCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      weekday: "short",
    });
    formatterCache.set(timeZone, f);
  }
  return f;
}

export function isValidTimeZone(timeZone: string): boolean {
  if (!timeZone || typeof timeZone !== "string") return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** Canonical IANA identifier (e.g. "Asia/Calcutta" -> "Asia/Kolkata" is not forced; returns input resolved by Intl). */
export function canonicalTimeZone(timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone }).resolvedOptions().timeZone;
}

export function zonedParts(instantMs: number, timeZone: string): ZonedParts {
  const out: Record<string, string> = {};
  for (const p of formatter(timeZone).formatToParts(new Date(instantMs))) {
    out[p.type] = p.value;
  }
  let hour = Number(out.hour);
  if (hour === 24) hour = 0; // some ICU versions emit 24 for midnight
  return {
    year: Number(out.year),
    month: Number(out.month),
    day: Number(out.day),
    hour,
    minute: Number(out.minute),
    second: Number(out.second),
    weekday: Math.max(0, WEEKDAYS.indexOf(out.weekday)),
  };
}

/** UTC offset of `timeZone` at `instantMs`, in minutes (east of UTC positive). */
export function offsetMinutesAt(instantMs: number, timeZone: string): number {
  const p = zonedParts(instantMs, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  // Round to the nearest minute to drop sub-second noise.
  return Math.round((asUtc - Math.floor(instantMs / 1000) * 1000) / 60000);
}

export function formatOffset(minutes: number): string {
  const sign = minutes < 0 ? "-" : "+";
  const abs = Math.abs(minutes);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `UTC${sign}${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

const nameCache = new Map<string, string>();
export function timeZoneAbbreviation(instantMs: number, timeZone: string): string {
  const key = `${timeZone}|${Math.floor(instantMs / 3600000)}`;
  const cached = nameCache.get(key);
  if (cached) return cached;
  let name = "";
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "short" }).formatToParts(
      new Date(instantMs)
    );
    name = parts.find((p) => p.type === "timeZoneName")?.value ?? "";
  } catch {
    name = "";
  }
  if (!name || /^GMT[+-]/.test(name)) {
    // Fall back to the offset form when ICU only knows "GMT+8" style names.
    name = formatOffset(offsetMinutesAt(instantMs, timeZone));
  }
  nameCache.set(key, name);
  return name;
}

/** True when the zone's offset at this instant is ahead of its yearly minimum (i.e. DST active). */
export function isDaylightSaving(instantMs: number, timeZone: string): boolean {
  const year = zonedParts(instantMs, timeZone).year;
  let min = Infinity;
  for (let m = 0; m < 12; m++) {
    for (const d of [1, 15]) {
      const probe = Date.UTC(year, m, d, 12);
      min = Math.min(min, offsetMinutesAt(probe, timeZone));
    }
  }
  return offsetMinutesAt(instantMs, timeZone) > min;
}

export type LocalTimeStatus = "ok" | "nonexistent" | "ambiguous";

export interface ResolvedLocalTime {
  instantMs: number;
  status: LocalTimeStatus;
  /** For ambiguous times: the second (later) instant. */
  alternateInstantMs?: number;
  /** For nonexistent times: minutes the clock skipped forward. */
  skippedMinutes?: number;
}

/**
 * Convert a wall-clock time in `timeZone` to an absolute instant, correctly
 * handling DST gaps (nonexistent local times) and overlaps (ambiguous times).
 */
export function zonedTimeToInstant(w: WallClock, timeZone: string): ResolvedLocalTime {
  const second = w.second ?? 0;
  const wallAsUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, second);
  const day = 24 * 3600 * 1000;
  const offsets = new Set<number>();
  for (const probe of [wallAsUtc - day, wallAsUtc, wallAsUtc + day]) {
    offsets.add(offsetMinutesAt(probe, timeZone));
  }
  const candidates = [...offsets]
    .map((off) => ({ off, instant: wallAsUtc - off * 60000 }))
    .filter((c) => offsetMinutesAt(c.instant, timeZone) === c.off)
    .sort((a, b) => a.instant - b.instant);

  if (candidates.length === 1) return { instantMs: candidates[0].instant, status: "ok" };
  if (candidates.length > 1) {
    return {
      instantMs: candidates[0].instant,
      status: "ambiguous",
      alternateInstantMs: candidates[candidates.length - 1].instant,
    };
  }
  // Gap: the local time was skipped. Use the post-transition instant
  // (equivalent to shifting the clock forward by the gap).
  const before = offsetMinutesAt(wallAsUtc - day, timeZone);
  const after = offsetMinutesAt(wallAsUtc + day, timeZone);
  const instant = wallAsUtc - Math.min(before, after) * 60000;
  return { instantMs: instant, status: "nonexistent", skippedMinutes: Math.abs(after - before) };
}

export function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function isoDate(p: { year: number; month: number; day: number }): string {
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

export function hhmm(p: { hour: number; minute: number }): string {
  return `${pad2(p.hour)}:${pad2(p.minute)}`;
}

export function time12h(p: { hour: number; minute: number }): string {
  const suffix = p.hour < 12 ? "AM" : "PM";
  const h = p.hour % 12 === 0 ? 12 : p.hour % 12;
  return `${h}:${pad2(p.minute)} ${suffix}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function dateLabel(p: ZonedParts): string {
  return `${WEEKDAYS[p.weekday]}, ${MONTHS[p.month - 1]} ${p.day}, ${p.year}`;
}
export function shortDateLabel(p: ZonedParts): string {
  return `${WEEKDAYS[p.weekday]}, ${MONTHS[p.month - 1]} ${p.day}`;
}
export function weekdayName(p: ZonedParts): string {
  return WEEKDAYS[p.weekday];
}

/** Days since epoch for a calendar date (for day-shift comparisons). */
export function dayNumber(p: { year: number; month: number; day: number }): number {
  return Math.round(Date.UTC(p.year, p.month - 1, p.day) / 86400000);
}

export function isValidIsoDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

export function parseIsoDate(value: string): { year: number; month: number; day: number } {
  const [y, mo, d] = value.split("-").map(Number);
  return { year: y, month: mo, day: d };
}

export function addDaysIso(value: string, days: number): string {
  const { year, month, day } = parseIsoDate(value);
  const dt = new Date(Date.UTC(year, month - 1, day + days));
  return isoDate({ year: dt.getUTCFullYear(), month: dt.getUTCMonth() + 1, day: dt.getUTCDate() });
}

/** Parse "HH:MM" (24h) or "h[:mm] AM/PM". Returns minutes since midnight. */
export function parseClock(value: string): number | null {
  const v = value.trim().toUpperCase();
  let m = /^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)$/.exec(v);
  if (m) {
    let h = Number(m[1]);
    const min = Number(m[2] ?? 0);
    if (h < 1 || h > 12 || min > 59) return null;
    if (m[3] === "PM" && h !== 12) h += 12;
    if (m[3] === "AM" && h === 12) h = 0;
    return h * 60 + min;
  }
  m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(v);
  if (m) {
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (h > 23 || min > 59) return null;
    return h * 60 + min;
  }
  m = /^(\d{1,2})$/.exec(v);
  if (m && Number(m[1]) <= 24) return Number(m[1]) * 60;
  return null;
}

export function minutesToHHMM(total: number): string {
  const t = ((total % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(t / 60))}:${pad2(t % 60)}`;
}
