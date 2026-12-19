/**
 * City / country / timezone resolution for the CrossTime AI MCP server.
 *
 * Resolution order mirrors CrossTime AI's /api/locations behaviour:
 *   1. slash-form IANA zones (and UTC/GMT) are used directly;
 *   2. country and common aliases map to the same default cities as
 *      CrossTime AI's location-aliases (e.g. "USA" -> New York, "UK" -> London);
 *   3. city names (optionally "City, Country") map to their IANA zone;
 *   4. fixed UTC offsets ("UTC+8", "GMT-5:30") are accepted as Etc/GMT zones.
 */
import { canonicalTimeZone, isValidTimeZone } from "./timezone.js";

export interface ResolvedLocation {
  input: string;
  label: string;
  timezone: string;
}

export class LocationError extends Error {
  suggestions: string[];
  constructor(message: string, suggestions: string[] = []) {
    super(message);
    this.name = "LocationError";
    this.suggestions = suggestions;
  }
}

// [city, country, IANA zone, extra aliases?]
type Row = [string, string, string, string[]?];

const CITIES: Row[] = [
  // Americas
  ["New York", "United States", "America/New_York", ["nyc", "new york city", "manhattan"]],
  ["Los Angeles", "United States", "America/Los_Angeles", ["la", "l.a.", "hollywood"]],
  ["San Francisco", "United States", "America/Los_Angeles", ["sf", "bay area", "silicon valley", "san jose"]],
  ["Seattle", "United States", "America/Los_Angeles"],
  ["Las Vegas", "United States", "America/Los_Angeles"],
  ["San Diego", "United States", "America/Los_Angeles"],
  ["Portland", "United States", "America/Los_Angeles"],
  ["Chicago", "United States", "America/Chicago"],
  ["Houston", "United States", "America/Chicago"],
  ["Dallas", "United States", "America/Chicago"],
  ["Austin", "United States", "America/Chicago"],
  ["Denver", "United States", "America/Denver"],
  ["Salt Lake City", "United States", "America/Denver"],
  ["Phoenix", "United States", "America/Phoenix"],
  ["Boston", "United States", "America/New_York"],
  ["Miami", "United States", "America/New_York"],
  ["Atlanta", "United States", "America/New_York"],
  ["Washington DC", "United States", "America/New_York", ["washington", "washington d.c.", "dc"]],
  ["Philadelphia", "United States", "America/New_York"],
  ["Detroit", "United States", "America/Detroit"],
  ["Anchorage", "United States", "America/Anchorage", ["alaska"]],
  ["Honolulu", "United States", "Pacific/Honolulu", ["hawaii"]],
  ["Toronto", "Canada", "America/Toronto"],
  ["Ottawa", "Canada", "America/Toronto"],
  ["Montreal", "Canada", "America/Toronto", ["montréal"]],
  ["Vancouver", "Canada", "America/Vancouver"],
  ["Calgary", "Canada", "America/Edmonton"],
  ["Edmonton", "Canada", "America/Edmonton"],
  ["Winnipeg", "Canada", "America/Winnipeg"],
  ["Halifax", "Canada", "America/Halifax"],
  ["Mexico City", "Mexico", "America/Mexico_City", ["ciudad de mexico", "cdmx"]],
  ["Guadalajara", "Mexico", "America/Mexico_City"],
  ["Monterrey", "Mexico", "America/Monterrey"],
  ["Tijuana", "Mexico", "America/Tijuana"],
  ["Guatemala City", "Guatemala", "America/Guatemala"],
  ["San Jose", "Costa Rica", "America/Costa_Rica"],
  ["Panama City", "Panama", "America/Panama", ["panama"]],
  ["Havana", "Cuba", "America/Havana"],
  ["Kingston", "Jamaica", "America/Jamaica"],
  ["Santo Domingo", "Dominican Republic", "America/Santo_Domingo"],
  ["San Juan", "Puerto Rico", "America/Puerto_Rico"],
  ["Bogota", "Colombia", "America/Bogota", ["bogotá"]],
  ["Medellin", "Colombia", "America/Bogota", ["medellín"]],
  ["Lima", "Peru", "America/Lima"],
  ["Quito", "Ecuador", "America/Guayaquil"],
  ["Caracas", "Venezuela", "America/Caracas"],
  ["Santiago", "Chile", "America/Santiago"],
  ["Buenos Aires", "Argentina", "America/Argentina/Buenos_Aires"],
  ["Montevideo", "Uruguay", "America/Montevideo"],
  ["Sao Paulo", "Brazil", "America/Sao_Paulo", ["são paulo"]],
  ["Rio de Janeiro", "Brazil", "America/Sao_Paulo", ["rio"]],
  ["Brasilia", "Brazil", "America/Sao_Paulo", ["brasília"]],
  ["Manaus", "Brazil", "America/Manaus"],
  ["La Paz", "Bolivia", "America/La_Paz"],
  ["Asuncion", "Paraguay", "America/Asuncion", ["asunción"]],
  // Europe
  ["London", "United Kingdom", "Europe/London"],
  ["Manchester", "United Kingdom", "Europe/London"],
  ["Edinburgh", "United Kingdom", "Europe/London"],
  ["Birmingham", "United Kingdom", "Europe/London"],
  ["Dublin", "Ireland", "Europe/Dublin"],
  ["Lisbon", "Portugal", "Europe/Lisbon"],
  ["Madrid", "Spain", "Europe/Madrid"],
  ["Barcelona", "Spain", "Europe/Madrid"],
  ["Paris", "France", "Europe/Paris"],
  ["Brussels", "Belgium", "Europe/Brussels"],
  ["Amsterdam", "Netherlands", "Europe/Amsterdam"],
  ["Luxembourg", "Luxembourg", "Europe/Luxembourg"],
  ["Berlin", "Germany", "Europe/Berlin"],
  ["Munich", "Germany", "Europe/Berlin", ["münchen", "muenchen"]],
  ["Frankfurt", "Germany", "Europe/Berlin"],
  ["Hamburg", "Germany", "Europe/Berlin"],
  ["Zurich", "Switzerland", "Europe/Zurich", ["zürich"]],
  ["Geneva", "Switzerland", "Europe/Zurich", ["genève", "geneve"]],
  ["Vienna", "Austria", "Europe/Vienna", ["wien"]],
  ["Rome", "Italy", "Europe/Rome", ["roma"]],
  ["Milan", "Italy", "Europe/Rome", ["milano"]],
  ["Prague", "Czech Republic", "Europe/Prague", ["praha"]],
  ["Warsaw", "Poland", "Europe/Warsaw", ["warszawa"]],
  ["Budapest", "Hungary", "Europe/Budapest"],
  ["Copenhagen", "Denmark", "Europe/Copenhagen"],
  ["Stockholm", "Sweden", "Europe/Stockholm"],
  ["Oslo", "Norway", "Europe/Oslo"],
  ["Helsinki", "Finland", "Europe/Helsinki"],
  ["Reykjavik", "Iceland", "Atlantic/Reykjavik", ["reykjavík"]],
  ["Tallinn", "Estonia", "Europe/Tallinn"],
  ["Riga", "Latvia", "Europe/Riga"],
  ["Vilnius", "Lithuania", "Europe/Vilnius"],
  ["Athens", "Greece", "Europe/Athens"],
  ["Sofia", "Bulgaria", "Europe/Sofia"],
  ["Bucharest", "Romania", "Europe/Bucharest"],
  ["Belgrade", "Serbia", "Europe/Belgrade"],
  ["Zagreb", "Croatia", "Europe/Zagreb"],
  ["Kyiv", "Ukraine", "Europe/Kyiv", ["kiev"]],
  ["Moscow", "Russia", "Europe/Moscow", ["moskva"]],
  ["Saint Petersburg", "Russia", "Europe/Moscow", ["st petersburg", "st. petersburg"]],
  ["Istanbul", "Turkey", "Europe/Istanbul"],
  ["Ankara", "Turkey", "Europe/Istanbul"],
  ["Nicosia", "Cyprus", "Asia/Nicosia"],
  ["Valletta", "Malta", "Europe/Malta", ["malta"]],
  // Middle East & Africa
  ["Dubai", "United Arab Emirates", "Asia/Dubai"],
  ["Abu Dhabi", "United Arab Emirates", "Asia/Dubai"],
  ["Sharjah", "United Arab Emirates", "Asia/Dubai"],
  ["Riyadh", "Saudi Arabia", "Asia/Riyadh"],
  ["Jeddah", "Saudi Arabia", "Asia/Riyadh"],
  ["Dammam", "Saudi Arabia", "Asia/Riyadh"],
  ["Doha", "Qatar", "Asia/Qatar", ["qatar"]],
  ["Kuwait City", "Kuwait", "Asia/Kuwait", ["kuwait"]],
  ["Manama", "Bahrain", "Asia/Bahrain", ["bahrain"]],
  ["Muscat", "Oman", "Asia/Muscat", ["oman"]],
  ["Tel Aviv", "Israel", "Asia/Jerusalem"],
  ["Jerusalem", "Israel", "Asia/Jerusalem"],
  ["Amman", "Jordan", "Asia/Amman"],
  ["Beirut", "Lebanon", "Asia/Beirut"],
  ["Baghdad", "Iraq", "Asia/Baghdad"],
  ["Tehran", "Iran", "Asia/Tehran"],
  ["Cairo", "Egypt", "Africa/Cairo"],
  ["Casablanca", "Morocco", "Africa/Casablanca"],
  ["Lagos", "Nigeria", "Africa/Lagos"],
  ["Abuja", "Nigeria", "Africa/Lagos"],
  ["Accra", "Ghana", "Africa/Accra"],
  ["Nairobi", "Kenya", "Africa/Nairobi"],
  ["Addis Ababa", "Ethiopia", "Africa/Addis_Ababa"],
  ["Johannesburg", "South Africa", "Africa/Johannesburg", ["joburg"]],
  ["Cape Town", "South Africa", "Africa/Johannesburg"],
  ["Durban", "South Africa", "Africa/Johannesburg"],
  ["Algiers", "Algeria", "Africa/Algiers"],
  ["Tunis", "Tunisia", "Africa/Tunis"],
  ["Dar es Salaam", "Tanzania", "Africa/Dar_es_Salaam"],
  ["Kampala", "Uganda", "Africa/Kampala"],
  // Asia & Pacific
  ["Karachi", "Pakistan", "Asia/Karachi"],
  ["Lahore", "Pakistan", "Asia/Karachi"],
  ["Islamabad", "Pakistan", "Asia/Karachi"],
  ["Mumbai", "India", "Asia/Kolkata", ["bombay"]],
  ["Delhi", "India", "Asia/Kolkata", ["new delhi"]],
  ["Bangalore", "India", "Asia/Kolkata", ["bengaluru"]],
  ["Hyderabad", "India", "Asia/Kolkata"],
  ["Chennai", "India", "Asia/Kolkata"],
  ["Kolkata", "India", "Asia/Kolkata", ["calcutta"]],
  ["Pune", "India", "Asia/Kolkata"],
  ["Colombo", "Sri Lanka", "Asia/Colombo"],
  ["Dhaka", "Bangladesh", "Asia/Dhaka"],
  ["Kathmandu", "Nepal", "Asia/Kathmandu"],
  ["Yangon", "Myanmar", "Asia/Yangon", ["rangoon"]],
  ["Bangkok", "Thailand", "Asia/Bangkok"],
  ["Hanoi", "Vietnam", "Asia/Ho_Chi_Minh"],
  ["Ho Chi Minh City", "Vietnam", "Asia/Ho_Chi_Minh", ["saigon", "ho chi minh"]],
  ["Phnom Penh", "Cambodia", "Asia/Phnom_Penh"],
  ["Jakarta", "Indonesia", "Asia/Jakarta"],
  ["Bali", "Indonesia", "Asia/Makassar", ["denpasar"]],
  ["Kuala Lumpur", "Malaysia", "Asia/Kuala_Lumpur", ["kl"]],
  ["Singapore", "Singapore", "Asia/Singapore"],
  ["Manila", "Philippines", "Asia/Manila"],
  ["Hong Kong", "Hong Kong", "Asia/Hong_Kong"],
  ["Macau", "Macau", "Asia/Macau", ["macao"]],
  ["Taipei", "Taiwan", "Asia/Taipei", ["taiwan"]],
  ["Shanghai", "China", "Asia/Shanghai"],
  ["Beijing", "China", "Asia/Shanghai"],
  ["Shenzhen", "China", "Asia/Shanghai"],
  ["Guangzhou", "China", "Asia/Shanghai"],
  ["Chengdu", "China", "Asia/Shanghai"],
  ["Hangzhou", "China", "Asia/Shanghai"],
  ["Seoul", "South Korea", "Asia/Seoul"],
  ["Busan", "South Korea", "Asia/Seoul"],
  ["Tokyo", "Japan", "Asia/Tokyo"],
  ["Osaka", "Japan", "Asia/Tokyo"],
  ["Kyoto", "Japan", "Asia/Tokyo"],
  ["Ulaanbaatar", "Mongolia", "Asia/Ulaanbaatar"],
  ["Almaty", "Kazakhstan", "Asia/Almaty"],
  ["Tashkent", "Uzbekistan", "Asia/Tashkent"],
  ["Baku", "Azerbaijan", "Asia/Baku"],
  ["Tbilisi", "Georgia", "Asia/Tbilisi"],
  ["Yerevan", "Armenia", "Asia/Yerevan"],
  ["Perth", "Australia", "Australia/Perth"],
  ["Adelaide", "Australia", "Australia/Adelaide"],
  ["Darwin", "Australia", "Australia/Darwin"],
  ["Brisbane", "Australia", "Australia/Brisbane"],
  ["Sydney", "Australia", "Australia/Sydney"],
  ["Melbourne", "Australia", "Australia/Melbourne"],
  ["Canberra", "Australia", "Australia/Sydney"],
  ["Hobart", "Australia", "Australia/Hobart"],
  ["Auckland", "New Zealand", "Pacific/Auckland"],
  ["Wellington", "New Zealand", "Pacific/Auckland"],
  ["Christchurch", "New Zealand", "Pacific/Auckland"],
  ["Suva", "Fiji", "Pacific/Fiji", ["fiji"]],
  ["Port Moresby", "Papua New Guinea", "Pacific/Port_Moresby"],
];

// Country / region aliases -> default city label (same defaults as CrossTime AI where defined).
const COUNTRY_ALIASES: Record<string, string> = {
  uae: "Dubai", "united arab emirates": "Dubai", emirates: "Dubai",
  "saudi arabia": "Riyadh", ksa: "Saudi Arabia", "kingdom of saudi arabia": "Riyadh",
  uk: "London", "united kingdom": "London", britain: "London", "great britain": "London", england: "London", scotland: "Edinburgh",
  usa: "New York", us: "New York", "united states": "New York", "united states of america": "New York", america: "New York",
  china: "Shanghai", prc: "Shanghai", "peoples republic of china": "Shanghai",
  switzerland: "Zurich", ch: "Zurich", swiss: "Zurich",
  hk: "Hong Kong", "hong kong sar": "Hong Kong",
  sg: "Singapore",
  japan: "Tokyo", jp: "Tokyo",
  india: "Mumbai", in: "Mumbai",
  australia: "Sydney", au: "Sydney",
  canada: "Toronto",
  france: "Paris", fr: "Paris",
  germany: "Berlin", de: "Berlin", deutschland: "Berlin",
  ireland: "Dublin", portugal: "Lisbon", spain: "Madrid", italy: "Rome", netherlands: "Amsterdam", holland: "Amsterdam",
  belgium: "Brussels", austria: "Vienna", poland: "Warsaw", "czech republic": "Prague", czechia: "Prague", hungary: "Budapest",
  denmark: "Copenhagen", sweden: "Stockholm", norway: "Oslo", finland: "Helsinki", iceland: "Reykjavik", greece: "Athens",
  turkey: "Istanbul", turkiye: "Istanbul", russia: "Moscow", ukraine: "Kyiv", romania: "Bucharest",
  qatar: "Doha", kuwait: "Kuwait City", bahrain: "Manama", oman: "Muscat", israel: "Tel Aviv", jordan: "Amman", lebanon: "Beirut",
  egypt: "Cairo", morocco: "Casablanca", nigeria: "Lagos", ghana: "Accra", kenya: "Nairobi", "south africa": "Johannesburg",
  pakistan: "Karachi", "sri lanka": "Colombo", bangladesh: "Dhaka", nepal: "Kathmandu", thailand: "Bangkok", vietnam: "Hanoi",
  indonesia: "Jakarta", malaysia: "Kuala Lumpur", philippines: "Manila", "south korea": "Seoul", korea: "Seoul",
  taiwan: "Taipei", "new zealand": "Auckland", nz: "Auckland", mexico: "Mexico City", brazil: "Sao Paulo", argentina: "Buenos Aires",
  chile: "Santiago", colombia: "Bogota", peru: "Lima",
};
COUNTRY_ALIASES.ksa = "Riyadh";

export function normalizeTerm(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[.'’]/g, "")
    .replace(/\s*,\s*/g, ", ")
    .replace(/\s+/g, " ");
}

interface Entry { label: string; timezone: string; city: string; country: string }
const lookup = new Map<string, Entry>();
const cityEntries: Entry[] = [];

for (const [city, country, tz, aliases] of CITIES) {
  const entry: Entry = { label: city === country ? city : `${city}, ${country}`, timezone: tz, city, country };
  cityEntries.push(entry);
  const keys = [city, ...(aliases ?? [])].map(normalizeTerm);
  for (const k of keys) if (!lookup.has(k)) lookup.set(k, entry);
  const withCountry = normalizeTerm(`${city}, ${country}`);
  if (!lookup.has(withCountry)) lookup.set(withCountry, entry);
}
for (const [alias, city] of Object.entries(COUNTRY_ALIASES)) {
  const target = cityEntries.find((e) => e.city === city);
  if (target && !lookup.has(normalizeTerm(alias))) lookup.set(normalizeTerm(alias), target);
}

function allLabels(): string[] {
  return cityEntries.map((e) => e.label);
}

function suggest(term: string): string[] {
  const t = normalizeTerm(term).split(",")[0];
  if (!t) return [];
  const starts = cityEntries.filter((e) => normalizeTerm(e.city).startsWith(t.slice(0, 3)));
  const contains = cityEntries.filter((e) => normalizeTerm(e.city).includes(t) && !starts.includes(e));
  return [...starts, ...contains].slice(0, 5).map((e) => e.label);
}

function fixedOffsetZone(raw: string): ResolvedLocation | null {
  const m = /^(?:utc|gmt)\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?$/i.exec(raw.trim());
  if (!m) return null;
  const sign = m[1];
  const h = Number(m[2]);
  const min = Number(m[3] ?? 0);
  if (h > 14 || min > 59) return null;
  const label = `UTC${sign}${h}${min ? ":" + String(min).padStart(2, "0") : ""}`;
  if (min === 0) {
    // POSIX Etc/GMT zones invert the sign.
    const inv = sign === "+" ? "-" : "+";
    return { input: raw, label, timezone: h === 0 ? "UTC" : `Etc/GMT${inv}${h}` };
  }
  return null; // fractional fixed offsets are not representable as IANA zones
}

export function resolveLocation(input: string): ResolvedLocation {
  const raw = String(input ?? "").trim();
  if (!raw) throw new LocationError("Location is empty.");

  // 1. Direct IANA zone (slash-form, UTC, GMT) — same fast path as CrossTime AI.
  if ((raw.includes("/") || /^(utc|gmt)$/i.test(raw)) && isValidTimeZone(raw)) {
    const tz = canonicalTimeZone(raw);
    const cityGuess = tz.includes("/") ? tz.split("/").pop()!.replace(/_/g, " ") : tz.toUpperCase();
    return { input: raw, label: cityGuess, timezone: tz };
  }

  const fixed = fixedOffsetZone(raw);
  if (fixed) return fixed;
  if (/^(?:utc|gmt)\s*[+-]/i.test(raw)) {
    throw new LocationError(
      `Fixed offset "${raw}" is not supported when it has minutes. Use an IANA timezone such as "Asia/Kolkata" (UTC+05:30).`
    );
  }

  // Bare zone names without slash (e.g. "Japan", "Singapore") fall through to city lookup first.
  const key = normalizeTerm(raw);
  const hit = lookup.get(key);
  if (hit) return { input: raw, label: hit.label, timezone: hit.timezone };

  // "City, Country" where country differs — try the city part alone.
  if (key.includes(",")) {
    const cityOnly = lookup.get(key.split(",")[0].trim());
    if (cityOnly) return { input: raw, label: cityOnly.label, timezone: cityOnly.timezone };
  }

  if (isValidTimeZone(raw)) {
    return { input: raw, label: raw, timezone: canonicalTimeZone(raw) };
  }

  const suggestions = suggest(raw);
  throw new LocationError(
    `Could not resolve "${raw}" to a city or IANA timezone.${
      suggestions.length ? " Did you mean: " + suggestions.join("; ") + "?" : ""
    } Try a major city (e.g. "London"), a country (e.g. "Japan"), or an IANA zone (e.g. "Europe/London").`,
    suggestions
  );
}

export function knownLocationCount(): number {
  return lookup.size;
}

export function listKnownLocations(): string[] {
  return allLabels();
}
