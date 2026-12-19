# Scheduling across New York, London and Singapore: why there's no shared 9–5 window, and how to pick the least painful slot

If your team or clients sit in New York, London and Singapore, you have probably noticed that "just find a time that works for everyone" doesn't work. On a normal weekday, there is **no hour when all three cities are inside 9:00 AM–5:00 PM local time**.

![NY, London, Singapore meeting corridor](./assets/ny-london-singapore-corridor.png)

## The math (Monday, Dec 21, 2026)

| Slot | New York (EST) | London (GMT) | Singapore (GMT+8) |
|---|---|---|---|
| Least disruptive 60 min | 7:00 AM (early) | 12:00 PM (in hours) | 8:00 PM (evening) |

London lands comfortably in the middle of the day. New York starts before 9 AM, and Singapore ends up in the evening. Somebody always gives a little. The real question is **who**.

## A simple rotation rule remote teams use

1. **Rotate the inconvenience.** If Singapore took the evening call this week, give New York the early slot next week, or move the Singapore-heavy meeting to a London–Singapore-friendly morning in London.
2. **Protect the decision-maker or the customer.** If the Singapore attendee is the client, keep their slot inside working hours and let internal teammates flex.
3. **Check daylight saving before recurring meetings.** New York changes offsets on **March 15, 2027** and London on **March 29, 2027**. In the two weeks between those dates, and again around the autumn changes, a recurring "same time" meeting shifts by an hour for part of the group.
4. **Put everyone's local time in the invite.** Most confusion comes from invites that only show the organizer's time zone.

## Doing it faster

I work on CrossTime AI, a free meeting planner that needs no login. You add the cities, mark who matters most, and it ranks meeting windows with each person's local time and daylight-saving handling.

- New York · London · Singapore corridor (direct answer + local times): https://crosstime.mesa-nova.com/meeting-planner/new-york-london-singapore?source=exp_ct_01_remote_teams
- San Francisco · London · Tokyo corridor: https://crosstime.mesa-nova.com/meeting-planner/san-francisco-london-tokyo?source=exp_ct_01_remote_teams
- Planner for your own set of cities: https://crosstime.mesa-nova.com/planner?source=exp_ct_01_remote_teams
- CrossTime AI home (time zone converter and world clocks): https://crosstime.mesa-nova.com/?source=exp_ct_01_remote_teams

If you work from an AI client, the same logic is available locally through this repository's MCP server (`find_best_meeting_times` and `check_timezone_overlap`).

The free planner supports up to 5 participants and 1 priority person. If you schedule across these zones every week, how does your team split the early and late slots?
