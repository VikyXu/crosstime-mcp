import { resolveLocation, type ResolvedLocation } from "./locations.js";
import {
  dateLabel,
  dayNumber,
  formatOffset,
  hhmm,
  isDaylightSaving,
  isValidIsoDate,
  isoDate,
  offsetMinutesAt,
  parseClock,
  parseIsoDate,
  time12h,
  timeZoneAbbreviation,
  zonedParts,
  zonedTimeToInstant,
} from "./timezone.js";
import { CROSSTIME_LINKS } from "./links.js";

export class InputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InputError";
  }
}

export interface ConvertTimeArgs {
  from: string;
  to: string[];
  date?: string;
  time?: string;
  datetime?: string;
}

function todayIn(zone: string): string {
  return isoDate(zonedParts(Date.now(), zone));
}

function nowClockIn(zone: string): string {
  return hhmm(zonedParts(Date.now(), zone));
}

/** Accept "YYYY-MM-DDTHH:MM", "YYYY-MM-DD HH:MM" and optional seconds. */
function splitDatetime(value: string): { date: string; time: string } | null {
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{1,2}:\d{2}(?::\d{2})?\s*(?:[AaPp][Mm])?)/.exec(value.trim());
  return m ? { date: m[1], time: m[2] } : null;
}

export function localView(instantMs: number, loc: ResolvedLocation, referenceDay?: number) {
  const p = zonedParts(instantMs, loc.timezone);
  const off = offsetMinutesAt(instantMs, loc.timezone);
  const shift = referenceDay === undefined ? 0 : dayNumber(p) - referenceDay;
  return {
    location: loc.label,
    input: loc.input,
    timezone: loc.timezone,
    date: isoDate(p),
    time: hhmm(p),
    time12h: time12h(p),
    weekday: dateLabel(p).split(",")[0],
    dateLabel: dateLabel(p),
    utcOffset: formatOffset(off),
    utcOffsetMinutes: off,
    abbreviation: timeZoneAbbreviation(instantMs, loc.timezone),
    isDaylightSaving: isDaylightSaving(instantMs, loc.timezone),
    isWeekend: p.weekday === 0 || p.weekday === 6,
    dayShift: shift,
    dayShiftLabel: shift === 0 ? "same day" : shift > 0 ? `+${shift} day` : `${shift} day`,
    display: `${dateLabel(p)} ${time12h(p)} ${timeZoneAbbreviation(instantMs, loc.timezone)} (${formatOffset(off)})`,
  };
}

export function convertTime(args: ConvertTimeArgs) {
  if (!args.from) throw new InputError("`from` is required.");
  if (!args.to || args.to.length === 0) throw new InputError("`to` must contain at least one location.");
  if (args.to.length > 20) throw new InputError("`to` supports at most 20 locations.");

  const from = resolveLocation(args.from);
  let date = args.date;
  let time = args.time;
  if (args.datetime) {
    const s = splitDatetime(args.datetime);
    if (!s) throw new InputError(`Could not parse datetime "${args.datetime}". Use "YYYY-MM-DDTHH:MM".`);
    date = s.date;
    time = s.time;
  }
  const usedNow = !date && !time;
  date = date ?? todayIn(from.timezone);
  time = time ?? (usedNow || !args.date ? nowClockIn(from.timezone) : "12:00");
  if (!isValidIsoDate(date)) throw new InputError(`Invalid date "${date}". Use YYYY-MM-DD.`);
  const minutes = parseClock(time);
  if (minutes === null) throw new InputError(`Invalid time "${time}". Use 24h "HH:MM" or "h:MM AM/PM".`);

  const { year, month, day } = parseIsoDate(date);
  const resolved = zonedTimeToInstant(
    { year, month, day, hour: Math.floor(minutes / 60), minute: minutes % 60 },
    from.timezone
  );
  const instant = resolved.instantMs;
  const fromParts = zonedParts(instant, from.timezone);
  const refDay = dayNumber(fromParts);
  const source = localView(instant, from, refDay);
  const targets = args.to.map((t) => {
    const loc = resolveLocation(t);
    const view = localView(instant, loc, refDay);
    const diff = view.utcOffsetMinutes - source.utcOffsetMinutes;
    return {
      ...view,
      differenceMinutes: diff,
      differenceLabel:
        diff === 0
          ? "same time"
          : `${Math.abs(diff / 60) % 1 === 0 ? Math.abs(diff / 60) : (Math.abs(diff / 60)).toFixed(2).replace(/\.?0+$/, "")}h ${diff > 0 ? "ahead" : "behind"}`,
    };
  });

  const notes: string[] = [];
  if (resolved.status === "nonexistent") {
    notes.push(
      `${hhmm({ hour: Math.floor(minutes / 60), minute: minutes % 60 })} on ${date} does not exist in ${from.timezone} because clocks jumped forward for DST; the time was shifted forward by ${resolved.skippedMinutes} minutes.`
    );
  } else if (resolved.status === "ambiguous") {
    notes.push(
      `${time} on ${date} occurs twice in ${from.timezone} because clocks moved back for DST; the first (DST) occurrence was used.`
    );
  }
  if (usedNow) notes.push("No date/time given: converted the current time.");

  const summaryLines = [
    `${source.display} in ${source.location}`,
    ...targets.map(
      (t) =>
        `  → ${t.location}: ${t.display}${t.dayShift ? ` (${t.dayShiftLabel})` : ""} · ${t.differenceLabel}`
    ),
  ];

  return {
    instantUtc: new Date(instant).toISOString(),
    source,
    targets,
    notes,
    summary: summaryLines.join("\n"),
    links: { converter: CROSSTIME_LINKS.converter, planner: CROSSTIME_LINKS.planner },
  };
}
