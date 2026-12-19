/**
 * Meeting-time overlap scoring.
 *
 * The comfort tiers and hard-avoid policy follow CrossTime AI's protected
 * scheduling core (src/services/timezone/scheduling-policy.ts and scoring.ts in
 * VikyXu/crosstime-ai):
 *   - Tier A ideal business hours 08:00–18:00 (09:00–17:00 = 100, 12:00–13:00 = 82)
 *   - Tier B extended international 18:00–22:00 = 68
 *   - Tier C late tolerable 22:00–24:00 = 38
 *   - Tier D 00:00–01:00 = 22
 *   - Tier E hard-avoid 01:00–08:00 = 3 (slots rejected unless allowNight)
 *   - group atmosphere favours the weakest link and penalises pain concentration.
 */
import { resolveLocation, type ResolvedLocation } from "./locations.js";
import {
  formatOffset,
  hhmm,
  isValidIsoDate,
  isoDate,
  minutesToHHMM,
  offsetMinutesAt,
  parseClock,
  parseIsoDate,
  shortDateLabel,
  time12h,
  timeZoneAbbreviation,
  zonedParts,
  zonedTimeToInstant,
} from "./timezone.js";
import { InputError } from "./convert.js";
import { CROSSTIME_LINKS, buildPlannerLink, withSource } from "./links.js";

export interface WorkingHours {
  start: string;
  end: string;
}

export interface ParticipantInput {
  location: string;
  name?: string;
  workingHours?: WorkingHours;
  /** Relative importance, 0.1–5. Default 1. */
  weight?: number;
  /** Marks the organiser / VIP whose local daytime is protected. */
  priority?: boolean;
}

interface Participant {
  id: string;
  name: string;
  loc: ResolvedLocation;
  workStart: number; // minutes
  workEnd: number; // minutes
  customHours: boolean;
  weight: number;
  priority: boolean;
}

export function isHardAvoidZone(h: number): boolean {
  return h >= 1 && h < 8;
}

export function tierBusinessScore(h: number): number {
  if (isHardAvoidZone(h)) return 3;
  if (h >= 8 && h < 18) {
    if (h >= 12 && h < 13) return 82;
    if (h >= 9 && h < 17) return 100;
    return 94;
  }
  if (h >= 18 && h < 22) return 68;
  if (h >= 22 && h < 24) return 38;
  if (h >= 0 && h < 1) return 22;
  return 15;
}

function localHourPainLevel(h: number): number {
  if (h >= 1 && h < 8) return 95;
  if (h >= 8 && h < 9) return 18;
  if (h >= 9 && h < 18) return 0;
  if (h >= 18 && h < 20) return 22;
  if (h >= 20 && h < 22) return 38;
  if (h >= 22 || h < 1) return 58;
  return 30;
}

function inWindow(minuteOfDay: number, start: number, end: number): boolean {
  if (start === end) return true;
  if (start < end) return minuteOfDay >= start && minuteOfDay < end;
  return minuteOfDay >= start || minuteOfDay < end; // overnight window
}

/** Comfort 0–100 for a participant, evaluated at meeting start and end. */
function comfortFor(p: Participant, startMin: number, endMin: number, weekend: boolean): number {
  const hs = startMin / 60;
  const he = ((endMin - 1 + 1440) % 1440) / 60; // last minute of the meeting
  let comfort: number;
  if (!p.customHours) {
    comfort = Math.min(tierBusinessScore(hs), tierBusinessScore(he));
    if (p.priority) {
      if (hs >= 9 && hs < 17 && he >= 9 && he < 17) comfort += 25;
      else if (hs >= 18 || he >= 18 || hs < 8) comfort = Math.round(comfort * 0.6);
    }
  } else {
    const sIn = inWindow(startMin, p.workStart, p.workEnd);
    const eIn = inWindow((endMin - 1 + 1440) % 1440, p.workStart, p.workEnd);
    if (sIn && eIn) comfort = p.priority ? 100 : 96;
    else if (sIn || eIn) comfort = 55;
    else {
      // Outside declared hours: distance to the nearest edge decides how bad it is.
      const dist = Math.min(
        circularDistance(startMin, p.workStart, p.workEnd),
        circularDistance(endMin % 1440, p.workStart, p.workEnd)
      );
      comfort = dist <= 60 ? 50 : dist <= 120 ? 32 : 12;
    }
    if (isHardAvoidZone(hs) && !(sIn && eIn)) comfort = Math.min(comfort, 3);
  }
  if (weekend && !p.customHours) comfort = Math.max(0, comfort - 10);
  return Math.max(0, Math.min(100, comfort));
}

function circularDistance(m: number, start: number, end: number): number {
  if (inWindow(m, start, end)) return 0;
  const d1 = Math.min(Math.abs(m - start), 1440 - Math.abs(m - start));
  const d2 = Math.min(Math.abs(m - end), 1440 - Math.abs(m - end));
  return Math.min(d1, d2);
}

function comfortLabel(c: number, hardNight: boolean, inHours: boolean): string {
  if (inHours) return "within working hours";
  if (hardNight) return "overnight (avoid)";
  if (c >= 65) return "just outside working hours";
  if (c >= 40) return "early/late but tolerable";
  return "inconvenient";
}

/** True when the whole meeting lies inside the participant's working hours. */
function meetingInWorkingHours(p: Participant, startMs: number, endMs: number): boolean {
  const s = zonedParts(startMs, p.loc.timezone);
  const e = zonedParts(endMs, p.loc.timezone);
  const sm = s.hour * 60 + s.minute;
  const lastMinute = ((e.hour * 60 + e.minute - 1) + 1440) % 1440;
  return inWindow(sm, p.workStart, p.workEnd) && inWindow(lastMinute, p.workStart, p.workEnd);
}

function normalizeParticipants(inputs: ParticipantInput[]): Participant[] {
  if (!Array.isArray(inputs) || inputs.length < 2) {
    throw new InputError("Provide at least 2 participants.");
  }
  if (inputs.length > 10) throw new InputError("At most 10 participants are supported.");
  return inputs.map((raw, i) => {
    const input: ParticipantInput = typeof raw === "string" ? { location: raw } : raw;
    if (!input || !input.location) throw new InputError(`Participant #${i + 1} is missing "location".`);
    const loc = resolveLocation(input.location);
    let workStart = 9 * 60;
    let workEnd = 17 * 60;
    let customHours = false;
    if (input.workingHours) {
      const s = parseClock(input.workingHours.start);
      const e = parseClock(input.workingHours.end);
      if (s === null || e === null) {
        throw new InputError(`Invalid workingHours for ${loc.label}. Use "HH:MM".`);
      }
      workStart = s;
      workEnd = e;
      customHours = true;
    }
    const weight = input.weight === undefined ? 1 : Number(input.weight);
    if (!Number.isFinite(weight) || weight < 0.1 || weight > 5) {
      throw new InputError(`weight for ${loc.label} must be between 0.1 and 5.`);
    }
    return {
      id: String(i + 1),
      name: input.name?.trim() || loc.label.split(",")[0],
      loc,
      workStart,
      workEnd,
      customHours,
      weight,
      priority: Boolean(input.priority),
    };
  });
}

interface Candidate {
  startMs: number;
  endMs: number;
  score: number;
  comforts: number[];
  rejected: boolean;
  allInWorkingHours: boolean;
  organizerWeekend: boolean;
}

function evaluate(startMs: number, durationMin: number, ps: Participant[], organizer: Participant, allowNight: boolean): Candidate {
  const endMs = startMs + durationMin * 60000;
  const comforts: number[] = [];
  let rejected = false;
  let allIn = true;
  const hours: number[] = [];
  const orgParts = zonedParts(startMs, organizer.loc.timezone);
  const weekend = orgParts.weekday === 0 || orgParts.weekday === 6;

  for (const p of ps) {
    const s = zonedParts(startMs, p.loc.timezone);
    const e = zonedParts(endMs, p.loc.timezone);
    const sm = s.hour * 60 + s.minute;
    let em = e.hour * 60 + e.minute;
    if (isoDate(e) !== isoDate(s)) em += 1440;
    const pWeekend = s.weekday === 0 || s.weekday === 6;
    const c = comfortFor(p, sm, Math.min(em, sm + durationMin), pWeekend);
    comforts.push(c);
    hours.push(s.hour + s.minute / 60);
    const night = isHardAvoidZone(s.hour + s.minute / 60) || isHardAvoidZone(((e.hour * 60 + e.minute - 1 + 1440) % 1440) / 60);
    if (night && !allowNight && !(p.customHours && c >= 85)) rejected = true;
    const sIn = inWindow(sm, p.workStart, p.workEnd);
    const eIn = inWindow((endMs === startMs ? sm : (e.hour * 60 + e.minute - 1 + 1440) % 1440), p.workStart, p.workEnd);
    if (!(sIn && eIn)) allIn = false;
  }

  const weights = ps.map((p) => p.weight * (p.priority ? 1.5 : 1));
  const wSum = weights.reduce((a, b) => a + b, 0);
  const weightedAvg = comforts.reduce((a, c, i) => a + c * weights[i], 0) / wSum;
  const min = Math.min(...comforts);
  const max = Math.max(...comforts);
  const spread = max - min;
  const maxPain = Math.max(...hours.map(localHourPainLevel));
  let atmosphere = min * 0.5 + (comforts.reduce((a, b) => a + b, 0) / comforts.length) * 0.3 + (100 - maxPain) * 0.2;
  atmosphere += Math.max(0, 28 - spread * 0.42);
  if (min >= 55) atmosphere += 8;
  if (min >= 65 && spread <= 35) atmosphere += 10;
  let pain = 0;
  if (min < 45 && max >= 72) pain += (45 - min) * 1.15 + Math.max(0, spread - 22) * 0.75;
  if (min < 35) pain += (35 - min) * 1.4;

  let score = weightedAvg * 0.45 + atmosphere * 0.4 + min * 0.15 - pain * 0.22;
  if (orgParts.minute === 0) score += 1.5; // clean starts
  if (weekend) score -= 12;
  if (allIn) score += 4;
  score = Math.max(0, Math.min(100, score));
  return { startMs, endMs, score, comforts, rejected, allInWorkingHours: allIn, organizerWeekend: weekend };
}

function participantSlotView(p: Participant, c: Candidate, i: number) {
  const s = zonedParts(c.startMs, p.loc.timezone);
  const e = zonedParts(c.endMs, p.loc.timezone);
  const off = offsetMinutesAt(c.startMs, p.loc.timezone);
  const abbr = timeZoneAbbreviation(c.startMs, p.loc.timezone);
  const night = isHardAvoidZone(s.hour + s.minute / 60);
  const endNextDay = isoDate(e) !== isoDate(s);
  return {
    name: p.name,
    location: p.loc.label,
    timezone: p.loc.timezone,
    date: isoDate(s),
    weekday: shortDateLabel(s).split(",")[0],
    start: hhmm(s),
    end: hhmm(e),
    endDate: isoDate(e),
    utcOffset: formatOffset(off),
    abbreviation: abbr,
    isWeekend: s.weekday === 0 || s.weekday === 6,
    comfort: Math.round(c.comforts[i]),
    withinWorkingHours: meetingInWorkingHours(p, c.startMs, c.endMs),
    workingHours: minutesToHHMM(p.workStart) + "\u2013" + minutesToHHMM(p.workEnd),
    status: comfortLabel(c.comforts[i], night, meetingInWorkingHours(p, c.startMs, c.endMs)),
    display: `${shortDateLabel(s)} ${time12h(s)}–${time12h(e)}${endNextDay ? " (+1 day)" : ""} ${abbr}`,
  };
}

export interface FindBestMeetingTimesArgs {
  participants: ParticipantInput[];
  date?: string;
  durationMinutes?: number;
  /** Search granularity in minutes (15, 30 or 60). Default 30. */
  stepMinutes?: number;
  maxResults?: number;
  /** Allow slots where someone is between 01:00 and 08:00 local. Default false. */
  allowNight?: boolean;
  /** Minimum spacing between returned options, in minutes. Default 90. */
  minSpacingMinutes?: number;
}

export function findBestMeetingTimes(args: FindBestMeetingTimesArgs) {
  const ps = normalizeParticipants(args.participants);
  const priorityIdx = ps.findIndex((p) => p.priority);
  const organizer = priorityIdx >= 0 ? ps[priorityIdx] : ps[0];
  const date = args.date ?? isoDate(zonedParts(Date.now(), organizer.loc.timezone));
  if (!isValidIsoDate(date)) throw new InputError(`Invalid date "${date}". Use YYYY-MM-DD.`);
  const duration = args.durationMinutes ?? 60;
  if (!Number.isInteger(duration) || duration < 15 || duration > 480) {
    throw new InputError("durationMinutes must be an integer between 15 and 480.");
  }
  const step = args.stepMinutes ?? 30;
  if (![15, 30, 60].includes(step)) throw new InputError("stepMinutes must be 15, 30 or 60.");
  const maxResults = Math.max(1, Math.min(10, args.maxResults ?? 5));
  const spacing = args.minSpacingMinutes ?? 90;
  const allowNight = Boolean(args.allowNight);

  const { year, month, day } = parseIsoDate(date);
  const candidates: Candidate[] = [];
  let rejectedNight = 0;
  for (let m = 0; m < 1440; m += step) {
    const r = zonedTimeToInstant({ year, month, day, hour: Math.floor(m / 60), minute: m % 60 }, organizer.loc.timezone);
    if (r.status === "nonexistent") continue;
    // keep only instants whose organiser-local date is the reference date
    if (isoDate(zonedParts(r.instantMs, organizer.loc.timezone)) !== date) continue;
    const c = evaluate(r.instantMs, duration, ps, organizer, allowNight);
    if (c.rejected) {
      rejectedNight++;
      continue;
    }
    candidates.push(c);
  }
  candidates.sort((a, b) => b.score - a.score || a.startMs - b.startMs);

  // Pass 1: keep options well spaced. Pass 2 (only if too few): relax spacing to one step.
  // Pass 3 (only if still too few, e.g. many equally good contiguous slots): best remaining by score.
  const picked: Candidate[] = [];
  const addSpaced = (minGap: number) => {
    for (const c of candidates) {
      if (picked.length >= maxResults) break;
      if (picked.includes(c)) continue;
      if (picked.every((p) => Math.abs(p.startMs - c.startMs) >= minGap)) picked.push(c);
    }
  };
  addSpaced(spacing * 60000);
  if (picked.length < maxResults && spacing > step) addSpaced(step * 60000);
  if (picked.length < maxResults) {
    for (const c of candidates) {
      if (picked.length >= maxResults) break;
      if (!picked.includes(c)) picked.push(c);
    }
  }
  picked.sort((a, b) => b.score - a.score || a.startMs - b.startMs);

  const options = picked.map((c, idx) => {
    const o = zonedParts(c.startMs, organizer.loc.timezone);
    return {
      rank: idx + 1,
      score: Math.round(c.score),
      startUtc: new Date(c.startMs).toISOString(),
      endUtc: new Date(c.endMs).toISOString(),
      allInWorkingHours: c.allInWorkingHours,
      organizerLocal: `${shortDateLabel(o)} ${time12h(o)} ${timeZoneAbbreviation(c.startMs, organizer.loc.timezone)}`,
      participants: ps.map((p, i) => participantSlotView(p, c, i)),
      googleCalendarUrl: googleCalendarUrl(c.startMs, c.endMs, ps),
    };
  });

  const cities = ps.map((p) => p.loc.label);
  const plannerUrl = buildPlannerLink({
    cities,
    date,
    durationMinutes: duration,
    priorityIndex: priorityIdx >= 0 ? priorityIdx : 0,
  });

  const notes: string[] = [];
  if (options.length === 0) {
    notes.push(
      "No slot avoids 01:00–08:00 local time for every participant. Retry with allowNight: true, adjust workingHours, or pick another date."
    );
  } else if (!options[0].allInWorkingHours) {
    notes.push("No slot fits everyone's working hours on this date; the top options are the fairest compromises.");
  }
  if (rejectedNight > 0 && !allowNight) {
    notes.push(`${rejectedNight} candidate slots were excluded because at least one participant would be between 01:00 and 08:00 local time.`);
  }

  const summary =
    options.length === 0
      ? `No suitable meeting time found on ${date}.`
      : options
          .map(
            (o) =>
              `#${o.rank} (score ${o.score}/100${o.allInWorkingHours ? ", all within working hours" : ""})\n` +
              o.participants.map((p) => `   • ${p.name} (${p.location}): ${p.display} — ${p.status}`).join("\n")
          )
          .join("\n");

  return {
    date,
    durationMinutes: duration,
    referenceTimezone: organizer.loc.timezone,
    referenceParticipant: organizer.name,
    participants: ps.map((p) => ({
      name: p.name,
      input: p.loc.input,
      location: p.loc.label,
      timezone: p.loc.timezone,
      workingHours: `${minutesToHHMM(p.workStart)}–${minutesToHHMM(p.workEnd)}`,
      weight: p.weight,
      priority: p.priority,
    })),
    searchedSlots: candidates.length + rejectedNight,
    options,
    notes,
    summary: `Best meeting times on ${date} (${duration} min), reference ${organizer.name} / ${organizer.loc.timezone}:\n${summary}\n\nOpen in CrossTime AI planner: ${plannerUrl}`,
    plannerUrl,
    links: { planner: plannerUrl, plannerHome: CROSSTIME_LINKS.planner, pricing: CROSSTIME_LINKS.pricing },
  };
}

function gcalStamp(ms: number): string {
  return new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

function googleCalendarUrl(startMs: number, endMs: number, ps: Participant[]): string {
  const url = new URL("https://calendar.google.com/calendar/render");
  url.searchParams.set("action", "TEMPLATE");
  url.searchParams.set("text", "CrossTime AI Meeting");
  url.searchParams.set("dates", `${gcalStamp(startMs)}/${gcalStamp(endMs)}`);
  url.searchParams.set(
    "details",
    ps
      .map((p) => {
        const s = zonedParts(startMs, p.loc.timezone);
        return `${p.name}: ${shortDateLabel(s)} ${time12h(s)} ${timeZoneAbbreviation(startMs, p.loc.timezone)}`;
      })
      .join("\n") + "\n\nPlanned with CrossTime AI: " + withSource("https://crosstime.mesa-nova.com/planner")
  );
  return url.toString();
}

export interface CheckOverlapArgs {
  locations: (string | ParticipantInput)[];
  date?: string;
  durationMinutes?: number;
}

export function checkTimezoneOverlap(args: CheckOverlapArgs) {
  const inputs: ParticipantInput[] = (args.locations ?? []).map((l) => (typeof l === "string" ? { location: l } : l));
  const ps = normalizeParticipants(inputs);
  const reference = ps[0];
  const date = args.date ?? isoDate(zonedParts(Date.now(), reference.loc.timezone));
  if (!isValidIsoDate(date)) throw new InputError(`Invalid date "${date}". Use YYYY-MM-DD.`);
  const duration = args.durationMinutes ?? 60;
  if (!Number.isInteger(duration) || duration < 15 || duration > 480) {
    throw new InputError("durationMinutes must be an integer between 15 and 480.");
  }

  const { year, month, day } = parseIsoDate(date);
  const step = 30;
  const slots: { startMs: number; all: boolean; comforts: number[]; score: number; night: boolean }[] = [];
  for (let m = 0; m < 1440; m += step) {
    const r = zonedTimeToInstant({ year, month, day, hour: Math.floor(m / 60), minute: m % 60 }, reference.loc.timezone);
    if (r.status === "nonexistent") continue;
    if (isoDate(zonedParts(r.instantMs, reference.loc.timezone)) !== date) continue;
    const c = evaluate(r.instantMs, duration, ps, reference, true);
    const night = c.comforts.some((_, i) => {
      const s = zonedParts(r.instantMs, ps[i].loc.timezone);
      return isHardAvoidZone(s.hour + s.minute / 60);
    });
    slots.push({ startMs: r.instantMs, all: c.allInWorkingHours, comforts: c.comforts, score: c.score, night });
  }

  // Working-hour overlap windows: contiguous runs where everyone is inside working hours for the whole meeting.
  const windows: { startMs: number; endMs: number }[] = [];
  for (const s of slots) {
    if (!s.all) continue;
    const last = windows[windows.length - 1];
    if (last && s.startMs - (last.endMs - duration * 60000) <= step * 60000) {
      last.endMs = s.startMs + duration * 60000;
    } else {
      windows.push({ startMs: s.startMs, endMs: s.startMs + duration * 60000 });
    }
  }
  // Total length of the common working-hours window(s) (first start to last end).
  const overlapMinutes = windows.reduce((a, w) => a + Math.round((w.endMs - w.startMs) / 60000), 0);

  const fmtWindow = (w: { startMs: number; endMs: number }) => ({
    startUtc: new Date(w.startMs).toISOString(),
    endUtc: new Date(w.endMs).toISOString(),
    durationMinutes: Math.round((w.endMs - w.startMs) / 60000),
    participants: ps.map((p) => {
      const s = zonedParts(w.startMs, p.loc.timezone);
      const e = zonedParts(w.endMs, p.loc.timezone);
      return {
        name: p.name,
        location: p.loc.label,
        timezone: p.loc.timezone,
        window: `${shortDateLabel(s)} ${time12h(s)}–${time12h(e)}${isoDate(e) !== isoDate(s) ? " (+1 day)" : ""} ${timeZoneAbbreviation(w.startMs, p.loc.timezone)}`,
      };
    }),
  });

  const viable = slots.filter((s) => !s.night).sort((a, b) => b.score - a.score || a.startMs - b.startMs);
  // Prefer the best slot inside the common working-hours overlap when one exists.
  const best = viable.find((s) => s.all) ?? viable[0];
  const bestView = best
    ? {
        startUtc: new Date(best.startMs).toISOString(),
        score: Math.round(best.score),
        allInWorkingHours: best.all,
        participants: ps.map((p, i) => {
          const s = zonedParts(best.startMs, p.loc.timezone);
          const e = zonedParts(best.startMs + duration * 60000, p.loc.timezone);
          return {
            name: p.name,
            location: p.loc.label,
            time: `${shortDateLabel(s)} ${time12h(s)}–${time12h(e)} ${timeZoneAbbreviation(best.startMs, p.loc.timezone)}`,
            comfort: Math.round(best.comforts[i]),
          };
        }),
      }
    : null;

  const offsets = ps.map((p) => {
    const noon = zonedTimeToInstant({ ...parseIsoDate(date), hour: 12, minute: 0 }, p.loc.timezone).instantMs;
    return {
      name: p.name,
      location: p.loc.label,
      timezone: p.loc.timezone,
      utcOffset: formatOffset(offsetMinutesAt(noon, p.loc.timezone)),
      workingHours: `${minutesToHHMM(p.workStart)}–${minutesToHHMM(p.workEnd)}`,
    };
  });

  const hasOverlap = windows.length > 0;
  const plannerUrl = buildPlannerLink({ cities: ps.map((p) => p.loc.label), date, durationMinutes: duration, priorityIndex: 0 });
  const summaryLines = [
    hasOverlap
      ? `${ps.length} locations share ${(overlapMinutes / 60).toFixed(1).replace(/\.0$/, "")}h of common working hours on ${date}, enough for ${duration}-minute meetings.`
      : `No window on ${date} puts every location inside working hours for a ${duration}-minute meeting.`,
    ...windows.map((w, i) => `  Overlap ${i + 1}: ` + fmtWindow(w).participants.map((p) => `${p.name} ${p.window}`).join(" | ")),
    bestView ? `  Best golden window: ` + bestView.participants.map((p) => `${p.name} ${p.time}`).join(" | ") : "",
    `  Plan it in CrossTime AI: ${plannerUrl}`,
  ].filter(Boolean);

  return {
    date,
    durationMinutes: duration,
    referenceTimezone: reference.loc.timezone,
    locations: offsets,
    sameDayWorkingHoursOverlap: hasOverlap,
    overlapWindowCount: windows.length,
    overlapMinutes,
    overlapWindows: windows.map(fmtWindow),
    bestGoldenWindow: bestView,
    summary: summaryLines.join("\n"),
    plannerUrl,
  };
}
