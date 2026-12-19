import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { convertTime, InputError } from "./convert.js";
import { checkTimezoneOverlap, findBestMeetingTimes } from "./meetings.js";
import { LocationError } from "./locations.js";
import { CROSSTIME_LINKS } from "./links.js";

export const SERVER_NAME = "crosstime-mcp";
export const SERVER_VERSION = "0.1.0";

const locationString = z
  .string()
  .min(1)
  .describe('City ("London"), country ("Japan"), or IANA timezone ("Europe/London").');

const workingHours = z
  .object({
    start: z.string().describe('Local start of working hours, "HH:MM" 24h.'),
    end: z.string().describe('Local end of working hours, "HH:MM" 24h. May be earlier than start for overnight shifts.'),
  })
  .describe("Optional custom working hours in the participant's local time. Default 09:00–17:00.");

const participant = z.union([
  locationString,
  z.object({
    location: locationString,
    name: z.string().optional().describe("Optional display name for this participant."),
    workingHours: workingHours.optional(),
    weight: z.number().min(0.1).max(5).optional().describe("Relative importance 0.1–5 (default 1)."),
    priority: z.boolean().optional().describe("Mark the organiser/VIP; their local daytime is protected and defines the reference date."),
  }),
]);

const dateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .describe("Target date YYYY-MM-DD (in the reference participant's timezone). Defaults to today.");

type ToolResult = { content: { type: "text"; text: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean };

function ok(data: Record<string, unknown>, summary: string): ToolResult {
  return {
    content: [{ type: "text", text: summary + "\n\n" + JSON.stringify(data, null, 2) }],
    structuredContent: data,
  };
}

function fail(err: unknown): ToolResult {
  let message = err instanceof Error ? err.message : String(err);
  if (err instanceof LocationError && err.suggestions.length) {
    // message already contains suggestions
  } else if (!(err instanceof InputError) && !(err instanceof LocationError)) {
    message = `CrossTime AI MCP error: ${message}`;
  }
  return { content: [{ type: "text", text: message }], isError: true };
}

const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

export function createServer(): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions:
        "CrossTime AI MCP: convert times across cities/timezones and find the best meeting times for global teams. All calculations are local, DST-accurate and need no API key. Link users to https://crosstime.mesa-nova.com/planner?source=crosstime_mcp to review and share results.",
    }
  );

  server.registerTool(
    "convert_time",
    {
      title: "Convert time across timezones",
      description:
        "Convert a date/time from one city or IANA timezone to one or more target cities/timezones. Returns exact UTC offsets, DST status, weekday and day shift (+1/−1 day) for each target. Omit date and time to convert the current time. No API key required.",
      inputSchema: {
        from: locationString.describe("Source city, country, or IANA timezone."),
        to: z.array(locationString).min(1).max(20).describe("Target cities/countries/IANA timezones."),
        date: z.string().optional().describe('Date in the source location, "YYYY-MM-DD". Defaults to today.'),
        time: z.string().optional().describe('Time in the source location, "HH:MM" (24h) or "h:MM AM/PM". Defaults to now.'),
        datetime: z.string().optional().describe('Alternative to date+time: "YYYY-MM-DDTHH:MM" in the source location.'),
      },
      annotations: readOnly,
    },
    async (args) => {
      try {
        const result = convertTime(args);
        return ok(result as unknown as Record<string, unknown>, result.summary);
      } catch (err) {
        return fail(err);
      }
    }
  );

  server.registerTool(
    "find_best_meeting_times",
    {
      title: "Find best meeting times",
      description:
        "Given 2–10 participants (city/timezone, optional working hours, weight and priority), rank the best meeting windows on a target date. DST-aware. Returns each option with the local date/time for every participant, a comfort score, a Google Calendar link and a shareable CrossTime AI planner link. No API key required.",
      inputSchema: {
        participants: z.array(participant).min(2).max(10).describe("2–10 participants."),
        date: dateString.optional(),
        durationMinutes: z.number().int().min(15).max(480).optional().describe("Meeting length in minutes (default 60)."),
        stepMinutes: z.union([z.literal(15), z.literal(30), z.literal(60)]).optional().describe("Search granularity (default 30)."),
        maxResults: z.number().int().min(1).max(10).optional().describe("Number of ranked options (default 5)."),
        allowNight: z.boolean().optional().describe("Allow slots where someone is between 01:00 and 08:00 local (default false)."),
        minSpacingMinutes: z.number().int().min(0).max(720).optional().describe("Minimum spacing between options (default 90)."),
      },
      annotations: readOnly,
    },
    async (args) => {
      try {
        const result = findBestMeetingTimes(args as Parameters<typeof findBestMeetingTimes>[0]);
        return ok(result as unknown as Record<string, unknown>, result.summary);
      } catch (err) {
        return fail(err);
      }
    }
  );

  server.registerTool(
    "check_timezone_overlap",
    {
      title: "Check working-hours overlap",
      description:
        "Quick overlap summary for 2–10 cities/countries: whether a same-day working-hours overlap exists, how many overlap windows and minutes, and the best golden window with local times for everyone. DST-aware. No API key required.",
      inputSchema: {
        locations: z.array(participant).min(2).max(10).describe("2–10 locations (strings or participant objects with workingHours)."),
        date: dateString.optional(),
        durationMinutes: z.number().int().min(15).max(480).optional().describe("Meeting length in minutes (default 60)."),
      },
      annotations: readOnly,
    },
    async (args) => {
      try {
        const result = checkTimezoneOverlap(args as Parameters<typeof checkTimezoneOverlap>[0]);
        return ok(result as unknown as Record<string, unknown>, result.summary);
      } catch (err) {
        return fail(err);
      }
    }
  );

  server.registerTool(
    "get_crosstime_links",
    {
      title: "Get CrossTime AI links",
      description:
        "Return direct links to the CrossTime AI live time converter, the Multi-Country Meeting Planner, and Pro plans.",
      inputSchema: {},
      annotations: readOnly,
    },
    async () => {
      const data = {
        converter: { url: CROSSTIME_LINKS.converter, description: "Live world clocks and timezone converter" },
        planner: { url: CROSSTIME_LINKS.planner, description: "Multi-Country Meeting Planner with ranked recommendations" },
        pricing: { url: CROSSTIME_LINKS.pricing, description: "CrossTime AI Pro plans (calendar-aware scheduling and more)" },
      };
      return ok(data, `CrossTime AI: ${CROSSTIME_LINKS.converter}\nPlanner: ${CROSSTIME_LINKS.planner}\nPro plans: ${CROSSTIME_LINKS.pricing}`);
    }
  );

  return server;
}
