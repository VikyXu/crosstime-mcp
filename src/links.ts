export const CROSSTIME_BASE_URL = "https://crosstime.mesa-nova.com";

/** Attribution parameter appended to every CrossTime AI link returned by this server. */
export const CROSSTIME_SOURCE = "crosstime_mcp";

/** Add `source=crosstime_mcp` to a CrossTime AI URL, preserving any existing query parameters. */
export function withSource(href: string): string {
  const url = new URL(href, CROSSTIME_BASE_URL);
  url.searchParams.set("source", CROSSTIME_SOURCE);
  return url.toString();
}

export const CROSSTIME_LINKS = {
  converter: withSource(`${CROSSTIME_BASE_URL}/`),
  planner: withSource(`${CROSSTIME_BASE_URL}/planner`),
  pricing: withSource(`${CROSSTIME_BASE_URL}/pricing`),
} as const;

function slugify(label: string): string {
  return label
    .split(",")[0]
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * Planner link. Query parameters follow the format produced by the official
 * CrossTime AI Chrome extension (date, duration, cities, priority, source).
 */
export function buildPlannerLink(opts: {
  cities: string[];
  date?: string;
  durationMinutes?: number;
  priorityIndex?: number;
}): string {
  const url = new URL("/planner", CROSSTIME_BASE_URL);
  if (opts.date) url.searchParams.set("date", opts.date);
  if (opts.durationMinutes) url.searchParams.set("duration", String(opts.durationMinutes));
  if (opts.cities.length) url.searchParams.set("cities", opts.cities.map(slugify).join(","));
  if (opts.priorityIndex !== undefined && opts.priorityIndex >= 0) {
    url.searchParams.set("priority", String(opts.priorityIndex));
  }
  url.searchParams.set("source", CROSSTIME_SOURCE);
  return url.toString();
}
