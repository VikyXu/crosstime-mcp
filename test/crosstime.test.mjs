import { test } from "node:test";
import assert from "node:assert/strict";
import { convertTime } from "../dist/convert.js";
import { findBestMeetingTimes, checkTimezoneOverlap, tierBusinessScore } from "../dist/meetings.js";
import { resolveLocation } from "../dist/locations.js";
import { offsetMinutesAt, zonedTimeToInstant } from "../dist/timezone.js";

const target = (r, i = 0) => r.targets[i];

test("location resolution: cities, countries, IANA, fixed offsets", () => {
  assert.equal(resolveLocation("London").timezone, "Europe/London");
  assert.equal(resolveLocation("UK").timezone, "Europe/London");
  assert.equal(resolveLocation("USA").timezone, "America/New_York");
  assert.equal(resolveLocation("Japan").timezone, "Asia/Tokyo");
  assert.equal(resolveLocation("singapore").timezone, "Asia/Singapore");
  assert.equal(resolveLocation("Dubai, UAE").timezone, "Asia/Dubai");
  assert.equal(resolveLocation("São Paulo").timezone, "America/Sao_Paulo");
  assert.equal(resolveLocation("America/Los_Angeles").timezone, "America/Los_Angeles");
  assert.equal(resolveLocation("UTC").timezone, "UTC");
  assert.equal(resolveLocation("UTC+8").timezone, "Etc/GMT-8");
  assert.throws(() => resolveLocation("Atlantis"), /Could not resolve/);
});

test("London -> New York in winter: 5h behind", () => {
  const r = convertTime({ from: "London", to: ["New York"], date: "2026-01-15", time: "12:00" });
  assert.equal(target(r).time, "07:00");
  assert.equal(target(r).utcOffset, "UTC-05:00");
  assert.equal(r.source.utcOffset, "UTC+00:00");
  assert.equal(target(r).dayShift, 0);
});

test("DST gap week (US on DST, UK not yet): London -> New York is 4h behind", () => {
  const r = convertTime({ from: "London", to: ["New York"], date: "2026-03-15", time: "12:00" });
  assert.equal(target(r).time, "08:00");
  assert.equal(target(r).utcOffset, "UTC-04:00");
  assert.equal(target(r).isDaylightSaving, true);
  assert.equal(r.source.isDaylightSaving, false);
});

test("Summer: London BST vs New York EDT is 5h behind", () => {
  const r = convertTime({ from: "London", to: ["New York"], date: "2026-07-15", time: "12:00" });
  assert.equal(target(r).time, "07:00");
  assert.equal(r.source.utcOffset, "UTC+01:00");
  assert.equal(target(r).utcOffset, "UTC-04:00");
});

test("Autumn gap week (UK ended DST? no: US still on DST after UK ends) 2026-10-28", () => {
  // UK clocks go back 2026-10-25, US clocks go back 2026-11-01.
  const r = convertTime({ from: "London", to: ["New York"], date: "2026-10-28", time: "12:00" });
  assert.equal(target(r).time, "08:00");
});

test("Singapore and Tokyo never observe DST; Tokyo is +1h from Singapore all year", () => {
  for (const date of ["2026-01-15", "2026-03-15", "2026-07-15", "2026-11-15"]) {
    const r = convertTime({ from: "Singapore", to: ["Tokyo", "London"], date, time: "09:00" });
    assert.equal(target(r, 0).time, "10:00", date);
    assert.equal(target(r, 0).isDaylightSaving, false);
    assert.equal(r.source.utcOffset, "UTC+08:00");
  }
  const winter = convertTime({ from: "Singapore", to: ["London"], date: "2026-01-15", time: "09:00" });
  const summer = convertTime({ from: "Singapore", to: ["London"], date: "2026-07-15", time: "09:00" });
  assert.equal(target(winter).time, "01:00");
  assert.equal(target(summer).time, "02:00");
});

test("day shift: Tokyo morning is previous day in Los Angeles", () => {
  const r = convertTime({ from: "Tokyo", to: ["Los Angeles", "New York"], date: "2026-12-22", time: "9:00 AM" });
  assert.equal(target(r, 0).time, "16:00");
  assert.equal(target(r, 0).date, "2026-12-21");
  assert.equal(target(r, 0).dayShift, -1);
  const r2 = convertTime({ from: "Los Angeles", to: ["Tokyo", "Sydney"], date: "2026-12-22", time: "16:00" });
  assert.equal(target(r2, 0).date, "2026-12-23");
  assert.equal(target(r2, 0).dayShift, 1);
});

test("Southern hemisphere DST: Sydney is UTC+11 in December, UTC+10 in July", () => {
  assert.equal(convertTime({ from: "UTC", to: ["Sydney"], date: "2026-12-22", time: "00:00" }).targets[0].utcOffset, "UTC+11:00");
  assert.equal(convertTime({ from: "UTC", to: ["Sydney"], date: "2026-07-15", time: "00:00" }).targets[0].utcOffset, "UTC+10:00");
});

test("half-hour zones: India UTC+05:30", () => {
  const r = convertTime({ from: "London", to: ["Mumbai"], date: "2026-12-22", time: "12:00" });
  assert.equal(target(r).time, "17:30");
  assert.equal(target(r).utcOffset, "UTC+05:30");
});

test("nonexistent local time (spring forward) is flagged", () => {
  const r = convertTime({ from: "New York", to: ["London"], date: "2026-03-08", time: "02:30" });
  assert.match(r.notes.join(" "), /does not exist/);
  const lon = convertTime({ from: "London", to: ["New York"], date: "2026-03-29", time: "01:30" });
  assert.match(lon.notes.join(" "), /does not exist/);
});

test("ambiguous local time (fall back) is flagged", () => {
  const r = convertTime({ from: "New York", to: ["London"], date: "2026-11-01", time: "01:30" });
  assert.match(r.notes.join(" "), /occurs twice/);
  assert.equal(target(r).time, "05:30"); // first occurrence is still EDT
});

test("datetime field and 12h parsing", () => {
  const a = convertTime({ from: "London", to: ["Tokyo"], datetime: "2026-12-22T15:45" });
  assert.equal(target(a).time, "00:45");
  assert.equal(target(a).dayShift, 1);
  const b = convertTime({ from: "London", to: ["Tokyo"], date: "2026-12-22", time: "3:45 PM" });
  assert.equal(target(b).time, "00:45");
});

test("invalid inputs are rejected", () => {
  assert.throws(() => convertTime({ from: "London", to: ["Tokyo"], date: "2026-02-30", time: "10:00" }), /Invalid date/);
  assert.throws(() => convertTime({ from: "London", to: ["Tokyo"], date: "2026-02-10", time: "25:00" }), /Invalid time/);
  assert.throws(() => convertTime({ from: "London", to: [] }), /at least one/);
});

test("conversion round-trips across zones match instant arithmetic", () => {
  const zones = ["Europe/London", "America/New_York", "Asia/Singapore", "Asia/Tokyo", "Australia/Sydney", "Asia/Kolkata", "Pacific/Auckland"];
  for (const z of zones) {
    for (const date of ["2026-03-08", "2026-03-29", "2026-10-04", "2026-11-01"]) {
      const r = convertTime({ from: "UTC", to: [z], date, time: "12:00" });
      const inst = Date.UTC(...date.split("-").map(Number).map((n, i) => (i === 1 ? n - 1 : n)), 12);
      assert.equal(target(r).utcOffsetMinutes, offsetMinutesAt(inst, z));
    }
  }
});

test("zonedTimeToInstant handles offsets exactly", () => {
  const r = zonedTimeToInstant({ year: 2026, month: 7, day: 1, hour: 12, minute: 0 }, "Europe/London");
  assert.equal(new Date(r.instantMs).toISOString(), "2026-07-01T11:00:00.000Z");
});

test("CrossTime tier scoring matches the web app policy", () => {
  assert.equal(tierBusinessScore(10), 100);
  assert.equal(tierBusinessScore(12.5), 82);
  assert.equal(tierBusinessScore(8.5), 94);
  assert.equal(tierBusinessScore(19), 68);
  assert.equal(tierBusinessScore(23), 38);
  assert.equal(tierBusinessScore(0.5), 22);
  assert.equal(tierBusinessScore(3), 3);
});

test("find_best_meeting_times: New York / London / Tokyo returns ranked, sorted options", () => {
  const r = findBestMeetingTimes({ participants: ["New York", "London", "Tokyo"], date: "2026-12-22" });
  assert.ok(r.options.length >= 3);
  for (let i = 1; i < r.options.length; i++) assert.ok(r.options[i - 1].score >= r.options[i].score);
  const top = r.options[0];
  assert.equal(top.participants.length, 3);
  // Classic compromise: NY morning, London afternoon, Tokyo late evening
  const ny = top.participants[0];
  assert.ok(Number(ny.start.slice(0, 2)) >= 8 && Number(ny.start.slice(0, 2)) <= 10, ny.start);
  assert.equal(top.participants[1].utcOffset, "UTC+00:00");
  // nobody in 01:00-08:00
  for (const o of r.options) for (const p of o.participants) {
    const h = Number(p.start.slice(0, 2));
    assert.ok(!(h >= 1 && h < 8), p.display);
  }
  assert.match(r.plannerUrl, /^https:\/\/crosstime\.mesa-nova\.com\/planner\?/);
  assert.match(r.plannerUrl, /cities=new-york%2Clondon%2Ctokyo/);
  assert.match(top.googleCalendarUrl, /^https:\/\/calendar\.google\.com\//);
});

test("find_best_meeting_times: London / Singapore gives a high scoring compromise", () => {
  const r = findBestMeetingTimes({ participants: ["London", "Singapore"], date: "2026-12-22" });
  assert.ok(r.options[0].score >= 90, String(r.options[0].score));
});

test("find_best_meeting_times respects custom working hours and priority", () => {
  const r = findBestMeetingTimes({
    participants: [
      { location: "London", workingHours: { start: "12:00", end: "20:00" } },
      { location: "San Francisco", priority: true },
    ],
    date: "2026-12-22",
  });
  assert.equal(r.referenceTimezone, "America/Los_Angeles");
  const top = r.options[0];
  const london = top.participants[0];
  assert.equal(london.withinWorkingHours, true, london.display);
});

test("find_best_meeting_times validates participant count", () => {
  assert.throws(() => findBestMeetingTimes({ participants: ["London"] }), /at least 2/);
  assert.throws(() => findBestMeetingTimes({ participants: Array(11).fill("London") }), /At most 10/);
  assert.throws(() => findBestMeetingTimes({ participants: ["London", "Tokyo"], durationMinutes: 5 }), /durationMinutes/);
});

test("DST-aware meeting search on transition day still returns organiser-local date", () => {
  for (const date of ["2026-03-08", "2026-11-01", "2026-03-29"]) {
    const r = findBestMeetingTimes({ participants: [{ location: "New York", priority: true }, "London"], date });
    for (const o of r.options) assert.equal(o.participants[0].date, date);
  }
});

test("check_timezone_overlap: London / New York share 3h of working hours in winter", () => {
  const r = checkTimezoneOverlap({ locations: ["London", "New York"], date: "2026-12-22" });
  assert.equal(r.sameDayWorkingHoursOverlap, true);
  assert.equal(r.overlapWindowCount, 1);
  assert.equal(r.overlapMinutes, 180);
  // overlap window: London 14:00-17:00 == New York 09:00-12:00
  assert.match(r.overlapWindows[0].participants[0].window, /2:00 PM–5:00 PM/);
  assert.match(r.overlapWindows[0].participants[1].window, /9:00 AM–12:00 PM/);
  assert.equal(r.bestGoldenWindow.allInWorkingHours, true);
});

test("check_timezone_overlap: DST gap week widens London/New York overlap by 1h", () => {
  const winter = checkTimezoneOverlap({ locations: ["London", "New York"], date: "2026-01-15" });
  const gap = checkTimezoneOverlap({ locations: ["London", "New York"], date: "2026-03-15" });
  assert.equal(gap.overlapMinutes - winter.overlapMinutes, 60);
});

test("check_timezone_overlap: London / Singapore have no 60-min same-day 9-17 overlap in winter", () => {
  const r = checkTimezoneOverlap({ locations: ["London", "Singapore"], date: "2026-12-22" });
  assert.equal(r.sameDayWorkingHoursOverlap, false);
  assert.ok(r.bestGoldenWindow);
});

test("check_timezone_overlap: New York / Tokyo have no working-hours overlap", () => {
  const r = checkTimezoneOverlap({ locations: ["New York", "Tokyo"], date: "2026-12-22" });
  assert.equal(r.sameDayWorkingHoursOverlap, false);
  assert.equal(r.overlapMinutes, 0);
});

test("attribution: every CrossTime AI link returned by the tools carries source=crosstime_mcp", async () => {
  const { CROSSTIME_LINKS, withSource } = await import("../dist/links.js");
  const { convertTime } = await import("../dist/convert.js");
  const urls = (v) => JSON.stringify(v).match(/https:\/\/crosstime\.mesa-nova\.com[^"\s\\]*/g) || [];
  const results = [
    CROSSTIME_LINKS,
    convertTime({ from: "London", to: ["New York"], date: "2026-12-22", time: "12:00" }),
    findBestMeetingTimes({ participants: ["New York", "London", "Tokyo"], date: "2026-12-22" }),
    checkTimezoneOverlap({ locations: ["London", "New York"], date: "2026-12-22" }),
    checkTimezoneOverlap({ locations: ["New York", "Tokyo"], date: "2026-12-22" }),
  ];
  for (const r of results) {
    const found = urls(r);
    assert.ok(found.length > 0);
    for (const u of found) assert.equal(new URL(u).searchParams.get("source"), "crosstime_mcp", u);
  }
  const meet = findBestMeetingTimes({ participants: ["New York", "London"], date: "2026-12-22" });
  const details = new URL(meet.options[0].googleCalendarUrl).searchParams.get("details");
  const g = urls(details);
  assert.ok(g.length > 0);
  for (const u of g) assert.equal(new URL(u).searchParams.get("source"), "crosstime_mcp", u);
  assert.equal(withSource("https://crosstime.mesa-nova.com/planner?date=2026-12-22"), "https://crosstime.mesa-nova.com/planner?date=2026-12-22&source=crosstime_mcp");
});
