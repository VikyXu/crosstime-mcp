# CrossTime AI MCP Server

**Find the best meeting time across time zones — from Cursor, Claude, Codex or any MCP client.**

[CrossTime AI](https://crosstime.mesa-nova.com) helps global teams convert time and schedule meetings across countries, time zones and daylight-saving changes. `crosstime-mcp` brings that capability to AI agents: ask in plain language, get DST-accurate answers with a shareable planner link.

- **No API key, no sign-up, no network calls.** All calculations run locally.
- **DST-accurate.** Uses the standard IANA time zone database via `Intl.DateTimeFormat`, including spring-forward gaps, fall-back overlaps, half-hour zones and southern-hemisphere DST. Cross-checked against Luxon (the engine used by the CrossTime AI web app) on 156,000 conversions with 0 mismatches.
- **Human input.** Accepts cities (`London`), countries (`Japan`, `USA`, `UAE`), IANA zones (`Europe/London`) and fixed offsets (`UTC+8`).
- **CrossTime AI scoring.** Meeting ranking follows the same business-hours tiers and overnight (01:00–08:00) avoidance policy as the [CrossTime AI planner](https://crosstime.mesa-nova.com/planner).

## Install

Requires Node.js 18 or newer.

### Cursor

Add to `.cursor/mcp.json` (project) or `~/.cursor/mcp.json` (global):

```json
{
  "mcpServers": {
    "crosstime": {
      "command": "npx",
      "args": ["-y", "crosstime-mcp"]
    }
  }
}
```

### Claude Desktop

Add to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "crosstime": {
      "command": "npx",
      "args": ["-y", "crosstime-mcp"]
    }
  }
}
```

### Claude Code

```bash
claude mcp add crosstime -- npx -y crosstime-mcp
```

### Codex

Add to `~/.codex/config.toml`:

```toml
[mcp_servers.crosstime]
command = "npx"
args = ["-y", "crosstime-mcp"]
```

## Tools

| Tool | What it does |
| --- | --- |
| `convert_time` | Convert a date/time from one city or time zone to one or more targets. Returns UTC offset, DST status, weekday and day shift (+1/−1 day). Omit date and time to convert the current time. |
| `find_best_meeting_times` | Rank the best meeting windows for 2–10 participants on a date. Supports custom working hours, priority weights and an organiser/VIP flag. Returns local times for every participant, a Google Calendar link and a CrossTime AI planner link. |
| `check_timezone_overlap` | Quick overlap summary: whether a same-day working-hours overlap exists, the overlap windows and total overlap, and the best golden window. |
| `get_crosstime_links` | Direct links to the CrossTime AI converter, Multi-Country Planner and Pro plans. |

### Parameters

**`convert_time`** — `from` (string), `to` (string[]), optional `date` (YYYY-MM-DD), `time` (HH:MM or h:MM AM/PM), `datetime` (YYYY-MM-DDTHH:MM).

**`find_best_meeting_times`** — `participants` (2–10; each a string or `{ location, name?, workingHours?: { start, end }, weight?: 0.1–5, priority?: boolean }`), optional `date`, `durationMinutes` (default 60), `stepMinutes` (15/30/60, default 30), `maxResults` (default 5), `allowNight` (default false), `minSpacingMinutes` (default 90).

**`check_timezone_overlap`** — `locations` (2–10, same format as participants), optional `date`, `durationMinutes`.

### Example prompts

- "What time is 3 PM London on March 15 in New York, Singapore and Tokyo?"
- "Convert 9 AM Tokyo tomorrow to San Francisco — is it the day before?"
- "Find the best 1-hour meeting time next Tuesday for our team in New York, London and Tokyo."
- "Schedule a 30-minute call between Dubai, Berlin and São Paulo. I'm in Dubai and it's priority."
- "Do London and Singapore working hours overlap in December?"
- "Our Sydney teammate finishes at 4 PM — find a slot that works for Sydney, Dubai and New York."

### Example output

```text
Best meeting times on 2026-12-22 (60 min), reference New York / America/New_York:
#1 (score 57/100)
   • New York (New York, United States): Tue, Dec 22 9:00 AM–10:00 AM EST — within working hours
   • London (London, United Kingdom): Tue, Dec 22 2:00 PM–3:00 PM GMT — within working hours
   • Tokyo (Tokyo, Japan): Tue, Dec 22 11:00 PM–12:00 AM (+1 day) UTC+09:00 — inconvenient

Open in CrossTime AI planner: https://crosstime.mesa-nova.com/planner?date=2026-12-22&duration=60&cities=new-york%2Clondon%2Ctokyo&priority=0&source=crosstime_mcp
```

Each tool returns a readable summary plus structured JSON (`structuredContent`).

## CrossTime AI links

- Time zone converter and live world clocks: https://crosstime.mesa-nova.com
- Multi-Country Meeting Planner: https://crosstime.mesa-nova.com/planner
- Pro plans: https://crosstime.mesa-nova.com/pricing

Planner links returned by the tools carry `date`, `duration`, `cities` and `priority` query parameters (the same format as the CrossTime AI Chrome extension). The planner page opens normally with these parameters.

## GPT Actions / OpenAPI

[`openapi.json`](./openapi.json) describes the same four tools as an OpenAPI 3.1 interface for GPT Actions and agent directories.

## Development

```bash
npm install
npm run build        # compile TypeScript to dist/
npm run typecheck    # tsc --noEmit
npm test             # build + node --test unit tests
npm run smoke        # build + real stdio JSON-RPC smoke test
```

## License

[MIT](./LICENSE) © 2026 CrossTime AI (MESA Nova Group)
