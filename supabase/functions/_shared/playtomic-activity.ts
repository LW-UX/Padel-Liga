// Server-only reader of the league account's Playtomic activity overview.
// It only supplies a missing booking ID for a booking that is already linked
// in the league. Only an exact, unique match of court, day, start and end
// counts; anything else returns no ID (fail closed).
import { AccessCodeReadError, accessTokenExpiresAt, playtomicAccessCookie } from "./playtomic-access-code.ts";

const origin = "https://app.playtomic.com";
const activityUrl = `${origin}/app_tabs/profile/activity`;
const maxBytes = 3_000_000;
const club = "Lucky Star Padel @ Das Anders";
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const timezone = "Europe/Berlin";

export type ActivityEntry = {
  providerId: string; weekday: string; year: number | null; month: number; day: number;
  start: number; end: number; court: string;
};
export type BookingSlot = { courtName: string; startsAt: string; endsAt: string };

const decode = (value: string) => value
  .replace(/&#(x[0-9a-f]+|[0-9]+);/gi, (_, code: string) => {
    const point = code[0].toLowerCase() === "x" ? parseInt(code.slice(1), 16) : Number(code);
    return Number.isInteger(point) && point >= 0 && point <= 0x10ffff ? String.fromCodePoint(point) : " ";
  })
  .replace(/&(?:nbsp|ensp|emsp|thinsp);/gi, " ").replace(/&ndash;/gi, "–").replace(/&amp;/gi, "&");

// Same rule as private.lucky_star_court_name in the database.
export const normalizeCourtName = (value: string) => value.normalize("NFC").replace(/\s+/g, " ").trim()
  .replace(/((?:^|\s)H[1-4])\s*[-–—]\s*aktuell\s+ungeheizt\s*$/i, "$1").toLowerCase();

const minutes = (hour: string, minute: string, period: string) => {
  const value = Number(hour);
  if (value < 1 || value > 12) return NaN;
  return (value % 12 + (period === "PM" ? 12 : 0)) * 60 + Number(minute);
};

export function parsePlaytomicActivity(html: string): ActivityEntry[] {
  if (typeof html !== "string" || html.length > maxBytes) return [];
  const parsed = new Map<string, ActivityEntry | null>();
  const anchors = html.matchAll(/<a\b[^>]*\bhref="[^"]*\/activity\/bookings\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:[?#][^"]*)?"[^>]*>([\s\S]*?)<\/a>/gi);
  for (const [, rawId, content] of anchors) {
    const providerId = rawId.toLowerCase();
    const text = decode(content.replace(/<!--[\s\S]*?-->/g, " ").replace(/<[^>]*>/g, " "))
      .replace(/[    ]/g, " ").replace(/\s+/g, " ").trim();
    const match = /\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun), (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{1,2})(?:, (\d{4}))?, (\d{1,2}):([0-5]\d)(?: ?(AM|PM))? ?[–-] ?(\d{1,2}):([0-5]\d) ?(AM|PM) (.+?) Lucky Star Padel @ Das Anders\b/.exec(text);
    let entry: ActivityEntry | null = null;
    if (match && text.split(club).length === 2) {
      const [, weekday, month, day, year, startHour, startMinute, startPeriod, endHour, endMinute, endPeriod, court] = match;
      // A shared period is printed once ("1:00 – 2:00 PM"); otherwise both are.
      const start = minutes(startHour, startMinute, startPeriod || endPeriod);
      const end = minutes(endHour, endMinute, endPeriod);
      if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
        entry = { providerId, weekday, year: year ? Number(year) : null, month: months.indexOf(month) + 1,
          day: Number(day), start, end, court: court.trim() };
      }
    }
    // The same ID with contradicting texts is never used.
    const previous = parsed.get(providerId);
    if (previous === undefined) parsed.set(providerId, entry);
    else if (!entry || !previous || JSON.stringify(previous) !== JSON.stringify(entry)) parsed.set(providerId, null);
  }
  return [...parsed.values()].filter((entry): entry is ActivityEntry => entry !== null);
}

function berlinParts(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: timezone, weekday: "short", year: "numeric", month: "numeric", day: "numeric",
    hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23",
  }).formatToParts(date).map(part => [part.type, part.value]));
  return { weekday: parts.weekday, year: Number(parts.year), month: Number(parts.month), day: Number(parts.day),
    minutes: Number(parts.hour) * 60 + Number(parts.minute), second: Number(parts.second) };
}

// Exactly one entry must agree on court, weekday, date, start and end.
export function findPlaytomicBookingId(entries: ActivityEntry[], slot: BookingSlot): string | null {
  const start = berlinParts(slot.startsAt);
  const end = berlinParts(slot.endsAt);
  if (!start || !end || start.second || end.second) return null;
  const duration = (Date.parse(slot.endsAt) - Date.parse(slot.startsAt)) / 60000;
  if (![60, 90].includes(duration)) return null;
  const court = normalizeCourtName(slot.courtName);
  const ids = new Set(entries.filter(entry => normalizeCourtName(entry.court) === court
    && entry.weekday === start.weekday && entry.month === start.month && entry.day === start.day
    && (entry.year === null || entry.year === start.year)
    && entry.start === start.minutes && entry.end - entry.start === duration).map(entry => entry.providerId));
  return ids.size === 1 ? [...ids][0] : null;
}

export async function readPlaytomicActivity(sessionCookie: string, fetcher: typeof fetch = fetch,
  now: () => number = Date.now): Promise<string> {
  const cookie = playtomicAccessCookie(sessionCookie);
  const expiresAt = accessTokenExpiresAt(cookie);
  if (expiresAt !== null && expiresAt <= now()) throw new AccessCodeReadError("login_required");
  let response: Response;
  try {
    // Fixed URL and method: no redirects, forms or booking actions.
    response = await fetcher(activityUrl, {
      method: "GET", headers: { Cookie: cookie, Accept: "text/html" },
      redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new AccessCodeReadError("unavailable");
  }
  if (response.status === 401 || response.status === 403) {
    await response.body?.cancel();
    throw new AccessCodeReadError("login_required");
  }
  if (!response.ok || response.redirected || (response.url && response.url !== activityUrl)
    || !/^text\/html\b/i.test(response.headers.get("content-type") || "")
    || Number(response.headers.get("content-length")) > maxBytes) {
    await response.body?.cancel();
    throw new AccessCodeReadError("unavailable");
  }
  const html = await response.text();
  if (html.length > maxBytes) throw new AccessCodeReadError("unavailable");
  return html;
}
